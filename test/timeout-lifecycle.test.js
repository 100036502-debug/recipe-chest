import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';

// Isolate the event loop: other tests or open sockets must not accidentally
// keep an unreferenced deadline alive. A settled call must also clear its timer
// rather than keeping the child running until the original deadline.
function runIsolated(script) {
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { parsePdfText, PdfUnreadable } from ${JSON.stringify(new URL('../lib/pdf-text.js', import.meta.url).href)};
    import { fetchWithTimeout, GroqTimeout } from ${JSON.stringify(new URL('../lib/groq.js', import.meta.url).href)};
    ${script}
    console.log('settled');
  `], { encoding: 'utf8', timeout: 5000 });
  assert.equal(output.trim(), 'settled');
}

test('a stalled injected PDF parser rejects with no other active handles', () => {
  runIsolated(`
    await assert.rejects(
      parsePdfText(Buffer.from('%PDF'), { parse: () => new Promise(() => {}), timeoutMs: 40 }),
      PdfUnreadable,
    );
  `);
});

test('a stalled AI call rejects and aborts with no other active handles', () => {
  runIsolated(`
    let signal;
    globalThis.fetch = (url, options) => {
      signal = options.signal;
      return new Promise(() => {});
    };
    await assert.rejects(fetchWithTimeout('https://example.test', {}, 40), GroqTimeout);
    assert.equal(signal.aborted, true);
  `);
});

test('an injected PDF parser clears its deadline on success and failure', () => {
  runIsolated(`
    const parse = (parser) => parsePdfText(Buffer.from('%PDF'), { parse: parser, timeoutMs: 60_000 });
    assert.equal(await parse(async () => ({ text: '  Flour  ' })), 'Flour');
    const boom = new Error('parser failed');
    await assert.rejects(parse(() => { throw boom; }), (err) => err === boom);
    await assert.rejects(parse(async () => { throw boom; }), (err) => err === boom);
  `);
});

test('an AI call clears its deadline on success and failure', () => {
  runIsolated(`
    const request = () => fetchWithTimeout('https://example.test', {}, 60_000);
    const response = { ok: true };
    globalThis.fetch = async () => response;
    assert.equal(await request(), response);
    const boom = new Error('fetch failed');
    globalThis.fetch = () => { throw boom; };
    await assert.rejects(request(), (err) => err === boom);
    globalThis.fetch = async () => { throw boom; };
    await assert.rejects(request(), (err) => err === boom);
  `);
});
