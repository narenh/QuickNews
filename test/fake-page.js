// Loads the real content.js in a fake page. `background` answers its messages.
const fs = require('node:fs');
const vm = require('node:vm');
const R = `${__dirname}/../Extension/Resources/`;

function load(background, { url = 'https://www.wsj.com/', navigation = 'navigate', hidden = false } = {}) {
  const sent = [], pills = [], listeners = {};
  let onMessage = () => {};
  const on = (type, f) => { (listeners[type] ??= []).push(f); };
  const off = (type, f) => { listeners[type] = (listeners[type] ?? []).filter((g) => g !== f); };
  const fire = (type) => { for (const f of [...(listeners[type] ?? [])]) f({}); };
  const element = () => {
    const el = {
      style: {},
      attachShadow: () => {
        const parts = { a: { addEventListener() {} }, button: { addEventListener() {} } };
        return { set innerHTML(html) { el.href = /href="([^"]+)"/.exec(html)[1]; }, querySelector: (q) => parts[q] };
      },
      remove: () => { const i = pills.indexOf(el); if (i >= 0) pills.splice(i, 1); }
    };
    return el;
  };
  const document = {
    body: {}, visibilityState: hidden ? 'hidden' : 'visible',
    createElement: element,
    documentElement: { appendChild: (el) => pills.push(el) },
    addEventListener: on, removeEventListener: off
  };
  const browser = {
    runtime: {
      sendMessage: async (m) => { sent.push(m); return background(m); },
      onMessage: { addListener: (f) => { onMessage = f; } }
    }
  };
  const ctx = vm.createContext({
    browser, document, URL, Date, console,
    navigator: { userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 0 },
    location: { href: url },
    performance: { getEntriesByType: () => [{ type: navigation }] },
    addEventListener: on, removeEventListener: off
  });
  ctx.window = ctx;
  ctx.top = ctx;
  const settle = () => new Promise((r) => setTimeout(r, 10));
  vm.runInContext(fs.readFileSync(R + 'content.js', 'utf8'), ctx);
  return {
    sent, pills, settle,
    opened: () => sent.filter((m) => m.action === 'open').map((m) => m.id),
    checks: () => sent.filter((m) => m.action === 'checkPage'),
    // The site moves to another URL without loading a new document; `back` when it's the Back button.
    async pushState(to, { back = false } = {}) {
      ctx.location.href = to;
      if (back) fire('popstate');
      onMessage({ action: 'urlChanged' });
      await settle();
    },
    async show() { document.visibilityState = 'visible'; fire('visibilitychange'); await settle(); }
  };
}

module.exports = { load };
