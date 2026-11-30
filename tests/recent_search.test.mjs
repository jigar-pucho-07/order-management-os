// recent_search.test.mjs — node --test tests/recent_search.test.mjs
// SA-26 (docs/security-audit.md round 2): the header's recent search picks are kept per signed-in user id and are wiped on sign-out
// (and when the login page mounts, which also covers a session the server ended). Before the fix they sat under one shared key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./support/app-src-hooks.mjs', import.meta.url);
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } };
const mod = () => import('../app/src/utils/recentSearch.js');   // per test: the module is new in SA-26 (RED before)

const OWNER = { id: 'u-owner', name: 'Anjali' }; const COOK = { id: 'u-cook', name: 'Ramesh' };
const PICK = [{ label: 'Orders', title: 'Meera Iyer', sub: 'ORD-2026-0413', link: '/orders' }];

test('SA-26: recent searches are keyed by the signed-in user id — the next person never reads them', async () => {
  const R = await mod(); store.clear();
  R.saveRecent(OWNER, PICK);
  assert.deepEqual(R.loadRecent(OWNER), PICK);
  assert.deepEqual(R.loadRecent(COOK), [], 'another user on the same browser sees nothing');
  assert.deepEqual(R.loadRecent(null), [], 'no user, no recent list');
  R.saveRecent(null, PICK); assert.equal([...store.keys()].length, 1, 'nothing stored without a user');
  assert.notEqual(R.recentKey(OWNER), R.recentKey(COOK));
  assert.ok(![...store.keys()].some((k) => k === 'pucho-order-os_recent'), 'no shared (un-keyed) entry');
});

test('SA-26: clearRecentSearches (sign-out / login page) wipes every user\'s list and the old shared key, nothing else', async () => {
  const R = await mod(); store.clear();
  store.set('pucho-order-os_recent', JSON.stringify(PICK));   // written by the build before SA-26
  R.saveRecent(OWNER, PICK); R.saveRecent(COOK, PICK); store.set('pucho-theme', 'dark');
  R.clearRecentSearches();
  assert.deepEqual([...store.keys()], ['pucho-theme']);
});
