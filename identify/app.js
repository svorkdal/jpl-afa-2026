// Help identify: explainer + player with the tracked boxes, three answer queues, car book, database, send your answers.
// Static page: answers live in this browser (localStorage) until the person sends them (a file, or a GitHub issue).
'use strict';
const REPO = 'svorkdal/jpl-afa-2026', KEY = 'afa26.identify.answers', NAMEKEY = 'afa26.identify.name';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = n => Number(n).toLocaleString('en-US');
let Q, CLIPS, BOOK, SUM, COMM = {}, mine = {}, tab = 'how', idx = { cars: 0, flags: 0, service: 0 }, todo = true, cur = {};
try { mine = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { mine = {}; }
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(mine)); } catch (e) { /* private mode: answers last for this visit */ } };
const TABS = [['how', 'How it works'], ['cars', 'Cars'], ['flags', 'Flags and boards'], ['service', 'Service vehicles'], ['book', 'Car book'], ['data', 'Database'], ['mine', 'My answers']];
const HELP = {
  cars: 'A car followed on our video that has no sure number. Look at the close-ups, then type its number or pick it from the car book.',
  flags: 'One pass of a flag station. The five frames are 0.2 s apart: say what was showing.',
  service: 'The search thinks this may be a tow truck, pickup or ambulance. Say what it is and what it is doing.' };

async function init() {
  const j = (f, d) => fetch(f).then(r => r.ok ? r.json() : d).catch(() => d);
  [Q, CLIPS, BOOK, SUM, COMM] = await Promise.all([j('data/items.json'), j('data/clips.json', []), j('data/carbook.json', {}), j('data/summary.json', {}), j('data/community.json', {})]);
  if (!Q) { $('main').innerHTML = '<p>The data for this page did not load. Try again in a minute.</p>'; return; }
  addEventListener('hashchange', route); addEventListener('keydown', keys);
  route();
}
function route() {
  const h = new URLSearchParams(location.hash.slice(1)); tab = TABS.some(t => t[0] === h.get('t')) ? h.get('t') : 'how';
  if (h.get('i') && Q.queues[tab]) { const k = list(tab, false).findIndex(i => i.id === h.get('i')); if (k >= 0) { todo = false; idx[tab] = k; } }
  stopPlayer(); nav();
  ({ how, cars: queue, flags: queue, service: queue, book, data, mine: mineTab })[tab]();
  scrollTo(0, 0);
}
function nav() {
  const n = q => Q.items.filter(i => i.q === q).length, done = Object.keys(mine).length;
  $('nav').innerHTML = TABS.map(([k, t]) => `<a href="#t=${k}" class="${k === tab ? 'on' : ''}">${t}${Q.queues[k] ? `<small>${n(k)}</small>` : k === 'mine' && done ? `<small>${done}</small>` : ''}</a>`).join('');
}
const list = (q, onlyTodo = todo) => Q.items.filter(i => i.q === q && (!onlyTodo || !mine[i.id]));
const carLine = n => { const c = BOOK[n]; return c ? `${esc(c.team)} · class ${esc(c.cls)} · ${esc(c.make)}` : 'not in the entry list'; };

// ------------------------------------------------------------------------------------------------ how it works
let P = null;
function how() {
  const s = SUM, q = s.queue || {};
  $('main').innerHTML = `
<p>Timing knows when each car crosses a loop in the track. It does not know which car is in front of our windshield at Turn 7. The video does, but only as pictures.
This page shows how the two are joined, how sure the result is, and where a person is still better than the machine.</p>
<div class="flow">
<div><b><i>1</i>Video</b>Every lap of our onboard camera, 5 frames a second.</div>
<div><b><i>2</i>Find</b>A detector draws a box around every vehicle.</div>
<div><b><i>3</i>Follow</b>Boxes are joined over time; each gets a distance.</div>
<div><b><i>4</i>Name</b>Timing says who should be there; the car's look decides between them.</div>
<div><b><i>5</i>Check</b>People confirm or correct what the machine is unsure of.</div>
<div><b><i>6</i>Database</b>Every sighting, flag and answer, open to download.</div>
</div>
<h2>Watch it work</h2>
<p class="mu sm">Short pieces of the onboard video with the boxes the system drew. Switch between the three stages. Tap a car in the list to see what is known about it, or to say it is a different car.</p>
<div class="chips" id="clips"></div>
<div class="player">
 <div><div class="stage"><video id="pv" muted playsinline loop preload="metadata"></video><canvas id="pc"></canvas></div>
  <div class="ctl"><button id="pp" class="pri">Play</button><input type="range" id="ps" min="0" max="16" step="0.01" value="0" aria-label="position"><button id="sp">Speed 1×</button></div>
  <div class="chips" id="stg"></div><p class="sm" id="cap"></p>
  <div class="legend"><span><i style="border-color:#fff"></i>named by eye</span><span><i style="border-color:#ffd23f"></i>sure number</span><span><i style="border-top:3px dashed #ffd23f"></i>likely (shown with ?)</span><span><i style="border-color:#9aa3ad"></i>no number</span><span><i style="border-color:#5fd0ff"></i>flag station</span></div>
 </div>
 <div class="card"><h3 id="cl-t"></h3><p class="sm mu" id="cl-x"></p><h3 style="margin-top:10px">In view now</h3><div class="inview" id="inview"></div></div>
</div>
<h2>The steps, with the numbers</h2>
<div class="num">
 <div><b>${nf(s.laps)}</b><span>laps of video scanned</span></div><div><b>${nf(s.boxes)}</b><span>boxes drawn around vehicles</span></div>
 <div><b>${nf(s.tracks)}</b><span>sightings (a car followed for a while)</span></div><div><b>${nf(s.passes)}</b><span>passes of the ${s.stations} flag stations</span></div>
</div>
<div class="steps">
<div class="card"><p><span class="n">Find.</span>A general object detector looks at the picture 5 times a second and marks cars, trucks and anything else on wheels. It knows nothing about racing: a parked truck behind a fence gets a box too.</p></div>
<div class="card"><p><span class="n">Follow.</span>Boxes that continue each other become one sighting. The size and place of the box give a distance ahead and to the side, and our own GPS puts the sighting on the track map. A car is usually seen as several short sightings in a row (2 s is typical), which are joined when place and look agree.</p></div>
<div class="card"><p><span class="n">Name: timing.</span>From the timing loops, every car's gap to us is known around the lap, with an uncertainty. A sighting 30 m ahead at 60 mph is a car about 1 s ahead of us: usually two to six cars fit. When the timing shows an order change at the same moment the video shows a pass, that names the car outright.</p></div>
<div class="card"><p><span class="n">Name: look.</span>Each sighting is turned into a short description in numbers of how the car looks, and compared with reference views: ${nf(s.described)} cars described in the car book, and every sighting a person has named. Where timing and look point at the same car, it gets the number.</p></div>
<div class="card"><p><span class="n">How sure.</span>Of the ${nf(s.hours)} hours that some car is in a box, ${Math.round(s.share_sure * 100)} % has a sure number, ${Math.round(s.share_q * 100)} % a likely one (shown with a question mark) and ${Math.round((1 - s.share_sure - s.share_q) * 100)} % none.
Checked against ${nf(s.by_eye_answers)} sightings named by eye, each left out of its own check: a sure number was right 96 times in 100, a likely one 85 in 100.</p></div>
<div class="card"><p><span class="n">Flags.</span>The ${s.stations} flag posts and lit boards are on the map, so each time we pass one its corner of the picture is cut out. A small model per station sorts "something showing" from "nothing", then people look: ${nf(s.passes_read)} passes have been read by eye so far. Lit boards over-expose in the camera, so their colour and text can only be read by a person.</p></div>
</div>
<h2>Where you come in</h2>
<div class="steps">
<div class="card"><h3><a href="#t=cars">Cars: ${nf(q.cars)} to look at</a></h3><p>${nf(s.no_number_tracks)} sightings have no sure number. These are the ones large and long enough to recognise. If you know the cars, you will know most of them at a glance.</p></div>
<div class="card"><h3><a href="#t=flags">Flags and boards: ${nf(q.flags)}</a></h3><p>Station passes nobody has read yet. The machine thinks ${nf(s.passes_maybe)} more may show a yellow; these come first.</p></div>
<div class="card"><h3><a href="#t=service">Service vehicles: ${nf(q.service)}</a></h3><p>Possible tow trucks and pickups. They tell us what was behind a caution.</p></div>
<div class="card"><h3><a href="#t=mine">Sending your answers</a></h3><p>Answers stay in your browser until you send them: as a file, or posted on the project's GitHub page. They are added to the database and each named car becomes a reference view that helps name its other sightings.</p></div>
</div>
<p class="mu sm" style="margin-top:22px">Everything read from video is a notable moment (unconfirmed). A number says which transponder was most likely there. Nothing here says who was at fault for anything.</p>`;
  $('clips').innerHTML = CLIPS.map((c, i) => `<button data-i="${i}">${esc(c.title)}</button>`).join('');
  for (const b of $('clips').children) b.onclick = () => loadClip(+b.dataset.i, true);
  P = { i: 0, stage: 3, sp: 1, raf: 0 };
  $('stg').innerHTML = ['1 Find', '2 Follow', '3 Name'].map((t, i) => `<button data-s="${i + 1}">${t}</button>`).join('');
  for (const b of $('stg').children) b.onclick = () => { P.stage = +b.dataset.s; stageUI(); draw(); };
  const v = $('pv');
  $('pp').onclick = () => v.paused ? v.play() : v.pause();
  v.onplay = () => { $('pp').textContent = 'Pause'; }; v.onpause = () => { $('pp').textContent = 'Play'; };
  $('ps').oninput = e => { v.currentTime = +e.target.value; draw(); };
  $('sp').onclick = () => { P.sp = P.sp === 1 ? 0.5 : P.sp === 0.5 ? 0.25 : 1; v.playbackRate = P.sp; $('sp').textContent = `Speed ${P.sp}×`; };
  if (CLIPS.length) loadClip(0, false); stageUI();
  const loop = () => { if (tab !== 'how' || !P) return; draw(); P.raf = requestAnimationFrame(loop); }; loop();
}
function stopPlayer() { if (P) { cancelAnimationFrame(P.raf); const v = $('pv'); if (v) v.pause(); P = null; } }
function stageUI() {
  for (const b of $('stg').children) b.className = +b.dataset.s === P.stage ? 'sel' : '';
  $('cap').textContent = ['', 'Find: every vehicle the detector marks, 5 times a second. No idea yet which car is which, or even that two boxes are the same car.',
    'Follow: boxes joined into sightings, each with its distance ahead of us. Still no names.',
    'Name: the number timing and look agree on. Solid = sure, dashed with "?" = likely, grey = the machine does not know.'][P.stage];
}
function loadClip(i, play) {
  P.i = i; const c = CLIPS[i], v = $('pv');
  for (const b of $('clips').children) b.className = +b.dataset.i === i ? 'sel' : '';
  $('cl-t').textContent = c.title; $('cl-x').textContent = `${c.when} · ${c.text}`; $('ps').max = c.dur;
  v.src = c.file; v.playbackRate = P.sp; if (play) v.play().catch(() => {});
}
function boxAt(tr, t) {
  const T = tr.t, n = T.length; if (t < T[0] - 0.12 || t > T[n - 1] + 0.12) return null;
  let i = 0; while (i < n - 1 && T[i + 1] <= t) i++;
  const j = Math.min(n - 1, i + 1), gap = T[j] - T[i]; if (gap > 0.65 && t > T[i] + 0.12 && t < T[j] - 0.12) return null;
  const f = gap > 0 ? Math.max(0, Math.min(1, (t - T[i]) / gap)) : 0, b = tr.b, o = [];
  for (let k = 0; k < 4; k++) o.push(b[i * 4 + k] + (b[j * 4 + k] - b[i * 4 + k]) * f);
  o.push(tr.x[i] + (tr.x[j] - tr.x[i]) * f); return o;
}
const TIER = [{ c: '#9aa3ad', w: 1.5, d: [] }, { c: '#ffd23f', w: 2, d: [6, 4] }, { c: '#ffd23f', w: 2.5, d: [] }, { c: '#ffffff', w: 2.5, d: [] }];
function draw() {
  const v = $('pv'), cv = $('pc'); if (!v || !cv || !P) return;
  const c = CLIPS[P.i]; if (!c) return;
  const r = cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
  if (cv.width !== Math.round(r.width * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
  const g = cv.getContext('2d'), Wd = cv.width, Hd = cv.height, t = v.currentTime || 0; g.clearRect(0, 0, Wd, Hd);
  if (document.activeElement !== $('ps')) $('ps').value = t;
  g.font = `${Math.round(12.5 * dpr)}px -apple-system,Segoe UI,sans-serif`; g.textBaseline = 'bottom';
  const rows = [];
  for (const tr of c.tracks) {
    const b = boxAt(tr, t); if (!b) continue;
    const x = b[0] / 1000 * Wd, y = b[1] / 1000 * Hd, w = (b[2] - b[0]) / 1000 * Wd, h = (b[3] - b[1]) / 1000 * Hd;
    const st = P.stage === 3 ? TIER[tr.tier] : { c: P.stage === 2 ? '#7fe3ff' : '#ff8ad1', w: 1.5, d: [] };
    g.setLineDash(st.d.map(k => k * dpr)); g.lineWidth = st.w * dpr + 2 * dpr; g.strokeStyle = 'rgba(0,0,0,.55)'; g.strokeRect(x, y, w, h);
    g.lineWidth = st.w * dpr; g.strokeStyle = st.c; g.strokeRect(x, y, w, h); g.setLineDash([]);
    const lab = P.stage === 1 ? '' : P.stage === 2 ? `${Math.round(b[4])} m` : tr.tier === 0 ? '' : `#${tr.car}${tr.tier === 1 ? '?' : ''}`;
    if (lab && h > 9 * dpr) { const tw = g.measureText(lab).width + 8 * dpr, th = 17 * dpr; const lx = Math.max(0, Math.min(x, Wd - tw)), ly = Math.max(th, y); g.fillStyle = 'rgba(0,0,0,.72)'; g.fillRect(lx, ly - th, tw, th); g.fillStyle = st.c; g.fillText(lab, lx + 4 * dpr, ly - 1 * dpr); }
    rows.push([b[4], tr]);
  }
  for (const s of c.stations) if (Math.abs(t - s.t) < 1.6) {
    const x = s.b[0] / 1000 * Wd, y = s.b[1] / 1000 * Hd, w = (s.b[2] - s.b[0]) / 1000 * Wd, h = (s.b[3] - s.b[1]) / 1000 * Hd;
    g.lineWidth = 2 * dpr; g.strokeStyle = '#5fd0ff'; g.setLineDash([3 * dpr, 3 * dpr]); g.strokeRect(x, y, w, h); g.setLineDash([]);
    const lab = `${s.name}: ${s.read || 'not read yet'}`, tw = g.measureText(lab).width + 8 * dpr; const lx = Math.max(0, Math.min(x, Wd - tw)); g.fillStyle = 'rgba(0,0,0,.72)'; g.fillRect(lx, y + h, tw, 17 * dpr); g.fillStyle = '#5fd0ff'; g.fillText(lab, lx + 4 * dpr, y + h + 16 * dpr);
  }
  const key = rows.map(r => r[1].k).sort().join(',') + P.stage;
  if (key !== P.key) {
    P.key = key; rows.sort((a, b) => a[0] - b[0]);
    $('inview').innerHTML = rows.length ? rows.map(([x, tr]) => `<div class="row" data-k="${tr.k}"><b>${P.stage < 3 ? 'box' : tr.tier ? '#' + esc(tr.car) + (tr.tier === 1 ? '?' : '') : 'no number'}</b><span>${P.stage < 3 ? esc(tr.kind) : tr.tier ? esc(tr.team) + '<br><span class="tier">' + esc(tr.src) + '</span>' : '<span class="tier">' + (tr.car ? 'best guess #' + esc(tr.car) + ', weak' : 'nothing fits') + '</span>'}</span></div>`).join('') : '<p class="mu sm">No vehicle in view at this moment.</p>';
    for (const d of $('inview').querySelectorAll('.row')) d.onclick = () => trackCard(c.tracks.find(t => t.k === d.dataset.k));
  }
}
function trackCard(tr) {
  const v = $('pv'); if (v) v.pause();
  const id = `trk:${tr.k}:${tr.u0}`, c = BOOK[tr.car], a = mine[id];
  $('dlg').innerHTML = `<h3>${tr.tier ? `Car #${esc(tr.car)}${tr.tier === 1 ? ' (likely)' : ''}` : 'No sure number'}</h3>
<p class="sm mu">${tr.tier ? esc(tr.src) + ` · confidence ${tr.conf.toFixed(2)}` : tr.car ? `best guess #${esc(tr.car)}, confidence ${tr.conf.toFixed(2)}` : 'nothing in the timing fits'}</p>
${c ? `<p><b>${esc(c.team)}</b> · class ${esc(c.cls)} · ${esc(c.make)}</p>${c.pics[0] ? `<img src="${c.pics[0]}" alt="car ${esc(tr.car)}">` : ''}<p class="sm">${esc(c.desc)}</p>` : ''}
<p class="sm" style="margin-top:10px"><b>Not this car, or you know which it is?</b></p>
<input type="text" id="tc" inputmode="numeric" placeholder="car number" value="${esc(a ? a.car || '' : '')}">
<div class="act"><button class="pri" id="tcs">Save</button><button id="tcc">Close</button></div><p class="saved" id="tcm"></p>`;
  $('dlg').showModal(); $('tcc').onclick = () => $('dlg').close();
  $('tcs').onclick = () => { const n = $('tc').value.trim().replace(/^#/, ''); if (!/^\d{1,4}$/.test(n)) { $('tcm').textContent = 'Type the car number (digits).'; return; }
    mine[id] = { q: 'cars', answer: 'car', car: n, t: Date.now(), from: 'player' }; store(); nav(); $('tcm').textContent = `Saved: #${n}. It is in "My answers".`; };
}

// -------------------------------------------------------------------------------------------------------- queues
function queue() {
  const q = tab, L = list(q), all = list(q, false); idx[q] = Math.max(0, Math.min(idx[q], L.length - 1)); const it = L[idx[q]];
  const done = all.filter(i => mine[i.id]).length;
  if (!it) { $('main').innerHTML = `<div class="card" style="margin-top:14px"><h3>Nothing left in this list</h3><p>You answered ${done} of ${all.length}. <a href="#t=mine">Send your answers</a>, or <a href="#" id="showall">look back through all of them</a>.</p></div>`;
    $('showall').onclick = e => { e.preventDefault(); todo = false; idx[q] = 0; queue(); }; return; }
  const a = mine[it.id] || {}; cur = { it, sel: a.answer && a.answer !== 'car' ? a.answer : '', sel2: a.doing || '', fr: Math.floor(it.z.length / 2), play: q === 'flags' };
  const com = COMM[it.id], g = it.guess && BOOK[it.guess];
  $('main').innerHTML = `<p class="mu sm" style="margin-top:12px">${HELP[q]}</p>
<div class="q"><div>
 <div class="zooms${q === 'flags' ? ' one' : ''}" id="zooms"></div>
 ${q === 'flags' ? `<div class="frames" id="frames"></div>` : ''}
 <div class="ctx"><img id="ctx" src="${it.ctx}" alt="whole frame"><div class="bx" style="left:${it.box[0] * 100}%;top:${it.box[1] * 100}%;width:${(it.box[2] - it.box[0]) * 100}%;height:${(it.box[3] - it.box[1]) * 100}%"></div></div>
 <p class="sm mu" style="margin-top:6px">The whole frame, with the box. <a href="../viewer/#u=${it.utc}&cam=cockpit">See this moment in the race video</a> (3D viewer; press N there to leave a note on what happened).</p>
</div><div>
 <h2 style="margin-top:0">${esc(it.title)}</h2>
 <p class="sm mu">${esc(it.when)} · ${esc(it.sub)}</p><p class="sm">${esc(it.why)}</p>
 ${com ? `<p class="sm mu">Others answered: ${com.map(c => esc(c.a) + (c.n > 1 ? ` (${c.n})` : '')).join(', ')}</p>` : ''}
 ${q === 'cars' ? `${g ? `<div class="guess">${g.pics[0] ? `<img src="${g.pics[0]}" alt="">` : ''}<div><b>#${esc(it.guess)}</b> ${carLine(it.guess)}<p class="sm mu" style="margin:4px 0 8px">${esc(g.desc)}</p><button id="yes">Yes, it is #${esc(it.guess)}</button></div></div>` : ''}
 <label class="sm" for="car"><b>Its number</b>, or a word from its team, make or paint</label>
 <input type="text" id="car" autocomplete="off" placeholder="e.g. 153, miata, pink" value="${esc(a.car || '')}"><div class="sug" id="sug"></div>` : ''}
 <div class="opts" id="opts"></div>
 ${q === 'service' ? `<p class="sm" style="margin:0"><b>What is it doing?</b></p><div class="opts" id="opts2"></div>` : ''}
 <input type="text" id="note" maxlength="160" placeholder="Anything to add (optional)" value="${esc(a.note || '')}">
 <div class="act"><button class="pri" id="save">Save and next</button><button id="skip">Skip</button><button id="backb">Back</button></div>
 <p class="saved" id="msg">${a.answer ? 'Your saved answer: ' + esc(a.answer === 'car' ? '#' + a.car : a.answer) : ''}</p>
 <p class="prog">${idx[q] + 1} of ${L.length} ${todo ? 'left' : 'in this list'} · you have answered ${done} of ${all.length} · <a href="#" id="tog">${todo ? 'show answered too' : 'unanswered only'}</a></p>
 <p class="sm mu">Keys: <kbd>Enter</kbd>save <kbd>S</kbd>skip <kbd>B</kbd>back${q !== 'cars' ? ' <kbd>1</kbd>–<kbd>9</kbd>pick' : ''}</p>
</div></div>`;
  zooms(); opts();
  if (q === 'cars') { $('car').oninput = suggest; if ($('yes')) $('yes').onclick = () => { $('car').value = it.guess; save(); }; if (a.car) suggest(); }
  $('save').onclick = save; $('skip').onclick = () => step(1); $('backb').onclick = () => step(-1);
  $('tog').onclick = e => { e.preventDefault(); todo = !todo; idx[q] = 0; queue(); };
  const nx = L[idx[q] + 1]; if (nx) for (const u of [nx.ctx, ...nx.z.map(z => z.img)]) new Image().src = u;
  clearInterval(cur.tm); if (q === 'flags') cur.tm = setInterval(() => { if (tab !== 'flags' || cur.it !== it) return clearInterval(cur.tm); if (cur.play) { cur.fr = (cur.fr + 1) % it.z.length; zooms(); } }, 260);
}
function zooms() {
  const it = cur.it; if (tab === 'flags') {
    const z = it.z[cur.fr] || it.z[0]; if (!$('zooms').firstChild) $('zooms').innerHTML = '<img alt="station close-up">';
    $('zooms').firstChild.src = z.img;
    $('frames').innerHTML = `<button id="fp">${cur.play ? 'Hold' : 'Play'}</button>` + it.z.map((z, i) => `<button data-i="${i}" class="${i === cur.fr ? 'sel' : ''}">${z.dt > 0 ? '+' : ''}${z.dt.toFixed(1)} s</button>`).join('');
    $('fp').onclick = () => { cur.play = !cur.play; zooms(); };
    for (const b of $('frames').querySelectorAll('[data-i]')) b.onclick = () => { cur.play = false; cur.fr = +b.dataset.i; zooms(); };
  } else {
    $('zooms').className = 'zooms' + (it.z.length === 1 ? ' one' : '');
    $('zooms').innerHTML = it.z.map(z => `<img src="${z.img}" alt="close-up">`).join('');
    for (const im of $('zooms').children) im.onclick = () => { const big = im.classList.contains('big'); for (const o of $('zooms').children) o.classList.remove('big'); if (!big) im.classList.add('big'); };
  }
}
function opts() {
  const O = Q.options[tab];
  $('opts').innerHTML = O.map((o, i) => `<button data-o="${esc(o)}" class="${cur.sel === o ? 'sel' : ''}">${tab !== 'cars' && i < 9 ? `<kbd>${i + 1}</kbd>` : ''}${esc(o)}</button>`).join('');
  for (const b of $('opts').children) b.onclick = () => { cur.sel = cur.sel === b.dataset.o ? '' : b.dataset.o; if (tab === 'cars' && cur.sel) $('car').value = ''; opts(); };
  if (tab === 'service') { $('opts2').innerHTML = Q.options.service2.map(o => `<button data-o="${esc(o)}" class="${cur.sel2 === o ? 'sel' : ''}">${esc(o)}</button>`).join('');
    for (const b of $('opts2').children) b.onclick = () => { cur.sel2 = cur.sel2 === b.dataset.o ? '' : b.dataset.o; opts(); }; }
}
function suggest() {
  const s = $('car').value.trim().toLowerCase().replace(/^#/, ''); cur.sel = ''; opts();
  if (!s) { $('sug').innerHTML = ''; return; }
  const words = s.split(/\s+/), hit = [];
  for (const [n, c] of Object.entries(BOOK)) {
    const hay = `${c.team} ${c.make} ${c.desc} class ${c.cls}`.toLowerCase();
    const sc = n === s ? 100 : /^\d+$/.test(s) ? (n.startsWith(s) ? 50 - n.length : 0) : words.every(w => hay.includes(w)) ? 10 : 0;
    if (sc) hit.push([sc, n, c]);
  }
  hit.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  $('sug').innerHTML = hit.slice(0, 12).map(([, n, c]) => `<div class="row" data-n="${n}">${c.pics[0] ? `<img src="${c.pics[0]}" loading="lazy" alt="">` : '<span class="noimg"></span>'}<span><b>#${n}</b> ${esc(c.team)}<br><span class="tier">${esc(c.make)} · ${esc(c.desc).slice(0, 90)}</span></span></div>`).join('') || (/^\d+$/.test(s) ? '' : '<div class="row"><span class="tier">No car in the book matches. You can still save what you typed as a note.</span></div>');
  for (const d of $('sug').querySelectorAll('[data-n]')) d.onclick = () => { $('car').value = d.dataset.n; $('sug').innerHTML = ''; save(); };
}
function save() {
  const it = cur.it, q = tab; if (!it) return; const note = $('note').value.trim().slice(0, 160); let o;
  if (q === 'cars') {
    const c = $('car').value.trim().replace(/^#/, '');
    if (/^\d{1,4}$/.test(c)) o = { answer: 'car', car: c }; else if (cur.sel) o = { answer: cur.sel }; else if (c || note) o = { answer: 'note', note: [c, note].filter(Boolean).join(' · ').slice(0, 160) };
    else { $('msg').textContent = 'Type the number, pick the car, or choose "cannot tell".'; return; }
  } else { if (!cur.sel && !note) { $('msg').textContent = 'Pick what you see, or Skip.'; return; } o = { answer: cur.sel || 'note', doing: cur.sel2 || undefined }; }
  mine[it.id] = { q, ...o, note: o.note || note || undefined, utc: it.utc, t: Date.now() }; store(); nav();
  if (!todo) idx[q]++; queue();
}
function step(d) { idx[tab] += d; queue(); }
function keys(e) {
  if (!Q || !Q.queues[tab] || $('dlg').open) return; const typing = ['INPUT', 'TEXTAREA'].includes(e.target.tagName);
  if (e.key === 'Enter') { e.preventDefault(); save(); return; } if (e.key === 'Escape') { e.target.blur(); return; } if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase(); if (k === 's') step(1); else if (k === 'b') step(-1);
  else if (/^[0-9]$/.test(k) && tab === 'cars') { $('car').focus(); }
  else if (/^[1-9]$/.test(k)) { const o = Q.options[tab][+k - 1]; if (o) { cur.sel = o; opts(); } }
}

// ------------------------------------------------------------------------------------------- car book, database
function book() {
  $('main').innerHTML = `<p style="margin-top:12px">Every car in the timing (${Object.keys(BOOK).length}), with the pictures and description the system compares against. Pictures are sightings from our video that a person confirmed. A description or picture that is wrong makes the machine wrong: tell us in a note.</p>
<input type="text" id="bf" placeholder="Search: number, team, make, colour"><div class="book" id="bk"></div>`;
  const drawB = () => { const s = $('bf').value.trim().toLowerCase(), w = s.split(/\s+/).filter(Boolean);
    $('bk').innerHTML = Object.entries(BOOK).filter(([n, c]) => !s || n === s || w.every(x => `${n} ${c.team} ${c.make} ${c.desc}`.toLowerCase().includes(x))).map(([n, c]) =>
      `<div class="card">${c.pics[0] ? `<img src="${c.pics[0]}" loading="lazy" alt="car ${n}">` : '<div class="nopic">no confirmed picture yet</div>'}<span class="nb">#${n}</span> <span class="mu sm">class ${esc(c.cls)}</span><p><b>${esc(c.team)}</b></p><p class="mu">${esc(c.make)}</p><p>${esc(c.desc) || '<span class="mu">no description yet</span>'}</p><p class="mu">${c.n ? `${nf(c.n)} sightings named, ${c.s >= 90 ? Math.round(c.s / 60) + ' min' : c.s + ' s'} on our video` : 'not named in our video yet'}${c.eye ? ` · ${c.eye} by eye` : ''}</p></div>`).join('') || '<p class="mu">No car matches.</p>'; };
  $('bf').oninput = drawB; drawB();
}
function data() {
  const d = SUM.db || {}, F = [
    ['cars.csv', 'One row per car in the timing', 'car, team, cls (class), make, desc (what it looks like), n (sightings named), s (seconds on our video), eye (sightings named by a person), pictures'],
    ['car_sightings.csv', 'Every sighting on our video that has a number (likely or sure)', 'day_time, utc, lap (ours), track, car, confidence (0.5 to 1), how (what named it), on_screen_s, nearest_m, what (seen ahead, we went by it, it went by us, we followed it)'],
    ['sightings_by_eye.csv', 'Sightings a person looked at one by one', 'when, utc, car, answer (confirmed = the machine was right, corrected = it was a different car), machine_said, box (pixels in the 1920 × 1080 frame)'],
    ['flag_readings.csv', 'Every pass of every flag station', 'day_time, utc, lap, station, station_name, type (post or lit board), state (what was showing, and whether anyone looked), read_by, board (what a lit board showed, where read), timing_flag (the flag in the timing then), nearest_m'],
    ['stations.csv', 'The flag posts and lit boards', 'station, name, type'],
    ['community_answers.csv', 'Answers sent in from this page', 'id (the item), queue, answer, car, doing, n (how many people gave this answer). Names and notes are not published.']];
  $('main').innerHTML = `<p style="margin-top:12px">The tables behind this page, as CSV. Times are Pacific; utc is seconds since 1970. Read every number of a car as "the transponder most likely there", and every moment as a notable moment (unconfirmed).</p>
<div class="tw"><table><tr><th>File</th><th>Rows</th><th>What</th><th>Columns</th></tr>${F.filter(f => d[f[0]] !== undefined).map(f => `<tr><td><a href="db/${f[0]}" download>${f[0]}</a></td><td>${nf(d[f[0]])}</td><td>${f[1]}</td><td class="sm mu">${f[2]}</td></tr>`).join('')}</table></div>
<p class="sm mu" style="margin-top:14px">Also: <a href="data/items.json">items.json</a> (the three lists on this page), <a href="data/carbook.json">carbook.json</a>, <a href="data/clips.json">clips.json</a> (the boxes in the player). More tables, such as every pass and every caution, are under <a href="../data/README.md">Tables</a>.</p>`;
}

// ---------------------------------------------------------------------------------------------------- my answers
const lineOf = (id, a) => [id, a.answer === 'car' ? 'car' : a.answer, a.car || '', a.doing || '', (a.note || '').replace(/[\t\n\r]/g, ' ')].join('\t');
function mineTab() {
  const ids = Object.keys(mine).sort((a, b) => mine[b].t - mine[a].t), name = localStorage.getItem(NAMEKEY) || '', unsent = ids.filter(i => !mine[i].sent);
  $('main').innerHTML = `<div class="card" style="margin-top:14px"><h3>Send your answers</h3>
<p class="sm">You have ${ids.length} answer${ids.length === 1 ? '' : 's'} in this browser${ids.length ? `, ${unsent.length} not sent yet` : ''}. Nothing leaves your device until you press one of these.</p>
<label class="sm" for="nm">Your name or team (optional, so the team knows who to thank or ask; it is not put in the public tables)</label><input type="text" id="nm" maxlength="40" value="${esc(name)}" style="max-width:340px;display:block;margin:4px 0 10px">
<div class="act"><button class="pri" id="dl" ${ids.length ? '' : 'disabled'}>Download as a file</button><button id="gh" ${unsent.length ? '' : 'disabled'}>Post on GitHub (${Math.min(unsent.length, 40)})</button></div>
<p class="sm mu" style="margin-top:10px"><b>File:</b> send it to whoever on the team shared this page with you. <b>GitHub:</b> opens a new issue on the project page with your answers filled in; you need a GitHub account, and the issue is public under that account. Up to 40 answers go in one issue; press again for the next 40.</p><p class="saved" id="mm"></p></div>
<h2>What you answered</h2>${ids.length ? `<div class="tw"><table><tr><th>Item</th><th>Answer</th><th>Note</th><th></th></tr>${ids.map(i => { const a = mine[i], it = Q.items.find(x => x.id === i);
    return `<tr><td>${it ? `<a href="#t=${it.q}&i=${encodeURIComponent(i)}">${esc(it.title)}</a><br><span class="sm mu">${esc(it.when)}</span>` : `<span class="sm mu">from the player · ${esc(i)}</span>`}</td><td>${a.answer === 'car' ? '#' + esc(a.car) : esc(a.answer)}${a.doing ? '<br><span class="sm mu">' + esc(a.doing) + '</span>' : ''}${a.sent ? '<br><span class="sm mu">sent</span>' : ''}</td><td class="sm">${esc(a.note || '')}</td><td><button data-d="${esc(i)}" style="min-height:32px;padding:3px 9px">Remove</button></td></tr>`; }).join('')}</table></div>` : '<p class="mu">Nothing yet. Start with <a href="#t=cars">Cars</a> or <a href="#t=flags">Flags and boards</a>.</p>'}`;
  $('nm').onchange = e => { try { localStorage.setItem(NAMEKEY, e.target.value.trim()); } catch (x) { /* no storage */ } };
  for (const b of document.querySelectorAll('[data-d]')) b.onclick = () => { delete mine[b.dataset.d]; store(); nav(); mineTab(); };
  $('dl').onclick = () => { const nm = $('nm').value.trim();
    const o = { v: 1, race: 'Sonoma_AFA_2026', by: nm, made: new Date().toISOString(), answers: ids.map(i => ({ id: i, ...mine[i] })) };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(o, null, 1)], { type: 'application/json' }));
    a.download = `afa2026_answers_${(nm || 'anon').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 24)}_${ids.length}.json`; a.click(); $('mm').textContent = 'Saved to your downloads. Send that file to the team.'; };
  $('gh').onclick = () => { const nm = $('nm').value.trim(), batch = unsent.slice(0, 40);
    const body = `Answers from the Help identify page${nm ? ' (' + nm + ')' : ''}: ${batch.length}.\n\n\`\`\`afa26-answers v1\n${batch.map(i => lineOf(i, mine[i])).join('\n')}\n\`\`\`\n`;
    open(`https://github.com/${REPO}/issues/new?title=${encodeURIComponent('Answers: ' + batch.length + (nm ? ' from ' + nm : ''))}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
    for (const i of batch) mine[i].sent = 1; store(); mineTab(); $('mm').textContent = 'A GitHub tab opened with your answers: press "Submit new issue" there. If it did not open, download the file instead.'; };
}
init();
