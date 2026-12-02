// node --test test/
// Choosing among an index entry's article IDs (owl.js).
const test = require('node:test');
const assert = require('node:assert');
const { owlStorefront, owlPickID, owlEntryID } = require('../Extension/Resources/owl.js');
const US = '143441', CA = '143455', GB = '143444', AU = '143460';

test('the storefront comes from the first preferred language with a News region', () => {
  assert.strictEqual(owlStorefront(['en-US']), US);
  assert.strictEqual(owlStorefront(['fr-CA', 'en-US']), CA);
  assert.strictEqual(owlStorefront(['en', 'en_GB']), GB);
  assert.strictEqual(owlStorefront(['zh-Hant-TW', 'en-AU']), AU);
  assert.strictEqual(owlStorefront(['fr-FR', 'de']), null);
  assert.strictEqual(owlStorefront([undefined]), null);
});

test('the pick: this storefront, else no storefront, else the first', () => {
  const ids = [{ id: 'uk', storefront: GB }, { id: 'any', storefront: null }, { id: 'us', storefront: US }];
  assert.strictEqual(owlPickID(ids, US), 'us');
  assert.strictEqual(owlPickID(ids, CA), 'any');
  assert.strictEqual(owlPickID(ids, null), 'any');
  assert.strictEqual(owlPickID(ids.filter((c) => c.storefront), CA), 'uk');
  assert.strictEqual(owlPickID([], US), null);
});

/* A protobuf length-delimited field, for building an index entry. */
const field = (n, bytes) => Uint8Array.from([n << 3 | 2, bytes.length, ...bytes]);
const cat = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));
const text = (s) => new TextEncoder().encode(s);
const article = (id, storefront) => field(2, cat(field(1, text(id)), ...(storefront ? [field(2, text(storefront))] : [])));

test('an entry with an ID per storefront resolves to this storefront\'s', () => {
  const entry = cat(field(1, new Uint8Array(15)), article('ca', CA), article('any'), article('us', US));
  assert.strictEqual(owlEntryID(entry, US), 'us');
  assert.strictEqual(owlEntryID(entry, CA), 'ca');
  assert.strictEqual(owlEntryID(entry, GB), 'any');
  assert.strictEqual(owlEntryID(cat(field(1, new Uint8Array(15)), article('only', AU)), US), 'only');
});
