// Fetches a locked file, opens it with the key from the link, and shows what is inside. Text goes in as text only.
'use strict';
(() => {
const ONCE = 'Open the link from the chat once', LATE = 20, QUIET = 4 * 60, $ = id => document.getElementById(id), MARK = new Uint8Array([0x9b, 0x42, 0x58, 1]), MINUTE = 60, SILENT = 12 * MINUTE, text = s => new TextEncoder().encode(s);
if (top !== self) return;                                   // inside somebody else's page: nothing
const host = location.hostname, folder = location.pathname.split('/')[1];
const BASE = /\.github\.io$/.test(host) ? `https://raw.githubusercontent.com/${host.split('.')[0]}/${folder && !/\./.test(folder) ? folder : host}/data/` : 'data/';
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || /Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1;
const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const now = () => Date.now() / 1000, sleep = ms => new Promise(r => setTimeout(r, ms));

// -- the key: only two locks made from it stay on the phone, which a script can use but not read out
const idb = (() => {
  let base;
  const ready = () => base ??= new Promise((yes, no) => {
    const r = indexedDB.open('board', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kept');
    r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error);
  });
  const run = (mode, act) => ready().then(db => new Promise((yes, no) => {
    const t = db.transaction('kept', mode), r = act(t.objectStore('kept'));
    t.oncomplete = () => yes(r.result); t.onerror = t.onabort = () => no(t.error);
  })).catch(() => undefined);                               // a private window may keep nothing: then it works until it is closed
  return { get: k => run('readonly', s => s.get(k)), put: (k, v) => run('readwrite', s => s.put(v, k)), drop: k => run('readwrite', s => s.delete(k)) };
})();

async function locks(secret) {
  const raw = Uint8Array.from(atob(secret.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']), from = info => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text(info) });
  return { box: await crypto.subtle.deriveKey(from('box 1'), base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']),
    name: await crypto.subtle.deriveKey(from('name 1'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']) };
}

async function unlock(k, buffer) {
  const raw = new Uint8Array(buffer);
  if (raw.length < 64 || MARK.some((b, i) => raw[i] !== b)) throw Error('no mark');
  const inside = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(4, 16), additionalData: MARK }, k.box, raw.subarray(16));
  const packed = new Uint8Array(inside, 4, new DataView(inside).getUint32(0));
  return JSON.parse(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}

const name = async (k, what) => [...new Uint8Array(await crypto.subtle.sign('HMAC', k.name, text(what)))].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');

// -- fetching
let key, fresh = '', shown, missed = 0, cut = false, asked = 0, asking = false, wait = MINUTE, next = 0, wanting = false, tries = 0;

async function get(k, what) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), 15000);
  try {
    const r = await fetch(BASE + await name(k, what), { cache: 'no-store', credentials: 'omit', signal: stop.signal });
    if (r.status === 404) return null;
    if (!r.ok) throw 0;
    return await r.arrayBuffer();
  } catch { throw Error('net');
  } finally { clearTimeout(t); }
}

async function ask() {
  if (!key || asking) return;
  asking = true; asked = now(); next = asked + MINUTE;
  const k = key;
  try {
    let got = null, found = null;
    // right after opening a miss is tried again under names nobody has asked for yet: the host remembers a "no such file" for 5 minutes
    const m = Math.floor(now() / 60);
    for (const what of shown || !tries ? ['m' + m, 'latest'] : ['m' + (m + 8 - tries), 'm' + (m - tries)]) {
      const raw = await get(k, what);
      if (raw) try { found = await unlock(k, raw); got = raw; break; } catch { /* locked with another key, or broken */ }
    }
    if (k !== key) return;                                  // another link was opened meanwhile
    cut = false; wait = MINUTE;
    if (found) {
      // the PC sends once a minute, always at the same second: ask a little after that, and never twice for the same minute's name, which the host remembers
      const t = now() + 1; next = Math.max(found.beat + LATE + MINUTE * Math.ceil((t - found.beat - LATE) / MINUTE), (Math.floor(asked / 60) + 1) * 60 + 1);
      missed = 0; wanting = false;
      if (!shown || found.beat > shown.beat) {
        show(found);
        await idb.put('last', got); await idb.put('locks', k);
      }
    } else if (!shown && ++tries < 3) next = now() + 3 * tries;
    else if (++missed >= 3 || !shown) {                   // one miss can be the host's; three in a row mean the key no longer fits
      shown = undefined; tries = 0; await idb.drop('last');
      want();
    }
  } catch (e) {
    if (k !== key) return;
    if (e.message !== 'net') console.error(e);              // a mistake of this page, not of the connection
    cut = true; wait = Math.min(wait * 2, 10 * MINUTE); next = now() + wait;
    if (!shown) say('No connection. Trying again.');
  } finally { asking = false; tick(); if (k !== key) ask(); }
}

// the file from the chat opened this page and may hand it the key directly. Only asked for, and only taken, while there is none that fits; a wrong one opens nothing and is not kept
// Asked again and again for a while: a phone may put the tab with the file to sleep the moment this one opens
let asks = 0, again;
function want() { say(opener && !asks && !fresh ? 'One moment' : ONCE); wanting = true; clearInterval(again); if (opener) { beg(); again = setInterval(beg, 2000); } }
function beg() {
  if (!wanting || asks > 60) return clearInterval(again);
  if (++asks > 4) say(ONCE);
  opener.postMessage('key?', '*');
}
addEventListener('message', async e => {
  if (!wanting || !opener || e.source !== opener || typeof e.data !== 'string' || !SECRET.test(e.data)) return;
  if (e.data === fresh) return;                             // that one has been tried
  wanting = false; clearInterval(again);
  if (await use(e.data)) begin(); else want();
});

function say(words) { $('say').textContent = words; $('closed').hidden = false; $('open').hidden = true; document.title = 'Board'; }

// -- words for times
const clock = at => new Date(at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = at => new Date(at * 1000).toDateString() === new Date().toDateString() ? 'at ' + clock(at) : new Date(at * 1000).toLocaleDateString([], { weekday: 'long' }) + ' at ' + clock(at);
function span(s) {
  const m = Math.floor(Math.max(0, s) / 60);
  return m < 1 ? 'under 1 min' : m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : '') : Math.floor(m / 1440) + (m < 2880 ? ' day' : ' days');
}

const put = (el, words) => { if (el.textContent !== words) el.textContent = words; };

function tick() {
  if (!shown) return;
  const t = now(), silent = t - shown.beat > SILENT, quiet = !silent && t - shown.beat > QUIET, stuck = !silent && !quiet && shown.beat - shown.at > 3 * MINUTE, old = t - shown.at;
  const ago = old < 60 ? 'Just now' : span(old) + ' ago', el = $('age');
  el.dataset.is = cut || quiet ? 'cut' : silent || stuck ? 'old' : 'new';
  put(el.lastChild, cut ? `No connection here. This is from ${ago.toLowerCase()}, ${day(shown.at)}.`
    : silent ? `The PC is off or offline. Last heard ${ago}, ${day(shown.beat)}.`
    : quiet ? `Nothing new for ${span(t - shown.beat)}, since ${clock(shown.beat)}. The PC may be off.`
    : stuck ? `The PC is on, but its board doesn't answer. This is from ${ago}.` : ago === 'Just now' ? ago : 'Updated ' + ago);
  const until = silent || quiet || cut || stuck ? shown.at : t;      // nobody knows whether they are still at it: their time stands still too
  for (const e of document.querySelectorAll('.time[data-since]')) put(e, span(until - e.dataset.since));
}

// -- drawing
function make(tag, cls, ...inside) { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...inside); return e; }

function paint(canvas, pic) {
  const [w, colours, dots] = pic, id = colours + dots;
  if (canvas.drawn === id) return;
  canvas.drawn = id; canvas.width = w; canvas.height = dots.length / w;
  const c = canvas.getContext('2d');
  for (let i = 0; i < dots.length; i++) if (dots[i] !== '.') { c.fillStyle = colours[dots.charCodeAt(i) - 97]; c.fillRect(i % w, Math.floor(i / w), 1, 1); }
}

// the same thing keeps its element: what he has opened stays open, and nothing flickers
function fill(list, items, build, update) {
  const old = new Map([...list.children].map(e => [e.key, e]));
  items.forEach((item, i) => {
    let e = old.get(item.id);
    if (e) old.delete(item.id); else { e = build(item); e.key = item.id; }
    update(e, item);
    if (list.children[i] !== e) list.insertBefore(e, list.children[i] || null);
  });
  for (const e of old.values()) e.remove();
}

function buildRow() {
  const bits = Object.fromEntries(['name', 'time', 'what', 'full', 'when', 'by'].map(n => [n, make('span', n + (n === 'full' || n === 'when' ? ' by more' : ''))])), picture = make('canvas');
  picture.setAttribute('aria-hidden', 'true');
  const row = make('button', 'row', picture, make('span', '', make('span', 'top', bits.name, bits.time), bits.what, bits.full, bits.by, bits.when));
  row.type = 'button'; row.setAttribute('aria-expanded', 'false');
  row.onclick = () => row.setAttribute('aria-expanded', String(row.getAttribute('aria-expanded') !== 'true'));
  return Object.assign(make('li', '', row), { bits, picture });
}

function updateRow(e, r) {
  const p = e.bits, full = r.full && r.full !== r.what ? r.full : '';
  e.className = ['big', 'dim', 'bad'].filter(c => r[c]).join(' ');
  paint(e.picture, shown.pics[r.pic]);
  put(p.name, r.name); put(p.what, r.what || ''); put(p.full, full); put(p.by, r.by || '');
  p.what.hidden = !r.what; p.full.hidden = !full; p.by.hidden = !r.by; p.by.classList.toggle('more', !r.big);
  if (r.since) p.time.dataset.since = r.since; else { delete p.time.dataset.since; put(p.time, clock(r.at)); }
  put(p.when, r.since ? 'Since ' + clock(r.since) : 'Ended ' + day(r.at));
}

function buildAsk() {
  const e = make('li', '', make('span'), make('small'), make('div', 'acts'));
  return e;
}

function updateAsk(e, a) {
  const [words, note, acts] = e.children;
  put(words, a.text); put(note, a.note); note.hidden = !a.note;
  fill(acts, a.answers.map(([label, answer]) => ({ id: label, answer })), () => Object.assign(make('button', 'act'), { type: 'button' }), (b, x) => {
    if (!b.dataset.done) put(b, x.id === 'Done' ? 'Copy "Done"' : `Copy "${x.id}"`);
    b.onclick = async () => {
      const ok = await navigator.clipboard.writeText(x.answer).then(() => true, () => false);
      b.dataset.done = ok; put(b, ok ? 'Copied. Paste it in the chat' : 'Could not copy');
      clearTimeout(b.back); b.back = setTimeout(() => { delete b.dataset.done; put(b, `Copy "${x.id}"`); }, 4000);
    };
  });
}

function show(d) {
  const first = $('open').hidden, anchor = !first && scrollY > 0 && [...document.querySelectorAll('#lists li, #you li')].find(e => e.getBoundingClientRect().bottom > 60), from = anchor && anchor.getBoundingClientRect().top;
  shown = d;
  document.title = d.title;
  put($('title'), d.title); paint($('cat'), d.pics[d.cat]);
  const you = $('you'), [head, list, none] = you.children, some = d.you.items.length > 0;
  you.dataset.some = some; put(head, d.you.title); put(none, d.you.empty); head.hidden = list.hidden = !some; none.hidden = some;
  fill(list, d.you.items, buildAsk, updateAsk);
  $('counts').replaceChildren(...d.counts.map(([n, words]) => make('span', '', make('b', '', String(n)), words)));
  fill($('lists'), d.sections.filter(s => s.rows.length || s.empty), () => make('section', '', make('h2'), make('ul'), make('p', 'none'), make('p', 'rest')), (e, s) => {
    const [h, ul, no, rest] = e.children, more = s.all - s.rows.length;
    put(h, s.title); put(no, s.empty); no.hidden = s.rows.length > 0; put(rest, `And ${more} more.`); rest.hidden = more <= 0;
    fill(ul, s.rows, buildRow, updateRow);
  });
  $('closed').hidden = true; $('open').hidden = false;
  tick();
  if (anchor && anchor.isConnected) scrollBy(0, anchor.getBoundingClientRect().top - from);     // what he is reading stays under his eyes
  if (fresh && !installed) $('home').hidden = false;
}

// -- on the Home Screen. An iPhone gives the icon a memory of its own, so the icon must carry the key: it is put back into the address while he adds it
const how = $('home').querySelector('button');
how.onclick = () => {
  put($('home').firstElementChild, apple ? 'Now tap Share, then "Add to Home Screen". Do it within 3 minutes.' : 'Open the browser\'s menu (three dots), then "Add to Home screen".');
  how.hidden = true;
  if (apple && fresh) { history.replaceState(null, '', location.pathname + '#' + fresh); setTimeout(clean, 180000); }
};
const clean = () => { if (location.hash) history.replaceState(null, '', location.pathname); };

// -- start
const SECRET = /^[A-Za-z0-9_-]{43}$/;
async function use(secret) { try { key = await locks(secret); fresh = secret; missed = tries = 0; return true; } catch { return false; } }
function begin() { shown = undefined; say('One moment'); ask(); }

// from the link, or from the file, which opens this page in a window named after the key: that is there at once, also when the phone has put the file to sleep
async function take() {
  const named = window.name, link = location.hash.slice(1) || named;
  clean();
  if (SECRET.test(named)) { window.name = ''; if (opener) opener.postMessage('thanks', '*'); }
  return SECRET.test(link) && link !== fresh && use(link);
}

async function start() {
  if (!await take()) key = await idb.get('locks');
  if (!key) return want();
  const last = await idb.get('last');
  if (last) try { show(await unlock(key, last)); } catch { /* from another key */ }
  if (!shown) say('One moment');
  ask();
}

addEventListener('hashchange', async () => { if (how.hidden && location.hash.slice(1) === fresh) return; if (await take()) begin(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); if (now() - asked > 15) ask(); } });
addEventListener('online', () => { wait = MINUTE; ask(); });
setInterval(() => { if (document.hidden) return; tick(); if (now() >= next) ask(); }, 2000);
if (!apple) document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: 'manifest.json' }));
if ('serviceWorker' in navigator) {
  const own = window.trustedTypes ? trustedTypes.createPolicy('own', { createScriptURL: s => { if (s !== 'sw.js') throw Error(s); return s; } }) : { createScriptURL: s => s };
  navigator.serviceWorker.register(own.createScriptURL('sw.js')).catch(() => {});
}
start();
})();
