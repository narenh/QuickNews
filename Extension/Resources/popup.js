const $ = (id) => document.getElementById(id);
const send = (action, fields = {}) => browser.runtime.sendMessage({ action, ...fields });

(async () => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });

  const safari = browser.runtime.getURL('').startsWith('safari-web-extension:');

  // Safari only: Chrome has no app to open.
  if (safari) {
    $('app').hidden = false;
    $('app').onclick = async () => {
      const { opened } = await send('openApp');
      // iOS: the extension can't launch the app itself, so the page asks Safari to.
      if (!opened && tab?.id !== undefined) await browser.tabs.update(tab.id, { url: 'quicknews://' });
      window.close();
    };
  }

  if (!/^https?:/.test(tab?.url ?? '')) {
    $('open').disabled = true;
    // Safari also hides the URL of a website the extension isn't allowed on.
    $('note').textContent = safari
      ? 'Open a web page, or allow QuickNews on this website in Safari\u2019s settings.'
      : 'Open a web page first.';
    $('site-settings').hidden = true;
    return;
  }

  const { site, mode } = await send('siteStatus', { host: new URL(tab.url).hostname });
  $('site').textContent = site;
  const hints = {
    off: 'Articles on this site aren\u2019t checked.',
    ask: 'Articles are checked. Tap the button on the page to open News.',
    auto: 'Articles are checked and open in News by themselves.'
  };
  const show = (m) => {
    document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === m)));
    $('mode-hint').textContent = hints[m];
  };
  show(mode);
  document.querySelectorAll('.seg button').forEach((b) => {
    b.onclick = () => { show(b.dataset.mode); send('setMode', { site, mode: b.dataset.mode }); };
  });

  $('open').onclick = async () => {
    $('open').disabled = true;
    $('note').textContent = 'Looking it up\u2026';
    const found = await send('lookup', { url: tab.url }).catch(() => null);
    const id = found?.id;
    if (!id) {
      // No answer, an error or `failed` means the index couldn't be read; a null id is a real miss.
      const missing = found && !found.failed && !found.error;
      $('note').textContent = missing ? 'Apple News doesn\u2019t have this page.' : 'Couldn\u2019t check Apple News. Try again.';
      $('open').disabled = false;
      return;
    }
    const { opened } = await send('open', { id });
    if (!opened) await browser.tabs.update(tab.id, { url: `applenewss:///${id}` });
    window.close();
  };
})();
