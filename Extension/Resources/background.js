/*
 * Decides whether a page should open in News, using owl.js to look it up in
 * Apple's index. A page is only looked up on sites whose mode is ask or auto;
 * a miss means News has no copy, so the page is left alone.
 */

const COOLDOWN_MS = 15 * 60 * 1000; // don't auto-open the same URL twice in this window
const SYNC_INTERVAL_MS = 10 * 60 * 1000; // report activity to the app at most this often
const APP_ID = 'com.canopysf.AutoOpenInNews';

// Safari extensions come with a native handler; Chrome's has none.
const IS_SAFARI = browser.runtime.getURL('').startsWith('safari-web-extension:');

/*
 * The site modes. In Safari they live in the app group, which the app edits
 * too, so they're read through the native handler every time. If it doesn't
 * answer, every site counts as off: this extension's own copy may be long out
 * of date, and must not open News on a site you turned off. Chrome, which has
 * no app, keeps them in extension storage.
 */
async function settings() {
  if (IS_SAFARI) {
    const reply = await browser.runtime.sendNativeMessage(APP_ID, { action: 'settings' }).catch(() => null);
    if (reply?.modes) return { modes: cleanModes(reply.modes) };
    if (reply?.stored === false) {
      // Nothing saved yet: hand over this extension's own settings, from an older
      // build or the defaults. The handler keeps whatever got there first.
      const handed = await browser.runtime.sendNativeMessage(APP_ID, { action: 'setModes', modes: await localModes() }).catch(() => null);
      if (handed?.modes) return { modes: cleanModes(handed.modes) };
    }
    return { modes: {} };
  }
  return { modes: await localModes() };
}

/* Modes kept in extension storage: Chrome's, and Safari's before the app group held them. */
async function localModes() {
  const stored = await browser.storage.local.get(['sites', 'auto', 'manual', 'modes']);
  const { modes, migrated } = modesFrom(stored, self.SEED_SITES);
  if (migrated) await browser.storage.local.set({ modes });
  return modes;
}

/* The sites that have a mode, plus the seed sites, which are off unless the map says otherwise. */
function knownSites(modes) {
  return { ...Object.fromEntries(self.SEED_SITES.map((s) => [s, 'off'])), ...modes };
}

/*
 * The known site that covers this host: itself (even a bare name like
 * "localhost") or its nearest parent, down to two labels.
 */
function siteFor(host, sites) {
  if (Object.hasOwn(sites, host)) return host;
  for (let h = host; h.includes('.'); h = h.slice(h.indexOf('.') + 1)) {
    if (Object.hasOwn(sites, h)) return h;
  }
  return null;
}

/*
 * Article URLs end in a long slug or a numeric ID, or in any slug under a
 * dated path (/2026/12/01/warren-buffett/); section fronts don't. Checking
 * this first saves fetching an index bucket for every page on a site.
 */
function hasArticleSlug(url) {
  const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
  if ((last.match(/-/g) ?? []).length >= 3 || /\d{6,}/.test(last)) return true;
  const dated = /\/(?:19|20)\d\d\/\d\d\//.test(url.pathname);
  const file = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|js|json|xml|txt|pdf|mp[34]|woff2?)$/i.test(last);
  return dated && !/^\d*$/.test(last) && !file;
}

const lookups = new Map(); // url -> Promise<article ID, null if not in News, undefined if the lookup failed>

/*
 * In Safari the native handler does the lookup (OWLResolver.swift), so the
 * request comes from the app extension rather than a browser context. owl.js
 * covers Chrome, and Safari if the native lookup fails.
 */
async function nativeLookup(url) {
  if (!IS_SAFARI) return null;
  const reply = await browser.runtime.sendNativeMessage(APP_ID, { action: 'resolve', url }).catch(() => null);
  return typeof reply?.found === 'boolean' ? reply : null;
}

/* Article IDs are URL-safe base64. They go into a URL and the pill's HTML, so anything else is no article. */
const ARTICLE_ID = /^[A-Za-z0-9_-]+$/;

async function resolve(url) {
  const native = await nativeLookup(url);
  const id = native ? (native.found ? native.id : null) : await owlResolve(url).catch(() => undefined);
  syncToApp().catch(() => {});
  return typeof id === 'string' && !ARTICLE_ID.test(id) ? null : id;
}

/* Hits and misses are kept; a failed lookup is dropped so the next visit tries again. */
function lookup(url) {
  if (!lookups.has(url)) {
    const pending = resolve(url);
    lookups.set(url, pending);
    pending.then((id) => { if (id === undefined) lookups.delete(url); }, () => lookups.delete(url));
  }
  return lookups.get(url);
}

/*
 * The app shows where the extension has run and its website access, which
 * Safari doesn't expose to it. Each report replaces the last one.
 */
async function syncToApp() {
  if (!IS_SAFARI) return;
  const { seen = {}, active = 0 } = await browser.storage.local.get(['seen', 'active']);
  const access = await websiteAccess();
  await browser.runtime.sendNativeMessage(APP_ID, { action: 'sync', state: { seen, active, ...(access && { access }) } });
  await browser.storage.local.set({ reportedAccess: access });
}

/*
 * Which websites Safari lets the extension run on, as far as it says: "all",
 * "some" or "none". Null when the browser can't tell.
 */
async function websiteAccess() {
  const origins = (await browser.permissions?.getAll?.().catch(() => null))?.origins;
  if (!Array.isArray(origins)) return null;
  if (origins.some((o) => o === '<all_urls>' || o === '*://*/*' || o === 'https://*/*')) return 'all';
  return origins.some((o) => o !== 'https://news-assets.apple.com/*') ? 'some' : 'none';
}

/* Records that the extension ran (on a known site, if given), reporting it when stale. */
async function noteActivity(site) {
  if (!IS_SAFARI) return; // only the Safari app shows where the extension ran
  const now = Date.now();
  const { seen = {}, active = 0 } = await browser.storage.local.get(['seen', 'active']);
  const stale = (t) => now - (t ?? 0) > SYNC_INTERVAL_MS;
  const due = stale(active) || (site && stale(seen[site]));
  if (due) await browser.storage.local.set({ active: now, ...(site && { seen: { ...seen, [site]: now } }) });
  // A change in website access is reported straight away.
  const { reportedAccess } = await browser.storage.local.get(['reportedAccess']);
  if (due || (await websiteAccess()) !== (reportedAccess ?? null)) await syncToApp();
}

async function setTabIcon(tabId, id) {
  const { path, title } = iconFor(id, browser.runtime.getManifest());
  await Promise.all([browser.action.setIcon({ tabId, path }), browser.action.setTitle({ tabId, title })]);
}

/*
 * Grays the tab's icon for a page News lacks, unless the tab has moved on to
 * another page. Query and fragment are ignored: sites often rewrite them in place.
 */
async function showMissing(tabId, url) {
  if (tabId === undefined) return;
  const page = (u) => { const { origin, pathname } = new URL(u); return origin + pathname; };
  const tab = await browser.tabs.get(tabId);
  if (tab.url && page(tab.url) === page(url)) await setTabIcon(tabId, null);
}

/*
 * `inPlace`: the tab reached this page without loading a new document.
 * `fresh`: false for a reload, a restored tab or Back and Forward, where News
 * doesn't open by itself.
 */
async function checkPage(urlString, tabId, inPlace, fresh = true) {
  const url = new URL(urlString);
  // No page load reset the icon, so a gray left by the last page goes here.
  if (inPlace && tabId !== undefined) setTabIcon(tabId, undefined).catch(() => {});
  const current = await settings();
  const { modes } = current;
  const site = siteFor(url.hostname, knownSites(modes));
  noteActivity(site).catch(() => {});
  if (modeFor(modes, site) === 'off' || !hasArticleSlug(url)) return null;

  const id = await lookup(urlString);
  if (id === null) showMissing(tabId, urlString).catch(() => {});
  if (!id) return null;

  const { opened = {} } = await browser.storage.local.get(['opened']);
  const now = Date.now();
  const openNow = fresh && autoOpens(current, site) && !(now - (opened[urlString] ?? 0) < COOLDOWN_MS);
  if (openNow) {
    const recent = Object.fromEntries(Object.entries(opened).filter(([, t]) => now - t < COOLDOWN_MS));
    await browser.storage.local.set({ opened: { ...recent, [urlString]: now } });
  }
  return { id, openNow };
}

/* Opens the QuickNews app from the native handler, which only does so on the Mac. */
async function openApp() {
  if (!IS_SAFARI) return { opened: false };
  const reply = await browser.runtime.sendNativeMessage(APP_ID, { action: 'openApp' }).catch(() => null);
  return { opened: reply?.opened === true };
}

/* Opens News from the native handler, which only does so on the Mac. */
async function openArticle(id) {
  if (!IS_SAFARI) return { opened: false };
  const reply = await browser.runtime.sendNativeMessage(APP_ID, { action: 'open', id }).catch(() => null);
  return { opened: reply?.opened === true };
}

async function siteStatus(host) {
  const { modes } = await settings();
  const site = siteFor(host, knownSites(modes));
  return { site: site ?? host.replace(/^www\./, ''), mode: modeFor(modes, site) };
}

async function setMode(site, mode) {
  if (!MODES.includes(mode)) return;
  if (IS_SAFARI) {
    await settings(); // makes sure the app group holds the settings before changing one
    await browser.runtime.sendNativeMessage(APP_ID, { action: 'setMode', site, mode }).catch(() => null);
    return; // the app group is the only copy; nothing reads extension storage once it's there
  }
  const modes = await localModes();
  await browser.storage.local.set({ modes: { ...modes, [site]: mode } });
}

const handlers = {
  checkPage: (m, sender) => checkPage(m.url, sender.tab?.id, m.inPlace === true, m.fresh !== false),
  // For the popup, which says whether News lacks the page or the lookup failed.
  lookup: async (m) => { const id = await lookup(m.url); return id === undefined ? { failed: true } : { id }; },
  open: (m) => openArticle(m.id),
  openApp: () => openApp(),
  siteStatus: (m) => siteStatus(m.host),
  setMode: (m) => setMode(m.site, m.mode)
};

// Callback style: Chrome ignores a promise returned from the listener.
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message.action];
  if (!handler) return false;
  Promise.resolve(handler(message, sender)).then(sendResponse, (e) => sendResponse({ error: String(e) }));
  return true;
});

// Website access can change in Safari's settings at any time; tell the app.
browser.permissions?.onAdded?.addListener(() => syncToApp().catch(() => {}));
browser.permissions?.onRemoved?.addListener(() => syncToApp().catch(() => {}));
browser.runtime.onStartup?.addListener(() => syncToApp().catch(() => {}));
browser.runtime.onInstalled?.addListener(() => syncToApp().catch(() => {}));

// A new page starts with the normal icon; checkPage grays it if News lacks it.
// Sites that change page without loading a new document only change the tab's
// URL, so the content script is told and checks the new page (content.js).
browser.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') setTabIcon(tabId, undefined).catch(() => {});
  if (change.url) Promise.resolve().then(() => browser.tabs.sendMessage(tabId, { action: 'urlChanged' })).catch(() => {});
});
