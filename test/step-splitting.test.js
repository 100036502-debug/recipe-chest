import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';

process.env.ACCESS_CODE = 'test-access-code';
process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef';
process.env.EMAIL_IMPORT_SECRET = 'import-secret';
process.env.GROQ_API_KEY = 'test-groq-key';
process.env.EMAIL_IMPORT_DAILY_LIMIT = '50';

const { STEP_PROMPT } = await import('../lib/steps.js');
const { instructionToText, cleanInstructionList } = await import('../lib/recipes.js');
const { importRecipeFromUrl } = await import('../lib/url-recipe.js');
const { createHandler: createImportText } = await import('../lib/actions/import-text.js');
const { default: processPhoto, __setProcessDepsForTests } = await import('../api/process.js');
const { default: processPdf, __setPdfDepsForTests } = await import('../api/process-pdf.js');
const { default: importEmail, __setImportDepsForTests } = await import('../api/import-email.js');
const { __setKvForTests } = await import('../lib/redis.js');
const { createFakeKv } = await import('./helpers/fake-kv.js');
const { makeReq, makeRes, sessionCookie } = await import('./helpers/fake-http.js');

// Deliberately includes punctuation, bullets, dashes and multi-sentence nuances
// that regex splitters used to tear apart, so we verify Groq's exact step array
// survives untouched across every import path.
const GROQ_STEPS = [
  'Preheat the oven to 180°C - grease and line a 9-inch pan.',
  'Whisk the flour, baking powder, and salt together in a medium bowl.',
  'Beat the butter and sugar until pale • about 3 minutes, then add the eggs one at a time.',
  'Fold the dry ingredients into the wet batter just until combined. Do not overmix.',
  'Bake for 28 - 32 minutes until a skewer comes out clean, then cool for 10 minutes before serving.',
];

function groqModelJson(title) {
  return JSON.stringify({
    title,
    description: 'Light everyday sponge cake.',
    prepTime: '15 min',
    cookTime: '30 min',
    servings: '8',
    mealType: 'dessert',
    tags: ['cake', 'baking'],
    ingredients: ['2 cups flour', '1 cup sugar', '2 eggs'],
    instructions: GROQ_STEPS,
    notes: '',
  });
}

test('STEP_PROMPT instructs the AI to decide step boundaries itself', () => {
  assert.match(STEP_PROMPT, /separate/i);
  assert.match(STEP_PROMPT, /yourself/i);
  assert.match(STEP_PROMPT, /instructions/);
  assert.match(STEP_PROMPT, /step/i);
});

test('every import prompt imports and embeds STEP_PROMPT', () => {
  const sites = [
    'api/process.js',
    'api/import-email.js',
    'lib/pdf-recipe.js',
    'lib/url-recipe.js',
    'lib/actions/import-text.js',
  ];
  for (const file of sites) {
    const source = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.match(source, /import \{[^}]*STEP_PROMPT[^}]*\}/, `${file} must import STEP_PROMPT`);
    assert.match(source, /\$\{STEP_PROMPT\}/, `${file} must embed STEP_PROMPT in its prompt`);
  }
  const emailSource = fs.readFileSync(new URL('../api/import-email.js', import.meta.url), 'utf8');
  const stepPromptUses = emailSource.match(/\$\{STEP_PROMPT\}/g) || [];
  assert.equal(stepPromptUses.length, 2, 'both email image and email text prompts must carry STEP_PROMPT');
});

test('URL import with lumped JSON-LD calls Groq to split steps and saves Groq decisions verbatim', async () => {
  const kv = createFakeKv();
  __setKvForTests(kv);
  // Over 1,000 chars of lumped single-paragraph instructions in JSON-LD: the
  // whole blob must reach Groq without premature 1,000-char truncation.
  const lumpedMethod = `${'Preheat oven to 180C and grease a pan, then whisk dry ingredients together thoroughly. '.repeat(14)}TAIL_MARKER_BAKE_30_MIN`;
  const html = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: 'URL JSON-LD Cake',
    recipeIngredient: ['2 cups flour', '1 cup sugar'],
    recipeInstructions: lumpedMethod,
  })}</script></head><body>hi</body></html>`;

  const prompts = [];
  const out = await importRecipeFromUrl({
    kv,
    url: 'https://example.com/jsonld-cake',
    addedBy: 'Sam',
    fetchText: async () => html,
    chat: async (opts) => {
      prompts.push(opts.messages[0].content);
      return groqModelJson('URL JSON-LD Cake');
    },
    findImage: async () => null,
  });

  assert.equal(out.ok, true);
  assert.equal(prompts.length, 1, 'Groq is called even when JSON-LD is present');
  assert.ok(prompts[0].includes(STEP_PROMPT), 'prompt carries STEP_PROMPT');
  assert.ok(prompts[0].includes('TAIL_MARKER_BAKE_30_MIN'), 'long lumped JSON-LD instructions reach Groq intact');
  const stored = await kv.get(`recipe:${out.recipe.id}`);
  assert.deepEqual(stored.instructions, GROQ_STEPS);
});

test('URL import from plain webpage calls Groq and preserves Groq step boundaries without re-splitting', async () => {
  const kv = createFakeKv();
  __setKvForTests(kv);
  const html = `<html><body><h1>Blog Cake</h1><p>${'Mix everything in a bowl and bake until golden brown. '.repeat(4)}</p></body></html>`;

  const prompts = [];
  const out = await importRecipeFromUrl({
    kv,
    url: 'https://example.com/blog-cake',
    addedBy: 'Sam',
    fetchText: async () => html,
    chat: async (opts) => {
      prompts.push(opts.messages[0].content);
      return groqModelJson('Blog Cake');
    },
    findImage: async () => null,
  });

  assert.equal(out.ok, true);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes(STEP_PROMPT));
  const stored = await kv.get(`recipe:${out.recipe.id}`);
  assert.deepEqual(stored.instructions, GROQ_STEPS);
});

test('photo import (/api/process) calls Groq with STEP_PROMPT and saves Groq steps verbatim', async () => {
  const kv = createFakeKv();
  __setKvForTests(kv);
  const prompts = [];
  __setProcessDepsForTests({
    store: kv,
    chat: async (opts) => {
      prompts.push(JSON.stringify(opts.messages));
      return groqModelJson('Photo Cake');
    },
    findImage: async () => null,
  });

  const res = makeRes();
  await processPhoto(makeReq({
    method: 'POST',
    headers: { cookie: sessionCookie() },
    body: { imageBase64: 'ZmFrZS1pbWFnZQ==', mimeType: 'image/jpeg', addedBy: 'Sam' },
  }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes('Decide yourself how to separate the recipe instructions'));
  assert.deepEqual(res.body.instructions, GROQ_STEPS);
  const stored = await kv.get(`recipe:${res.body.id}`);
  assert.deepEqual(stored.instructions, GROQ_STEPS);
});

test('PDF import (/api/process-pdf) calls Groq with STEP_PROMPT and saves Groq steps verbatim, including >60 steps', async () => {
  const kv = createFakeKv();
  __setKvForTests(kv);
  const sixtyFiveSteps = Array.from({ length: 65 }, (_, i) => `Logical step ${i + 1} chosen by Groq.`);
  const prompts = [];
  __setPdfDepsForTests({
    store: kv,
    parseText: async () => 'PDF recipe text with lumped paragraphs '.repeat(5),
    chat: async (opts) => {
      prompts.push(JSON.stringify(opts.messages));
      return JSON.stringify({
        title: 'PDF Cake',
        ingredients: ['2 cups flour'],
        instructions: sixtyFiveSteps,
      });
    },
    findImage: async () => null,
  });

  const res = makeRes();
  await processPdf(makeReq({
    method: 'POST',
    headers: { cookie: sessionCookie() },
    body: { pdfBase64: Buffer.from('%PDF-1.4 sample').toString('base64'), addedBy: 'Sam' },
  }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes('Decide yourself how to separate the recipe instructions'));
  assert.deepEqual(res.body.instructions, sixtyFiveSteps);
  const stored = await kv.get(`recipe:${res.body.id}`);
  assert.deepEqual(stored.instructions, sixtyFiveSteps);
});

test('pasted-text import (/api/import-text) calls Groq with STEP_PROMPT and saves Groq steps verbatim', async () => {
  const kv = createFakeKv();
  __setKvForTests(kv);
  let seenPrompt = '';
  const handler = createImportText({
    kv,
    chat: async (messages) => {
      seenPrompt = JSON.stringify(messages);
      return groqModelJson('Pasted Cake');
    },
    now: () => 2000,
  });

  const res = makeRes();
  await handler(makeReq({
    method: 'POST',
    headers: { cookie: sessionCookie() },
    body: { text: 'Flour, sugar, eggs. Mix everything in one giant paragraph and bake for 30 minutes.', addedBy: 'Sam' },
  }), res);

  assert.equal(res.statusCode, 200);
  assert.ok(seenPrompt.includes('Decide yourself how to separate the recipe instructions'));
  assert.deepEqual(res.body.instructions, GROQ_STEPS);
  const stored = await kv.get(`recipe:${res.body.id}`);
  assert.deepEqual(stored.instructions, GROQ_STEPS);
});

test('email import (/api/import-email) calls Groq with STEP_PROMPT and saves Groq steps across PDF, image, link, and body text', async () => {
  const auth = { authorization: 'Bearer import-secret' };

  // 1. Email with PDF attachment
  {
    const kv = createFakeKv();
    __setKvForTests(kv);
    const prompts = [];
    __setImportDepsForTests({
      store: kv,
      link: {
        parsePdfText: async () => 'Email PDF recipe text with combined steps '.repeat(4),
        chat: async (opts) => {
          prompts.push(JSON.stringify(opts.messages));
          return groqModelJson('Email PDF Cake');
        },
        findImage: async () => null,
      },
    });
    const res = makeRes();
    await importEmail(makeReq({
      method: 'POST',
      headers: auth,
      body: { attachments: [{ type: 'application/pdf', filename: 'cake.pdf', content: 'ZmFrZQ==' }] },
    }), res);
    assert.equal(res.statusCode, 200);
    assert.ok(prompts[0].includes('Decide yourself how to separate the recipe instructions'));
    const stored = await kv.get(`recipe:${res.body.id}`);
    assert.deepEqual(stored.instructions, GROQ_STEPS);
  }

  // 2. Email with image attachment
  {
    const kv = createFakeKv();
    __setKvForTests(kv);
    const prompts = [];
    __setImportDepsForTests({
      store: kv,
      link: {
        resizeImage: async (buf) => buf,
        chat: async (opts) => {
          prompts.push(JSON.stringify(opts.messages));
          return groqModelJson('Email Image Cake');
        },
        findImage: async () => null,
      },
    });
    const res = makeRes();
    await importEmail(makeReq({
      method: 'POST',
      headers: auth,
      body: { attachments: [{ type: 'image/jpeg', filename: 'cake.jpg', content: 'ZmFrZQ==' }] },
    }), res);
    assert.equal(res.statusCode, 200);
    assert.ok(prompts[0].includes('Decide yourself how to separate the recipe instructions'));
    const stored = await kv.get(`recipe:${res.body.id}`);
    assert.deepEqual(stored.instructions, GROQ_STEPS);
  }

  // 3. Email with URL link (JSON-LD page)
  {
    const kv = createFakeKv();
    __setKvForTests(kv);
    const prompts = [];
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({
      '@type': 'Recipe',
      name: 'Email Link Cake',
      recipeIngredient: ['2 cups flour'],
      recipeInstructions: 'Mix everything and bake.',
    })}</script></head></html>`;
    __setImportDepsForTests({
      store: kv,
      link: {
        fetchText: async () => html,
        chat: async (opts) => {
          prompts.push(JSON.stringify(opts.messages));
          return groqModelJson('Email Link Cake');
        },
        findImage: async () => null,
      },
    });
    const res = makeRes();
    await importEmail(makeReq({
      method: 'POST',
      headers: auth,
      body: { text: 'Try this https://example.com/email-link-cake' },
    }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes('Decide yourself how to separate the recipe instructions'));
    const stored = await kv.get(`recipe:${res.body.id}`);
    assert.deepEqual(stored.instructions, GROQ_STEPS);
  }

  // 4. Email with plain body text
  {
    const kv = createFakeKv();
    __setKvForTests(kv);
    const prompts = [];
    __setImportDepsForTests({
      store: kv,
      link: {
        chat: async (opts) => {
          prompts.push(JSON.stringify(opts.messages));
          return groqModelJson('Email Body Cake');
        },
        findImage: async () => null,
      },
    });
    const res = makeRes();
    await importEmail(makeReq({
      method: 'POST',
      headers: auth,
      body: { text: 'Cake recipe: mix 2 cups flour, 1 cup sugar, 2 eggs and bake at 180C for 30 minutes.' },
    }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes('Decide yourself how to separate the recipe instructions'));
    assert.ok(prompts[0].includes('Write every field in English'));
    const stored = await kv.get(`recipe:${res.body.id}`);
    assert.deepEqual(stored.instructions, GROQ_STEPS);
  }
});

test('cleanInstructionList handles step objects cleanly without prepending indices or re-splitting', () => {
  assert.equal(instructionToText({ step: 1, instruction: 'Whisk the eggs.' }), 'Whisk the eggs.');
  assert.equal(instructionToText({ number: 2, text: 'Fold in the flour.' }), 'Fold in the flour.');
  assert.deepEqual(
    cleanInstructionList([
      { step: 1, instruction: 'Whisk the eggs.' },
      'Bake at 180°C • 25 minutes.',
    ]),
    ['Whisk the eggs.', 'Bake at 180°C • 25 minutes.'],
  );
});
