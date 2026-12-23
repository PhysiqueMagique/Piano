/* Reads a MIDI or MusicXML file chosen on the tablet and turns it into a song for the falling-notes page.
   readScore(file) -> raw score; makeSong(raw, {id, title, hands}) -> song in the same format as songs/*.json.
   Times are in quarter notes. Nothing is sent anywhere: the file is read in the page. */
{
const SHARP = ['do','do♯','ré','ré♯','mi','fa','fa♯','sol','sol♯','la','la♯','si'], FLAT = ['do','ré♭','ré','mi♭','mi','fa','sol♭','sol','la♭','la','si♭','si'];
const FR = {C:'do', D:'ré', E:'mi', F:'fa', G:'sol', A:'la', B:'si'}, PC = {C:0, D:2, E:4, F:5, G:7, A:9, B:11}, ACC = {'-2':'♭♭', '-1':'♭', 0:'', 1:'♯', 2:'𝄪'};
const fail = m => { throw Object.assign(new Error(m), {forUser: true}) };
const beatOf = (num, den) => den >= 8 && num > 3 && num % 3 === 0 ? 12 / den : 4 / den;   // 6/8 is felt in dotted quarters

/* ---------- what kind of file is it ---------- */
async function readScore(file) {
  const buf = await file.arrayBuffer(), b = new Uint8Array(buf), at = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (!b.length) fail('Ce fichier est vide.');
  if (at(0, 'MThd')) return midi(b);
  if (at(0, 'RIFF') && at(8, 'RMID')) { for (let i = 12; i < b.length - 4; i++) if (at(i, 'MThd')) return midi(b.subarray(i)); }
  if (at(0, '%PDF')) fail('C’est un PDF : l’application y voit une image, pas des notes. Passez-le d’abord dans une application de numérisation de partitions, puis ouvrez ici le fichier MIDI ou MusicXML qu’elle produit.');
  if (at(0, 'ID3') || (b[0] === 255 && (b[1] & 224) === 224 && b[1] !== 254) || at(0, 'RIFF') || at(0, 'OggS') || at(0, 'fLaC') || at(4, 'ftyp')) fail('C’est un enregistrement audio ou vidéo : il contient du son, pas la liste des notes. Il faut un fichier MIDI ou MusicXML.');
  if ((b[0] === 0x89 && at(1, 'PNG')) || (b[0] === 255 && b[1] === 216)) fail('C’est une image. Passez-la d’abord dans une application de numérisation de partitions, puis ouvrez ici le fichier MIDI ou MusicXML.');
  if (at(0, 'PK')) return xml(await unzip(b));
  return xml(text(b));
}
const text = b => new TextDecoder(b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(b);

/* ---------- .mxl is a zip holding one MusicXML file ---------- */
async function unzip(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength); let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) fail('Ce fichier compressé est abîmé.');
  const files = {}; let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n--;) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const nl = v.getUint16(p + 28, true), name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
    files[name] = {how: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true)};
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  const open = async name => {
    const f = files[name], s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), d = b.subarray(s, s + f.size);
    return text(f.how === 0 ? d : new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()));
  };
  const names = Object.keys(files); let main = null;
  if (names.some(n => /\.mscx$/i.test(n))) fail('C’est un fichier MuseScore. Dans MuseScore, choisissez Fichier, Exporter, puis MusicXML ou MIDI.');
  if (files['META-INF/container.xml']) main = new DOMParser().parseFromString(await open('META-INF/container.xml'), 'text/xml').querySelector('rootfile')?.getAttribute('full-path');
  if (!files[main]) main = names.find(n => /\.(musicxml|xml)$/i.test(n) && !/^META-INF/.test(n));
  if (!main) fail('Aucune partition MusicXML dans ce fichier.');
  return open(main);
}

/* ---------- MIDI ---------- */
function midi(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), div = v.getUint16(12);
  if (div & 0x8000) fail('Ce fichier MIDI compte en images par seconde, sans mesures. L’application ne peut pas le lire.');
  const notes = [], tempo = [], sig = [], names = {}, pedal = {}; let p = 8 + v.getUint32(4), title = '', fifths = null, tr = -1, last = 0;
  while (p + 8 <= b.length) {
    const id = String.fromCharCode(...b.subarray(p, p + 4)), stop = Math.min(b.length, p + 8 + v.getUint32(p + 4)); p += 8;
    if (id !== 'MTrk') { p = stop; continue }
    tr++; let t = 0, run = 0; const on = {};
    const len = () => { let x = 0, c; do { c = b[p++]; x = x * 128 + (c & 127) } while (c & 128 && p < stop); return x };
    while (p < stop) {
      t += len(); let st = b[p]; if (st & 128) p++; else st = run;
      const q = t / div;
      if (st === 0xff) {
        const type = b[p++], n = len(), d = b.subarray(p, p + n); p += n;
        if (type === 0x51) tempo.push([q, 6e7 / (d[0] << 16 | d[1] << 8 | d[2])]);
        else if (type === 0x58) sig.push([q, d[0], 2 ** d[1]]);
        else if (type === 0x59 && fifths === null) fifths = d[0] << 24 >> 24;
        else if (type === 0x03 && n) { const s = new TextDecoder().decode(d).replace(/\0/g, '').trim(); names[tr] ??= s; if (tr === 0) title = s }
        else if (type === 0x2f) break;
        continue;
      }
      if (st === 0xf0 || st === 0xf7) { p += len(); continue }
      if (!(st & 128)) fail('Ce fichier MIDI est abîmé.');
      run = st; const kind = st >> 4, ch = st & 15, x = b[p++], y = kind === 12 || kind === 13 ? 0 : b[p++], g = tr + '.' + ch;
      if (ch === 9) continue;                                    // drums
      if (kind === 11 && x === 64) (pedal[g] ??= []).push([q, y >= 64]);
      if (kind === 9 && y > 0) (on[ch + '.' + x] ??= []).push(q);
      else if (kind === 8 || kind === 9) { const s = on[ch + '.' + x]?.shift(); if (s != null) { notes.push({t: s, d: Math.max(q - s, 0), m: x, g}); last = Math.max(last, q) } }
    }
    p = stop;
  }
  if (!notes.length) fail('Aucune note de piano dans ce fichier MIDI.');
  sig.sort((a, c) => a[0] - c[0]); if (!sig.length || sig[0][0] > 1e-6) sig.unshift([0, 4, 4]);
  const bars = []; let t = 0, l = 1;
  for (let i = 0; i < sig.length; i++) {
    const [s, num, den] = sig[i], z = Math.min(sig[i + 1]?.[0] ?? Infinity, last), w = num * 4 / den; if (!(w > 0) || s > last) continue;
    for (t = s; t < z - 1e-6 && bars.length < 5000; t += w) bars.push({l: l++, t, s: beatOf(num, den), w});
  }
  const lastBar = bars[bars.length - 1], groups = [...new Set(notes.map(n => n.g))].map(id => ({id, name: names[id.split('.')[0]] || ''}));
  // the pedal holds a note until it is lifted
  for (const n of notes) { n.r = n.d; const pd = pedal[n.g]; if (pd) { const e = n.t + n.d; let down = false, up = null; for (const [q, on] of pd) { if (q <= e + 1e-6) down = on; else if (!on) { up = q; break } } if (down) n.r = (up ?? last) - n.t } }
  return {title, composer: '', groups, notes, bars, end: Math.max(last, lastBar.t + lastBar.w), tempo: tempo.sort((a, c) => a[0] - c[0]), flats: fifths < 0, marks: []};
}

/* ---------- MusicXML ---------- */
function xml(src) {
  if (!/<score-(partwise|timewise)/.test(src.slice(0, 20000))) fail(/<museScore/i.test(src.slice(0, 2000)) ? 'C’est un fichier MuseScore. Dans MuseScore, choisissez Fichier, Exporter, puis MusicXML ou MIDI.' : 'Ce fichier n’est ni un MIDI ni un MusicXML.');
  const doc = new DOMParser().parseFromString(src, 'text/xml'), root = doc.documentElement;
  if (doc.querySelector('parsererror')) fail('Ce fichier MusicXML est abîmé.');
  if (root.tagName === 'score-timewise') fail('Ce MusicXML est rangé par mesures (« timewise »). Exportez-le de nouveau en MusicXML ordinaire.');
  const kid = (e, n) => { for (const c of e?.children || []) if (c.tagName === n) return c; return null }, val = (e, n) => kid(e, n)?.textContent.trim(), num = (e, n) => { const x = parseFloat(val(e, n)); return isNaN(x) ? null : x };
  const parts = [...root.children].filter(e => e.tagName === 'part'), first = parts[0] && [...parts[0].children].filter(e => e.tagName === 'measure');
  if (!first?.length) fail('Aucune mesure dans ce fichier.');
  // each passage once: skip a first ending when a second one follows
  const skip = new Set(); { let from = null; first.forEach((m, i) => { for (const b of m.children) { const e = b.tagName === 'barline' && kid(b, 'ending'); if (!e) continue; const list = (e.getAttribute('number') || '').split(/[ ,]+/); if (e.getAttribute('type') === 'start') from = {i, one: list.includes('1') && !list.includes('2')}; else if (from) { if (from.one) { const next = first[i + 1] && [...first[i + 1].children].some(x => x.tagName === 'barline' && kid(x, 'ending')?.getAttribute('type') === 'start'); if (next) for (let k = from.i; k <= i; k++) skip.add(k) } from = null } } }) }
  const lens = [], raw = [], groups = {}, tempo = [], marks = [], sigs = []; let fifths = null;
  parts.forEach((part, pi) => {
    let div = 1, beats = 4, type = 4, trans = 0; const pid = part.getAttribute('id'), pname = [...root.querySelectorAll('part-list > score-part')].find(e => e.getAttribute('id') === pid), name = val(pname, 'part-name') || '';
    [...part.children].filter(e => e.tagName === 'measure').forEach((m, i) => {
      let cur = 0, max = 0, prev = 0; const grace = [];
      for (const e of m.children) {
        const dur = (num(e, 'duration') || 0) / div;
        if (e.tagName === 'attributes') {
          div = num(e, 'divisions') || div; const k = num(kid(e, 'key'), 'fifths'); if (k != null && fifths == null) fifths = k;
          const tm = kid(e, 'time'); if (tm && kid(tm, 'beats')) { beats = val(tm, 'beats').split('+').reduce((a, x) => a + (+x || 0), 0) || 4; type = num(tm, 'beat-type') || 4 }
          const tr = kid(e, 'transpose'); if (tr) trans = (num(tr, 'chromatic') || 0) + 12 * (num(tr, 'octave-change') || 0);
        } else if (e.tagName === 'backup') cur = Math.max(0, cur - dur);
        else if (e.tagName === 'forward') { cur += dur; max = Math.max(max, cur) }
        else if (e.tagName === 'direction' || e.tagName === 'sound') {
          const s = e.tagName === 'sound' ? e : e.querySelector('sound'), mt = e.querySelector('metronome'); let bpm = parseFloat(s?.getAttribute('tempo'));
          if (!(bpm > 0) && mt && kid(mt, 'per-minute')) { const u = {whole: 4, half: 2, quarter: 1, eighth: .5, '16th': .25}[val(mt, 'beat-unit')] || 1; bpm = parseFloat(val(mt, 'per-minute').replace(/[^\d.]/g, ' ').trim()) * u * (kid(mt, 'beat-unit-dot') ? 1.5 : 1) }
          if (bpm > 0) tempo.push([i, cur, bpm]);
          const r = pi === 0 && e.querySelector('rehearsal'); if (r && r.textContent.trim()) marks.push([i, r.textContent.trim().slice(0, 24)]);
          const pd = e.querySelector('pedal')?.getAttribute('type'); if (pd) raw.push({i, c: cur, pedal: pd, pi});
        } else if (e.tagName === 'note') {
          const chord = kid(e, 'chord'), isGrace = kid(e, 'grace'), pt = kid(e, 'pitch'), start = chord ? prev : cur;
          if (!chord && !isGrace) { prev = cur; cur += dur; max = Math.max(max, cur) }
          if (!pt || kid(e, 'cue')) continue;
          const step = val(pt, 'step'), alt = num(pt, 'alter') || 0, staff = val(e, 'staff') || '1', g = pi + '.' + staff, ties = [...e.children].filter(x => x.tagName === 'tie').map(x => x.getAttribute('type'));
          groups[g] ??= {id: g, name, staff: +staff, pi};
          const n = {i, c: start, d: dur, m: 12 * (num(pt, 'octave') + 1) + PC[step] + alt + trans, g, pi, s: trans ? null : FR[step] + (ACC[alt] ?? ''), stop: ties.includes('stop'), start: ties.includes('start'), stac: !!e.querySelector('staccato, staccatissimo')};
          if (isGrace) { grace.push(n); continue }
          if (!chord && grace.length) { const k = [...new Set(grace.map(x => x))]; k.forEach((x, j) => { x.c = start - (k.length - j) * .1; x.d = .1; raw.push(x) }); grace.length = 0 }
          raw.push(n);
        }
      }
      lens[i] = Math.max(lens[i] || 0, max); sigs[i] ??= [beats, type];
    });
  });
  // bar lengths and numbers
  const T = []; let t = 0; const bars = [], nums = first.map(m => m.getAttribute('number')), pick = first[0].getAttribute('implicit') === 'yes' || nums[0] === '0';
  first.forEach((m, i) => {
    const [a, b] = sigs[i], full = a * 4 / b, len = lens[i] || full, p = bars[bars.length - 1]; T[i] = t; if (skip.has(i)) return;
    if (p && p.i > 0 && p.w < full - .01 && Math.abs(p.w + len - full) < .01) p.w += len;                     // a bar split in two by a repeat sign
    else bars.push({i, t, s: beatOf(a, b), w: len});
    t += len });
  const own = bars.map(b => /^\d+$/.test(nums[b.i] || '') ? +nums[b.i] : null), good = own.every((x, k) => x != null && (k === 0 ? x === 0 || x === 1 : x > own[k - 1]));
  bars.forEach((b, k) => { b.l = good ? own[k] : k + (pick ? 0 : 1) });
  const notes = [], open = {}, ped = {};
  for (const n of raw) {
    if (skip.has(n.i)) continue; const at = Math.max(0, T[n.i] + n.c);
    if (n.pedal) { (ped[n.pi] ??= []).push([at, n.pedal]); continue }
    n.t = at;
  }
  for (const n of raw.filter(n => !n.pedal && n.t != null).sort((a, b) => a.t - b.t)) {
    const key = n.pi + '.' + n.m;
    if (n.stop && open[key] && Math.abs(open[key].t + open[key].d - n.t) < .02) { open[key].d = n.t + n.d - open[key].t; open[key].stac = false; if (!n.start) delete open[key]; continue }
    const x = {t: n.t, d: n.d, m: n.m, g: n.g, s: n.s, pi: n.pi, stac: n.stac}; notes.push(x); if (n.start) open[key] = x;
  }
  if (!notes.length) fail('Aucune note dans ce fichier.');
  for (const n of notes) { n.r = n.stac ? n.d * .5 : n.d; const pd = ped[n.pi]?.sort((a, b) => a[0] - b[0]); if (pd) { let down = false, up = null; for (const [q, k] of pd) { if (q <= n.t + 1e-6) down = k !== 'stop'; else { up = q; break } } if (down) n.r = Math.max(n.r, (up ?? t) - n.t) } }
  const title = val(kid(root, 'work'), 'work-title') || val(root, 'movement-title') || [...root.querySelectorAll('credit')].find(c => /title/.test(val(c, 'credit-type') || ''))?.querySelector('credit-words')?.textContent.trim() || '';
  const composer = [...root.querySelectorAll('identification > creator')].find(c => c.getAttribute('type') === 'composer')?.textContent.trim().split('\n')[0].slice(0, 60) || '';
  return {title, composer, groups: Object.values(groups), notes, bars, end: t, tempo: tempo.filter(x => !skip.has(x[0])).map(([i, c, b]) => [T[i] + c, b]).sort((a, b) => a[0] - b[0]), flats: fifths < 0, marks: marks.filter(m => !skip.has(m[0])).map(([i, s]) => [bars.findLast(b => b.i <= i).l, s])};
}

/* ---------- which hand plays what: 0 left, 1 right ---------- */
const mean = a => a.reduce((x, n) => x + n.m, 0) / a.length;
function hasHands(raw) { return raw.groups.length > 1 }
function byParts(raw) {
  const g = raw.groups.map(x => ({...x, avg: mean(raw.notes.filter(n => n.g === x.id))})), hand = {};
  const named = x => /\b(left|gauche|l\.?h|m\.?g|bass|basse|lower)\b/i.test(x.name) ? 0 : /\b(right|droite|r\.?h|m\.?d|treble|upper|melody|mélodie)\b/i.test(x.name) ? 1 : null;
  if (g.length === 2 && g[0].staff && g[0].pi === g[1].pi) g.forEach(x => hand[x.id] = x.staff > 1 ? 0 : 1);
  else {
    g.forEach(x => hand[x.id] = named(x) ?? (x.staff > 1 ? 0 : x.avg >= 60 ? 1 : 0));
    if (new Set(Object.values(hand)).size < 2) { const o = [...g].sort((a, b) => a.avg - b.avg), cut = Math.max(1, Math.floor(o.length / 2)); o.forEach((x, i) => hand[x.id] = i < cut ? 0 : 1) }
  }
  return n => hand[n.g];
}
function byPitch(notes) {                                         // cut at the widest gap near the middle of what is sounding around each note
  const s = [...notes].sort((a, b) => a.t - b.t), out = new Map(); let i = 0, a = 0, L = 48, R = 67;
  while (i < s.length) {
    let j = i; while (j < s.length && s[j].t - s[i].t < 1e-6) j++;
    const t = s[i].t; while (s[a].t < t - 1.5) a++;
    const w = []; for (let k = a; k < s.length && s[k].t <= t + 1.5; k++) w.push(s[k].m); w.sort((x, y) => x - y);
    let cut;
    if (w[w.length - 1] - w[0] <= 12) { const c = (w[0] + w[w.length - 1]) / 2; cut = Math.abs(c - R) <= Math.abs(c - L) ? -1 : 999 }
    else { let best = -1e9; for (let k = 1; k < w.length; k++) { const mid = (w[k] + w[k - 1]) / 2, q = w[k] - w[k - 1] - .35 * Math.abs(mid - 59); if (q > best) { best = q; cut = mid } } }
    for (let k = i; k < j; k++) { const h = s[k].m >= cut ? 1 : 0; out.set(s[k], h); if (h) R += (s[k].m - R) * .1; else L += (s[k].m - L) * .1 }
    i = j;
  }
  return n => out.get(n);
}

/* ---------- song in the page's own format ---------- */
function makeSong(raw, {id, title, hands}) {
  const U = 480, I = x => Math.round(x * U), names = raw.flats ? FLAT : SHARP, src = raw.notes.filter(n => n.m >= 21 && n.m <= 108).map(n => ({...n})).sort((a, b) => a.t - b.t || a.m - b.m);
  if (!src.length) fail('Aucune note ne tombe sur un clavier de piano.');
  let c = -1; for (const n of src) { if (c < 0 || n.t - c > .045) c = n.t; else n.t = c }     // a chord played a hair apart is still one chord
  const hand = hands === 'parts' && hasHands(raw) ? byParts(raw) : byPitch(src), last = {}, keep = [];
  for (const n of src) {
    n.v = hand(n); n.d = Math.max(n.d, .12); n.r = Math.max(n.r ?? n.d, .1);
    const p = last[n.m];
    if (p && n.t - p.t < 1e-6) { p.d = Math.max(p.d, n.d); p.r = Math.max(p.r, n.r); continue }
    if (p && p.t + p.d > n.t) { p.d = n.t - p.t } if (p && p.t + p.r > n.t) p.r = Math.max(.08, n.t - p.t);
    last[n.m] = n; keep.push(n);
  }
  const used = [0, 1].filter(v => keep.some(n => n.v === v)), base = [{n: 'Main gauche', c: 0, g: .6}, {n: 'Main droite', c: 2, g: 1}];
  const nb = raw.bars.filter(b => b.l > 0), lastL = nb[nb.length - 1].l;
  // checkpoints: the score's own rehearsal marks, or a stretch of bars at a time
  let list = raw.marks.filter(([l], i, a) => l > 0 && (i === 0 || l > a[i - 1][0])), group = 'Repères';
  if (list.length >= 2 && list.length <= 30) { if (list[0][0] !== nb[0].l) list.unshift(['', nb[0].l].reverse()); list = list.map(([l, s]) => [s || 'Début', l]) }
  else { const size = [4, 8, 12, 16, 24, 32, 48].find(s => nb.length / s <= (s === 4 ? 10 : 20)) || 64; group = 'Passages'; list = []; for (let i = 0; i < nb.length; i += size) list.push(['Partie ' + (list.length + 1), nb[i].l]); if (list.length > 1 && nb.length % size && nb.length % size < size / 3) list.pop() }
  // the quicker the notes, the more room each beat gets
  const gaps = []; for (const v of used) { let p = null; for (const n of keep) if (n.v === v) { if (p != null && n.t - p > .06) gaps.push(n.t - p); p = n.t } } gaps.sort((a, b) => a - b);
  const quick = gaps[Math.floor(gaps.length * .25)] || 1, tempo = raw.tempo.filter(([, b]) => b >= 10 && b <= 600); if (!tempo.length || tempo[0][0] > 1e-6) tempo.unshift([0, tempo[0]?.[1] || 100]);
  const parts = []; for (let i = 0; i < list.length; i += 13) parts.push([list.length > 14 ? `${group}, mesures ${list[i][1]} à ${(list[i + 13]?.[1] ?? lastL + 1) - 1}` : group, list.slice(i, i + 13)]);
  return {id, title, composer: raw.composer, own: true, tempo: tempo.map(([t, b]) => [I(t), Math.round(b * 100) / 100]), beats: 4, flats: raw.flats, zoom: Math.round(Math.max(.6, Math.min(2, .33 / quick)) * 100) / 100, speed: 60,
    voices: used.map(v => base[v]), parts, unit: U, end: I(raw.end), bars: raw.bars.map(b => [b.l, I(b.t), 0, b.s]),
    notes: keep.map(n => { const o = [I(n.t), Math.max(I(n.d), 1), n.m, used.indexOf(n.v), n.s || names[n.m % 12]]; if (Math.abs(n.r - n.d) > .01) o.push(I(n.r)); return o })};
}
window.readScore = readScore; window.makeSong = makeSong; window.hasHands = hasHands;
}
