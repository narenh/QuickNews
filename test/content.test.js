// node --test test/
// content.js in a fake page (test/fake-page.js).
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./fake-page.js');
const HOME = 'https://www.wsj.com/';
const A = 'https://www.wsj.com/politics/some-long-article-slug-here';
const B = 'https://www.wsj.com/world/another-long-article-slug-here';

/* A background that knows these articles; the rest aren't in News. */
const background = (articles, openNow = true) => (m) => {
  if (m.action === 'checkPage') { const id = articles[m.url.split(/[?#]/)[0]]; return id ? { id, openNow } : null; }
  if (m.action === 'open') return { opened: true };
};

test('an article opens News and shows one pill', async () => {
  const p = load(background({ [A]: 'A1' }), { url: A });
  await p.settle();
  assert.deepStrictEqual(p.opened(), ['A1']);
  assert.deepStrictEqual(p.pills.map((x) => x.href), ['https://apple.news/A1']);
});

test('an article reached without a page load is checked, opened and given a pill', async () => {
  const p = load(background({ [A]: 'A1' }), { url: HOME });
  await p.settle();
  assert.strictEqual(p.pills.length, 0);
  await p.pushState(A);
  assert.strictEqual(p.checks().at(-1).inPlace, true);
  assert.deepStrictEqual(p.opened(), ['A1']);
  assert.deepStrictEqual(p.pills.map((x) => x.href), ['https://apple.news/A1']);
});

test('moving on in place replaces the pill, or removes it when News lacks the page', async () => {
  const p = load(background({ [A]: 'A1', [B]: 'B2' }), { url: A });
  await p.settle();
  await p.pushState(B);
  assert.deepStrictEqual(p.pills.map((x) => x.href), ['https://apple.news/B2']);
  await p.pushState(HOME);
  assert.strictEqual(p.pills.length, 0);
});

test('a query or fragment change in place is not a new page', async () => {
  const p = load(background({ [A]: 'A1' }), { url: A });
  await p.settle();
  await p.pushState(`${A}?mod=hp#top`);
  assert.strictEqual(p.checks().length, 1);
  assert.strictEqual(p.pills.length, 1);
});

test('a reload, a restored tab and Back or Forward show the pill without opening News', async () => {
  for (const navigation of ['reload', 'back_forward']) {
    const p = load(background({ [A]: 'A1' }), { url: A, navigation });
    await p.settle();
    assert.strictEqual(p.checks()[0].fresh, false, navigation);
    assert.deepStrictEqual(p.opened(), [], navigation);
    assert.strictEqual(p.pills.length, 1, navigation);
  }
});

test('a background tab opens News when it is first shown, once', async () => {
  const p = load(background({ [A]: 'A1' }), { url: A, hidden: true });
  await p.settle();
  assert.deepStrictEqual(p.opened(), []);
  assert.strictEqual(p.pills.length, 1);
  await p.show();
  await p.show();
  assert.deepStrictEqual(p.opened(), ['A1']);
});

test('a background tab that moved on before it was shown opens nothing for the old page', async () => {
  const p = load(background({ [A]: 'A1' }), { url: A, hidden: true });
  await p.settle();
  await p.pushState(HOME);
  await p.show();
  assert.deepStrictEqual(p.opened(), []);
});

test('Back within the document shows the pill without opening News', async () => {
  const p = load(background({ [A]: 'A1' }), { url: HOME });
  await p.settle();
  await p.pushState(A, { back: true });
  assert.deepStrictEqual(p.opened(), []);
  assert.strictEqual(p.pills.length, 1);
});
