/*
 * Asks the background script whether this page is an Apple News article. On a
 * hit it opens News (if automatic) and shows a pill that opens the article.
 *
 * On iPhone and iPad the pill links to https://apple.news/<id>, a universal
 * link, which opens News directly when tapped from a publisher's page. Elsewhere
 * the background script opens News natively (Safari on the Mac) or the page
 * navigates to the applenewss: scheme, which Chrome confirms in a dialog.
 *
 * Many sites move between pages without loading a new document. The background
 * script reports each change of the tab's URL, and the new page is checked then.
 */
(() => {
  if (window.top !== window) return;

  const touchDevice = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  /* A URL without its query and fragment, which sites often rewrite in place. */
  const pageOf = (href) => { const { origin, pathname } = new URL(href); return origin + pathname; };

  let checked = null; // the page the last check was for
  let pill = null;    // the pill on show, if any

  function openArticle(id) {
    const viaScheme = () => { location.href = `applenewss:///${id}`; };
    if (touchDevice) return viaScheme();
    browser.runtime.sendMessage({ action: 'open', id }).then((r) => r?.opened || viaScheme(), viaScheme);
  }

  /* Checks the page the tab is on now. `inPlace`: it got here without a new document. */
  function check(inPlace) {
    const page = pageOf(location.href);
    checked = page;
    browser.runtime.sendMessage({ action: 'checkPage', url: location.href, ...(inPlace && { inPlace }) }).then((result) => {
      if (!result?.id || checked !== page) return; // no article, or the tab has moved on again
      if (result.openNow) openArticle(result.id);
      if (document.body) showPill(result.id, page);
      else document.addEventListener('DOMContentLoaded', () => showPill(result.id, page), { once: true });
    }, () => {});
  }

  function showPill(id, page) {
    if (checked !== page) return;
    pill?.remove();
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom))';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        .pill { display:flex; align-items:center; gap:4px; padding:4px; border-radius:999px;
                background:rgba(28,28,30,.92); box-shadow:0 4px 16px rgba(0,0,0,.3);
                font:600 15px -apple-system,system-ui,sans-serif; -webkit-backdrop-filter:blur(12px); }
        a { color:#fff; text-decoration:none; padding:8px 12px 8px 14px; white-space:nowrap; }
        button { all:unset; color:rgba(255,255,255,.6); font-size:18px; line-height:1; padding:8px 12px; cursor:pointer; }
      </style>
      <div class="pill">
        <a href="https://apple.news/${id}">Open in News</a>
        <button aria-label="Dismiss">&times;</button>
      </div>`;
    if (!touchDevice) {
      root.querySelector('a').addEventListener('click', (e) => {
        e.preventDefault();
        openArticle(id);
      });
    }
    root.querySelector('button').addEventListener('click', () => host.remove());
    document.documentElement.appendChild(host);
    pill = host;
  }

  // The tab's URL changed. If that's a different page in this same document,
  // the old page's pill goes and the new page is checked.
  browser.runtime.onMessage.addListener((message) => {
    if (message?.action !== 'urlChanged' || pageOf(location.href) === checked) return;
    pill?.remove();
    pill = null;
    check(true);
  });

  check(false);
})();
