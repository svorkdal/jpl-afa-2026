// Notable moments and the team's notes in the 3D viewer.
//
// Reads   <data>/moments.json      the moments of the event viewer (tools/team_viewer), made by moments_export.py
//         <data>/team_record.json  optional: the team record as the Race Analysis app keeps it (local viewer only)
// Writes  this browser's localStorage, in the team record's own format (tools/team_viewer/src/js/62_record.js,
//         lib/race_analysis/record.py): key "ra.record.<slug>" = {app, format, race, entries}.  A note made here is a
//         "comment" on a moment or a team-added "moment"; "Download" writes a .racerecord file that the event viewer
//         and the app import.  Served from the same address as the event viewer, both pages share the one record.
// Everything listed is a notable moment (unconfirmed): only the team or the video says what happened.
const APP = 'race-analysis-record';
const TYPES = ['other', 'pass', 'near miss', 'contact', 'all four off', 'two wheels off', 'spin', 'mechanical', 'flag / steward', 'pit', 'funny'];
const MAX = { author: 40, note: 600, text: 2000, title: 90 };
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const txt = (v, max) => String(v ?? '').replace(/[‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const clock = u => new Date(u * 1000).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' });

let O = null, ALL = [], pub = [], D = null, list = [], listT = [], sel = null, last = -1, open = false, shownKey = '', storeOK = true;

const key = () => 'ra.record.' + O.slug;
function stored() {                    // the record this browser keeps; null when it is there but cannot be read (then nothing is written)
  let raw = null;
  try { raw = localStorage.getItem(key()); } catch (e) { storeOK = false; return { entries: [] }; }
  if (!raw) return { entries: [] };
  try { const d = JSON.parse(raw); return d && Array.isArray(d.entries) ? d : null; } catch (e) { return null; }
}
function entries() {                   // this browser's entries and the app's (if served), by id, without the retracted ones
  const by = new Map();
  for (const e of pub.concat((stored() || { entries: [] }).entries)) if (e && typeof e.id === 'string' && !by.has(e.id)) by.set(e.id, e);
  const gone = new Set(); for (const e of by.values()) if (e.kind === 'retract') gone.add(e.target);
  return [...by.values()].filter(e => !gone.has(e.id)).sort((a, b) => String(a.t) < String(b.t) ? -1 : 1);
}
function author() {
  let a = txt($('nau').value, MAX.author);
  if (!a) { $('nau').focus(); say('Type your name first: it goes on your notes.'); return ''; }
  try { localStorage.setItem('ra.author', a); } catch (e) { /* private window */ }
  return a;
}
function add(kind, fields) {
  const d = stored();
  if (!d) { say('The notes stored in this browser could not be read, so nothing was written over them.'); return null; }
  const a = author(); if (!a) return null;
  let maxT = 0; for (const e of d.entries) { const x = Date.parse(e.t); if (x > maxT) maxT = x; }
  const id = 'e' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
  const e = Object.assign({ id, kind, author: a, t: new Date(Math.max(Date.now(), maxT + 1)).toISOString() }, fields);
  try {
    localStorage.setItem(key(), JSON.stringify({ app: APP, format: 1, race: O.slug, entries: d.entries.concat([e]) }));
    let L = null; try { L = JSON.parse(localStorage.getItem(key() + '.local') || 'null'); } catch (x) { L = null; }
    L = L && typeof L === 'object' ? L : {}; L.author = L.author || a; L.unsent = (Array.isArray(L.unsent) ? L.unsent : []).concat([id]);
    localStorage.setItem(key() + '.local', JSON.stringify(L));
  } catch (x) { say('This browser does not keep data for this page (a private window?). The note was not saved.'); return null; }
  return e;
}
function say(m) { $('nmsg').textContent = m; }

// the moments of this day in the viewer's time (seconds from the day's t0), the team's own included
function rebuild() {
  if (!D) return;
  const E = entries(), lapT0 = new Map(D.laps.map(l => [l.lap, l.t0]));
  const says = new Map(); const push = (k, s) => { if (!says.has(k)) says.set(k, []); says.get(k).push(s); };
  for (const e of E) {
    if (e.kind === 'comment') push(e.moment, { who: e.author, text: e.text });
    else if (e.kind === 'verdict') push(e.moment, { who: e.author, text: 'verdict: ' + e.verdict + (e.source ? ' (' + e.source + ')' : '') + (e.note ? '. ' + e.note : '') });
  }
  list = [];
  for (const m of ALL) { const tt = m.t - D.t0; if (tt >= 0 && tt <= D.dur) list.push({ k: m.k, tt, src: m.src, ty: m.ty, ti: m.ti, dr: m.dr, sev: m.sev, says: says.get(m.k) || [] }); }
  for (const e of E) if (e.kind === 'moment' && lapT0.has(e.lap)) {
    const tt = lapT0.get(e.lap) + (+e.off || 0);
    list.push({ k: e.id, tt, src: 'team', ty: e.type, ti: e.title || e.type, dr: e.author, says: (e.note ? [{ who: e.author, text: e.note }] : []).concat(says.get(e.id) || []) });
  }
  list.sort((a, b) => a.tt - b.tt); listT = list.map(m => m.tt); shownKey = '';
}
const col = m => m.src === 'team' ? '#ffd43b' : m.src === 'race' ? '#8b95a3' : m.sev >= 3 ? '#ff8787' : '#d9a5a5';
function bis(arr, v) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= v) lo = m + 1; else hi = m; } return lo; }

function render(t) {
  if (!open || !D) return;
  const sm = document.body.classList.contains('sm'), i = bis(listT, t), a = Math.max(0, i - (sm ? 2 : 3)), near = list.slice(a, a + (sm ? 4 : 7));
  const k = near.map(m => m.k + m.says.length).join() + '|' + sel + '|' + Math.floor(t);
  if (k === shownKey) return; shownKey = k;
  $('nl').innerHTML = near.map(m => `<div class="nm${m.k === sel ? ' on' : ''}${m.tt <= t ? ' past' : ''}" data-k="${esc(m.k)}"><i style="background:${col(m)}"></i><b>${esc(clock(D.t0 + m.tt))}</b> ${esc(m.ti)}`
    + `<small>${m.src === 'tel' ? 'from telemetry, unconfirmed' : m.src === 'team' ? 'added by ' + esc(m.dr) : 'race event'}${m.src !== 'team' && m.dr ? ' · ' + esc(m.dr) : ''}</small>`
    + m.says.map(s => `<p><u>${esc(s.who)}</u> ${esc(s.text)}</p>`).join('') + '</div>').join('') || '<div class="nm"><small>No moments on this day yet.</small></div>';
  for (const el of $('nl').children) if (el.dataset.k) el.onclick = () => { const m = list.find(x => x.k === el.dataset.k); sel = sel === m.k ? null : m.k; shownKey = ''; if (sel) O.seek(Math.max(0, m.tt - 8)); form(); render(O.now()); };
  form();
}
function form() {
  const m = sel && list.find(x => x.k === sel);
  $('nty').style.display = m ? 'none' : '';
  $('nsv').textContent = m ? 'Comment on it' : 'Add at ' + clock(D.t0 + O.now());
  $('ntx').placeholder = m ? 'Your comment on: ' + m.ti : 'What happened here? (a new moment at this instant)';
  const n = (stored() || { entries: [] }).entries.length;
  $('nex').textContent = 'Download my notes' + (n ? ' (' + n + ')' : ''); $('nex').disabled = !n;
}
function save() {
  const text = txt($('ntx').value, MAX.text); if (!text) { $('ntx').focus(); return; }
  const m = sel && list.find(x => x.k === sel); let e;
  if (m) e = add('comment', { moment: m.k, text });
  else {
    const t = O.now(), l = D.laps.find(x => t >= x.t0 && t <= x.t1) || D.laps[0];
    e = add('moment', { type: $('nty').value, title: text.slice(0, MAX.title), note: text.length > MAX.title ? text.slice(0, MAX.note) : '',
      lap: l.lap, off: Math.round((t - l.t0) * 100) / 100, s: null, x: null, y: null, corner: null });
  }
  if (!e) return;
  $('ntx').value = ''; say('Saved in this browser. Download the file to share it with the team.'); rebuild(); O.redraw(); render(O.now());
}
function download() {
  const d = stored(); if (!d || !d.entries.length) return;
  const a = txt($('nau').value, MAX.author) || 'team';
  const body = JSON.stringify({ app: APP, format: 1, race: O.slug, author: a, exported_utc: new Date().toISOString(), entries: d.entries }, null, 1) + '\n';
  const el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  el.download = (O.slug.replace(/_/g, ' ') + ' record - ' + a).replace(/[^\w .-]/g, '') + '.racerecord'; document.body.appendChild(el); el.click(); el.remove();
  say('Saved a .racerecord file. In the event viewer or the Race Analysis app: Import.');
}

export const Notes = {
  // o: { slug, data (address of the data folder), record (is team_record.json served: the local viewer only), now() -> t, seek(t), redraw(), toast(a, b, cls) }
  async init(o) {
    O = o;
    const get = async f => { try { const r = await fetch(o.data + f); return r.ok ? await r.json() : null; } catch (e) { return null; } };
    const [m, r] = await Promise.all([get('moments.json'), o.record ? get('team_record.json') : null]);
    ALL = (m && m.moments) || []; pub = (r && Array.isArray(r.entries) ? r.entries : []);
    const p = $('notes');
    p.innerHTML = `<div class="nh"><b>Notable moments and notes</b><span><button id="npv" title="previous moment">◂</button><button id="nnx" title="next moment">▸</button><button id="ncl" title="close (N)">×</button></span></div>
<div id="nl"></div>
<div class="nf"><input id="ntx" maxlength="${MAX.text}"></div>
<div class="nf"><select id="nty" title="what kind of moment">${TYPES.map(x => `<option>${x}</option>`).join('')}</select><span class="sp"></span><button id="nsv"></button></div>
<div class="nf"><input id="nau" maxlength="${MAX.author}" placeholder="Your name"><button id="nex"></button></div>
<small id="nmsg">Moments from telemetry and video are unconfirmed: the team or the video says what happened. Notes stay in this browser until you download them; the file opens in the event viewer and the Race Analysis app (Import).</small>`;
    try { $('nau').value = localStorage.getItem('ra.author') || ''; } catch (e) { /* private window */ }
    $('ncl').onclick = () => Notes.toggle(false); $('nsv').onclick = save; $('nex').onclick = download;
    $('ntx').onkeydown = ev => { if (ev.key === 'Enter') save(); };
    const jump = d => { const t = O.now(), i = d > 0 ? bis(listT, t + 9) : bis(listT, t + 7) - 2; if (i >= 0 && i < list.length) { sel = list[i].k; shownKey = ''; O.seek(Math.max(0, list[i].tt - 8)); render(O.now()); } };
    $('npv').onclick = () => jump(-1); $('nnx').onclick = () => jump(1);
    addEventListener('storage', ev => { if (ev.key === key()) { rebuild(); O.redraw(); render(O.now()); } });
    return ALL.length;
  },
  setDay(d, t) { D = d; sel = null; rebuild(); last = bis(listT, t) - 1; },
  seeked(t) { last = bis(listT, t) - 1; shownKey = ''; render(t); },
  toggle(on) { open = on ?? !open; $('notes').style.display = open ? 'block' : 'none'; document.body.classList.toggle('notes', open); shownKey = ''; if (D) render(O.now()); },
  // called a few times a second while the day plays: a toast when a moment comes up, and the list kept on the present
  tick(t) {
    const i = bis(listT, t) - 1;
    if (i !== last) {
      if (i >= 0 && i === last + 1 && t - listT[i] < 3) { const m = list[i]; if (m.src !== 'race') O.toast(m.src === 'team' ? `Note from ${esc(m.dr)}` : 'Notable moment (unconfirmed)', esc(m.ti) + (m.says.length ? ` · ${m.says.length} note${m.says.length > 1 ? 's' : ''}` : ''), 'n'); }
      last = i;
    }
    render(t);
  },
  draw(g, X) { for (const m of list) if (m.src !== 'race') { g.fillStyle = col(m); g.fillRect(X(m.tt) - 1, 33.5, 2.5, 3); } },
};
