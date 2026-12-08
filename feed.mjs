// feed.mjs: the feed page module. Lists the newest events from GET /api/feed/ with an oracle filter, an event filter and a
// limit; refreshes every 15 s. Mounted by Studio's PluginScene with { el, host, api }; it draws DOM only and never sets
// innerHTML, every string from an event goes in as a text node.
const CSS = `.fd{color-scheme:dark;color:#e8e6df;font:13.5px/1.45 -apple-system,system-ui,sans-serif;padding:16px 24px;display:flex;flex-direction:column;gap:12px;height:100%;overflow:hidden}
.fd *{box-sizing:border-box;scrollbar-width:thin}.fd h1{margin:0;font-size:20px;font-weight:600}
.fd-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}.fd-dim{color:#8a8a93}
.fd input,.fd select,.fd button{font:inherit;color:inherit;height:32px;padding:0 12px;border:1px solid rgba(255,255,255,.12);border-radius:8px;background:rgba(16,18,26,.92)}
.fd button{cursor:pointer}.fd :is(input,select,button):focus-visible{outline:2px solid #7cc4ff;outline-offset:2px}
.fd-list{flex:1 1 0;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:8px}
.fd-row{border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:8px 12px;background:rgba(255,255,255,.03)}
.fd-top{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}.fd-top b{font-weight:600}
.fd-ev{color:#7cc4ff}.fd-live{color:#6fd4a0}.fd-msg{margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere}
.fd-state{padding:16px;border:1px solid rgba(255,255,255,.12);border-radius:8px}.fd-state.err{color:#ff8a8a;border-color:rgba(255,138,138,.55)}`;
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, String(v));
  }
  el.append(...kids.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
};
const url = (ctx, p) => (typeof ctx.api === 'function' ? ctx.api(p) : p);

export function mountFeed(ctx) {
  let disposed = false, timer = 0, token = 0, active = [];
  const oracle = h('input', { type: 'search', placeholder: 'oracle', 'aria-label': 'oracle', onchange: () => load() });
  const event = h('input', { type: 'search', placeholder: 'event', 'aria-label': 'event', onchange: () => load() });
  const limit = h('select', { 'aria-label': 'limit', onchange: () => load() }, ...[50, 100, 200].map((n) => h('option', { value: n }, `${n} events`)));
  const count = h('span', { class: 'fd-dim', 'aria-live': 'polite' });
  const list = h('div', { class: 'fd-list' });
  const root = h('div', { class: 'fd', 'data-view': 'feed' }, h('style', {}, CSS),
    h('div', { class: 'fd-bar' }, ctx.host?.title ? null : h('h1', {}, 'Feed'), oracle, event, limit, h('button', { type: 'button', onclick: () => load() }, 'Refresh'), count), list);
  ctx.el.append(root);
  ctx.host?.title?.({ title: 'Feed', meta: 'loading…' });

  const note = (text, cls = '') => list.replaceChildren(h('div', { class: `fd-state ${cls}`.trim(), role: cls ? 'alert' : 'status' }, text));
  async function load() {
    const mine = ++token, p = new URLSearchParams({ limit: limit.value });
    if (oracle.value.trim()) p.set('oracle', oracle.value.trim());
    if (event.value.trim()) p.set('event', event.value.trim());
    try {
      const res = await fetch(url(ctx, `/api/feed/?${p}`));
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) throw new Error(body?.error || `${res.status} ${res.statusText}`);
      if (mine !== token || disposed) return;
      active = Array.isArray(body.active_oracles) ? body.active_oracles : [];
      const events = Array.isArray(body.events) ? body.events : [];
      count.textContent = `${events.length} of ${body.total} events${active.length ? ` · ${active.length} active` : ''}`;
      ctx.host?.title?.({ title: 'Feed', meta: count.textContent });
      if (!events.length) return note('No events yet. POST /api/feed/ with { oracle, event } adds one.');
      list.replaceChildren(...events.map((e) => h('div', { class: 'fd-row' },
        h('div', { class: 'fd-top' }, h('b', { class: active.includes(e.oracle) ? 'fd-live' : '' }, e.oracle), h('span', { class: 'fd-ev' }, e.event),
          h('span', { class: 'fd-dim' }, [e.project, e.session_id, e.host].filter(Boolean).join(' · ')), h('span', { class: 'fd-dim' }, `${e.timestamp} · ${e.source}`)),
        e.message ? h('div', { class: 'fd-msg' }, e.message) : null)));
    } catch (e) { if (mine === token && !disposed) { count.textContent = 'could not load'; note(String(e?.message || e), 'err'); } }
  }
  note('Loading…');
  load();
  timer = setInterval(load, 15000);
  return { dispose() { disposed = true; token++; clearInterval(timer); root.remove(); } };
}

export default { name: 'feed', mount: (ctx) => mountFeed(ctx) };
