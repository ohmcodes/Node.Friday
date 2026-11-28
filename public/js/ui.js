// Tiny UI helpers: hyperscript, toast, modal, markdown (escaped first => XSS safe), formatting.
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) { if (kid == null || kid === false) continue; el.append(kid instanceof Node ? kid : document.createTextNode(String(kid))); }
  return el;
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const mount = (el, ...kids) => { clear(el); el.append(...kids.flat(Infinity).filter(Boolean)); return el; };

export function toast(msg, level = 'info', ms = 3500) {
  const t = h('div', { class: 'toast' + (level === 'error' ? ' err' : '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

export function modal(build, { wide = false, onClose } = {}) {
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const box = h('div', { class: 'modal', style: wide ? { maxWidth: '1000px' } : {} });
  const ov = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === ov) close(); } }, box);
  document.addEventListener('keydown', esc);
  document.body.append(ov);
  build(box, close);
  return close;
}

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^(https?:\/\/|\/api\/attachments\/|\/#\/|mailto:)/i.test(u) ? u : '#');

/** Minimal markdown: escapes everything first, then applies a safe subset. Attachment images/videos render inline. */
export function md(src = '') {
  const blocks = [];
  let s = escHtml(src).replace(/```([\s\S]*?)```/g, (_m, c) => { blocks.push(`<pre><code>${c.replace(/^\w*\n/, '')}</code></pre>`); return `\u0000${blocks.length - 1}\u0000`; });
  // Generated tags are stashed behind placeholders so later regex passes can never re-parse (and break out of) their attributes.
  const stash = (html) => { blocks.push(html); return `\u0000${blocks.length - 1}\u0000`; };
  const attr = (v) => escHtml(v.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, url) => {
    const u = attr(safeUrl(url.replace(/&amp;/g, '&')));
    return stash(/\.(mp4|webm|mov)(\?|$)/i.test(alt + url) || /^video:/i.test(alt) ? `<video src="${u}" controls preload="metadata"></video>` : `<img alt="${attr(alt).replace(/\u0000/g, '')}" src="${u}">`);
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t, url) => stash(`<a href="${attr(safeUrl(url.replace(/&amp;/g, '&')))}" target="_blank" rel="noopener noreferrer">${t}</a>`));
  s = s.replace(/^(#{1,4}) (.*)$/gm, (_m, h1, t) => `<h${h1.length + 1}>${t}</h${h1.length + 1}>`);
  s = s.replace(/^&gt; (.*)$/gm, '<blockquote>$1</blockquote>');
  s = s.replace(/^\s*- \[( |x)\] (.*)$/gm, (_m, c, t) => `<div>${c === 'x' ? '☑' : '☐'} ${t}</div>`);
  s = s.replace(/^\s*[-*] (.*)$/gm, '<li>$1</li>').replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/`([^`\n]+)`/g, '<code>$1</code>');
  s = s.replace(/(^|\s)@([\w.\-]+)/g, '$1<span class="mention">@$2</span>');
  s = s.replace(/(^|\s)#([A-Z][A-Z0-9]{0,5}-\d+)/g, '$1<a href="/#/key/$2">#$2</a>');
  s = s.split(/\n{2,}/).map((p) => (/^<(h\d|ul|pre|blockquote|div)/.test(p.trim()) ? p : `<p>${p.replace(/\n/g, '<br>')}</p>`)).join('');
  s = s.replace(/\u0000(\d+)\u0000/g, (_m, i) => blocks[i]);
  const d = h('div', { class: 'md' }); d.innerHTML = s; return d;
}

export const ago = (t) => {
  const s = Math.max(1, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(t).toLocaleDateString();
};
export const initials = (n = '?') => n.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
export const avatar = (name) => h('span', { class: 'avatar', title: name }, initials(name));
export const handleOf = (name = '') => name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');

export function field(label, input) { return h('div', null, h('label', null, label), input); }
export function select(options, value, attrs = {}) {
  return h('select', attrs, options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === value }, l); }));
}
