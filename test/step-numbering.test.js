// Instructions are numbered 1, 2, 3…: every stylesheet loaded by the pages
// must increment the step counter exactly once per <li>. app.css increments it
// on the li and tonight.css used to increment it on the li::before as well, so
// the badges ran 2, 4, 6. Both rules apply to the same list items whenever the
// sheets are combined (index.html and share.html load all of them), so no
// stylesheet may increment a counter on an element another one already
// increments directly.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(here, '..', p), 'utf8');
const cssFiles = ['css/app.css', 'css/tonight.css', 'css/ui.css'];

// Collect selector/body pairs, descending into @media (and similar) blocks.
function collectRules(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open === -1) break;
    const prelude = src.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === '{') depth += 1;
      else if (src[j] === '}') depth -= 1;
      j += 1;
    }
    const body = src.slice(open + 1, j - 1);
    if (prelude.startsWith('@')) rules.push(...collectRules(body));
    else rules.push({ selector: prelude, body });
    i = j;
  }
  return rules;
}

const PSEUDO = /::?(before|after|marker)\b/i;
const base = (sel) => sel.replace(/::?(before|after|marker)\b/gi, '').replace(/\s+/g, ' ').trim();

test('the step counter is incremented once per instruction, not twice', () => {
  const increments = [];
  for (const file of cssFiles) {
    for (const rule of collectRules(read(file))) {
      if (/counter-increment:\s*step\b/.test(rule.body)) {
        for (const sel of rule.selector.split(',')) increments.push(sel.trim());
      }
    }
  }
  assert.ok(increments.length > 0, 'nothing increments the step counter');
  const direct = new Set(increments.filter((sel) => !PSEUDO.test(sel)).map(base));
  for (const sel of increments) {
    if (PSEUDO.test(sel)) {
      assert.ok(
        !direct.has(base(sel)),
        `"${sel}" increments step but "${base(sel)}" already does: step numbers run 2, 4, 6`
      );
    }
  }
});

test('every counter(step) badge has an increment behind it', () => {
  const increments = new Set();
  const badges = [];
  for (const file of cssFiles) {
    for (const rule of collectRules(read(file))) {
      if (/counter-increment:\s*step\b/.test(rule.body)) {
        for (const sel of rule.selector.split(',')) increments.add(base(sel.trim()));
      }
      if (/content:\s*counter\(step\)/.test(rule.body)) {
        for (const sel of rule.selector.split(',')) badges.push(sel.trim());
      }
    }
  }
  assert.ok(badges.length > 0, 'nothing shows counter(step)');
  for (const sel of badges) {
    assert.ok(
      increments.has(base(sel)),
      `"${sel}" shows counter(step) but nothing increments the step counter for "${base(sel)}"`
    );
  }
});
