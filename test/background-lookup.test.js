// node --test test/
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./fake-browser.js');
const ARTICLE = 'https://www.wsj.com/politics/some-long-article-slug-here';

/* A lookup that answers from a list, one answer per call; an Error is thrown. */
function answers(...list) {
  const resolve = async () => { const a = list[resolve.calls++]; if (a instanceof Error) throw a; return a; };
  resolve.calls = 0;
  return resolve;
}

test('a failed lookup is tried again on the next visit', async () => {
  const resolve = answers(new Error('HTTP 503'), 'A1');
  const b = load(resolve);
  const failed = await b.message({ action: 'lookup', url: ARTICLE });
  assert.strictEqual(failed.id, undefined);
  assert.strictEqual(failed.failed, true); // the popup tells this from a miss
  assert.strictEqual((await b.message({ action: 'lookup', url: ARTICLE })).id, 'A1');
  assert.strictEqual(resolve.calls, 2);
});

test('a miss and a hit are kept', async () => {
  for (const first of [null, 'A1']) {
    const resolve = answers(first, 'other');
    const b = load(resolve);
    await b.message({ action: 'lookup', url: ARTICLE });
    await b.message({ action: 'lookup', url: ARTICLE });
    assert.strictEqual(resolve.calls, 1, String(first));
  }
});

test('visits during a lookup share it', async () => {
  const resolve = answers(new Error('HTTP 503'));
  const b = load(resolve);
  await Promise.all([b.message({ action: 'lookup', url: ARTICLE }), b.message({ action: 'lookup', url: ARTICLE })]);
  assert.strictEqual(resolve.calls, 1);
});

test('only URLs that look like articles are looked up', async () => {
  const looked = async (url) => {
    let calls = 0;
    const b = load(async () => { calls++; return 'A1'; });
    await b.message({ action: 'checkPage', url }, { tab: { id: 1 } });
    return calls === 1;
  };
  for (const url of [
    ARTICLE,
    'https://www.theatlantic.com/politics/archive/2026/11/684000/',
    'https://www.chicagotribune.com/2026/12/01/warren-buffett/',
    'https://www.ajc.com/sports/2026/12/swac-title-game/',
    'https://www.chicagotribune.com/2024/01/01/ask-amy.html'
  ]) assert.strictEqual(await looked(url), true, url);
  for (const url of [
    'https://www.wsj.com/',
    'https://www.wsj.com/news/world',
    'https://www.chicagotribune.com/2026/12/01/',
    'https://www.chicagotribune.com/2026/12/',
    'https://www.chicagotribune.com/wp-content/uploads/2024/02/favicon.png'
  ]) assert.strictEqual(await looked(url), false, url);
});

test('a miss is reported as a miss, not a failure', async () => {
  const b = load(answers(null));
  const miss = await b.message({ action: 'lookup', url: ARTICLE });
  assert.strictEqual(miss.id, null);
  assert.ok(!miss.failed);
});

test('an ID that is not a plain article ID counts as a miss', async () => {
  for (const id of ['A1"><img src=x>', 'A1/../x', '']) {
    const b = load(async () => id);
    assert.strictEqual((await b.message({ action: 'lookup', url: ARTICLE })).id, null, id);
    assert.strictEqual(await b.message({ action: 'checkPage', url: ARTICLE }, { tab: { id: 1 } }), null, id);
  }
  const ok = load(async () => 'Aj-VFaIDGQ5qk_XX9QMYLdw');
  assert.strictEqual((await ok.message({ action: 'lookup', url: ARTICLE })).id, 'Aj-VFaIDGQ5qk_XX9QMYLdw');
});
