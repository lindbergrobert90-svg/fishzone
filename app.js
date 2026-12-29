// FishZone – phase 1 + 2: live weather (Open-Meteo), bite index, forecast, map.
'use strict';
(() => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const TZ = 5.5, R = Math.PI / 180, TZNAME = 'Asia/Colombo';
const CACHE_KEY = 'fz_wx_v2', MAX_AGE = 30 * 60e3;
const store = { get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch(e){ return null; } }, set(k,v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} } };

let st = Object.assign({ spot: 'negombo', mode: 'all' }, store.get('fz_state') || {});
const save = () => store.set('fz_state', { spot: st.spot, mode: st.mode });

// ---------- time helpers (always Sri Lanka time) ----------
function nowL(){ const d = new Date(Date.now() + TZ * 36e5); return { h: d.getUTCHours() + d.getUTCMinutes() / 60, N: (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5, m: d.getUTCMonth() + 1, d, day: d.toISOString().slice(0, 10), hourKey: d.toISOString().slice(0, 13) + ':00' }; }
const fmt = h => { h = ((h % 24) + 24) % 24; let H = Math.floor(h), M = Math.round((h - H) * 60); if (M == 60) { H = (H + 1) % 24; M = 0; } return String(H).padStart(2, '0') + ':' + String(M).padStart(2, '0'); };

// ---------- sun, moon, tide ----------
function sun(s, N){ const B = 2 * Math.PI * (N - 81) / 364, eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B); const dec = 23.44 * Math.sin(2 * Math.PI * (284 + N) / 365) * R, lat = s.lat * R; const cH = (Math.sin(-.833 * R) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec)); const H = Math.acos(Math.max(-1, Math.min(1, cH))) / R / 15; const noon = 12 + (82.5 - s.lon) * 4 / 60 - eot / 60; return { noon, rise: noon - H, set: noon + H }; }
function moon(){ const jd = Date.now() / 864e5 + 2440587.5; let a = ((jd - 2451550.1) / 29.530588) % 1; if (a < 0) a++; const ill = (1 - Math.cos(2 * Math.PI * a)) / 2; const nm = ['New moon','Waxing crescent','First quarter','Waxing gibbous','Full moon','Waning gibbous','Last quarter','Waning crescent'][Math.floor(a * 8 + .5) % 8]; return { a, ill, nm }; }
function tide(sn, mo){ const hi = (sn.noon + mo.a * 24 + 1) % 12.42; return { hi, m: h => Math.abs(Math.sin(2 * Math.PI * (h - hi) / 12.42)) }; }

// ---------- tide forecast (Open-Meteo marine sea level, hourly) ----------
// Lagoons have no data of their own: use the nearest sea spot and say so.
const hoursOf = key => Date.parse(key + 'Z') / 36e5; // local time as plain hours
const tideMemo = new Map();
function tideOf(s){
 if (s.k == 'lake' || !WX) return null;
 const has = x => { const d = WX.spots[x.id], H = d && d.m && d.m.hourly; return H && Array.isArray(H.sea_level_height_msl) && H.sea_level_height_msl.filter(v => typeof v == 'number').length > 24; };
 const src = s.k == 'sea' ? (has(s) ? s : null) : seaSpots().filter(has).sort((p, q) => Math.hypot(p.lat - s.lat, p.lon - s.lon) - Math.hypot(q.lat - s.lat, q.lon - s.lon))[0];
 if (!src) return null;
 const memo = tideMemo.get(src.id); if (memo && memo.at == WX.at) return memo.T;
 const H = WX.spots[src.id].m.hourly, t0 = hoursOf(H.time[0]), v = H.sea_level_height_msl, n = v.length, ok = i => i >= 0 && i < n && typeof v[i] == 'number';
 // smooth curve through the hourly values
 const at = t => { const x = t - t0, i = Math.floor(x), f = x - i; if (!ok(i) || !ok(i + 1)) return ok(i) && f < 1e-6 ? v[i] : null; const p1 = v[i], p2 = v[i + 1], p0 = ok(i - 1) ? v[i - 1] : p1, p3 = ok(i + 2) ? v[i + 2] : p2; return p1 + .5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0))); };
 const ex = []; for (let i = 1; i < n - 1; i++) { if (!ok(i - 1) || !ok(i) || !ok(i + 1)) continue; const hi = v[i] > v[i - 1] && v[i] >= v[i + 1], lo = v[i] < v[i - 1] && v[i] <= v[i + 1]; if (!hi && !lo) continue; const q = v[i - 1] - 2 * v[i] + v[i + 1], o = q ? .5 * (v[i - 1] - v[i + 1]) / q : 0; ex.push({ t: t0 + i + o, hi, v: v[i] - .25 * (v[i - 1] - v[i + 1]) * o }); }
 const slope = t => { const p = at(t - .5), q = at(t + .5); return p == null || q == null ? null : q - p; };
 const T = { src, at, ex, slope, flow: t => { const c = slope(t); if (c == null) return null; let m = .02; for (let k = -12; k <= 12; k++) { const q = slope(t + k); if (q != null) m = Math.max(m, Math.abs(q)); } return Math.min(1, Math.abs(c) / m); } };
 tideMemo.set(src.id, { at: WX.at, T }); return T; }
const hm = t => fmt(t % 24);
let tdUI = null, tdSel = null, tdDay = ''; // tdSel: hour picked by dragging, null = follow the clock
function drawTide(s, ctx){
 const card = $('tideCard'), T = tideOf(s); card.hidden = s.k == 'lake'; if (card.hidden) return;
 const day = hoursOf(ctx.day + 'T00:00'), now = day + ctx.h, lag = s.k == 'lagoon';
 $('tdNote').textContent = lag && T ? 'Open coast near ' + T.src.n + '. Inside the lagoon the tide is usually later and weaker, so treat this as less reliable.' : T ? 'Model forecast, not a live gauge. Not for navigation.' : '';
 const next = T && T.ex.find(e => e.t > now);
 if (!next) { tdUI = null; $('tdNow').textContent = loading || (!WX && !wxErr) ? 'Loading tide…' : 'Tide forecast not available'; $('tdSub').textContent = ''; $('tdSvg').innerHTML = ''; $('tdDays').innerHTML = ''; return; }
 // today's curve
 const W = 340, H = 120, P = []; for (let h = 0; h <= 24; h += .25) { const v = T.at(day + h); if (v != null) P.push([h, v]); }
 const lo = Math.min(...P.map(p => p[1])), hi = Math.max(...P.map(p => p[1])), X = h => 8 + h / 24 * (W - 16), Y = v => 80 - (v - lo) / Math.max(.05, hi - lo) * 54;
 const line = P.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(''), today = T.ex.filter(e => e.t >= day && e.t < day + 24);
 $('tdSvg').innerHTML = `<path d="${line}L${X(P[P.length - 1][0]).toFixed(1)} 100L${X(P[0][0]).toFixed(1)} 100Z" fill="#45e3c2" opacity=".14"/><path d="${line}" fill="none" stroke="#45e3c2" stroke-width="2.5" stroke-linejoin="round"/>` +
  today.map(e => { const x = X(e.t - day); return `<text x="${Math.max(18, Math.min(W - 18, x)).toFixed(1)}" y="${(e.hi ? Y(e.v) - 9 : Y(e.v) + 17).toFixed(1)}" text-anchor="middle" fill="#eaf4f8" font-size="12" font-weight="600">${hm(e.t)}</text>`; }).join('') +
  '<g id="tdCur"><line y1="-3" y2="100" stroke="#fff" stroke-opacity=".5" stroke-dasharray="3 3"/><circle r="7" fill="#fff" stroke="#0b1a26" stroke-width="2"/><rect y="-22" width="50" height="19" rx="9.5" fill="#45e3c2"/><text y="-8" text-anchor="middle" fill="#05261f" font-size="12.5" font-weight="700"></text></g>' +
  [0, 6, 12, 18, 24].map(h => `<text x="${X(h)}" y="117" text-anchor="${h == 0 ? 'start' : h == 24 ? 'end' : 'middle'}" fill="#8fa4b3" font-size="11">${String(h % 24).padStart(2, '0')}</text>`).join('');
 $('tdSvg').setAttribute('aria-label', 'Tide today: ' + today.map(e => (e.hi ? 'high ' : 'low ') + hm(e.t)).join(', ') + '. Drag or use the arrow keys to change the time.');
 if (tdDay != ctx.day) { tdDay = ctx.day; tdSel = null; }
 tdUI = { T, day, now: ctx.h, X, Y, W }; tideCursor();
 $('tdDays').innerHTML = [0, 1, 2].map(k => { const d = day + k * 24, E = T.ex.filter(e => e.t >= d && e.t < d + 24); if (!E.length) return ''; const nm = k == 0 ? 'Today' : k == 1 ? 'Tomorrow' : new Date(d * 36e5).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }); const g = w => E.filter(e => e.hi == w).map(e => hm(e.t)).join(' · ') || '–'; return `<tr><td>${nm}</td><td>${g(true)}</td><td>${g(false)}</td></tr>`; }).join('');
}

// Moves the line, the clock on it and the text to the picked time (or to now).
function tideCursor(){
 if (!tdUI) return; const { T, day, X, Y, W } = tdUI, h = tdSel == null ? tdUI.now : tdSel, t = day + h, v = T.at(t), g = $('tdCur'), next = T.ex.find(e => e.t > t);
 g.style.display = v == null ? 'none' : ''; if (v == null) return;
 const x = X(h), bx = Math.max(26, Math.min(W - 26, x)), [ln, dot, box, txt] = g.children, clock = h >= 24 ? '24:00' : fmt(h);
 ln.setAttribute('x1', x); ln.setAttribute('x2', x); dot.setAttribute('cx', x); dot.setAttribute('cy', Y(v)); box.setAttribute('x', bx - 25); txt.setAttribute('x', bx); txt.textContent = clock;
 const f = T.flow(t), up = next ? next.hi : T.slope(t) > 0, sl = f != null && f < .3, flow = f == null ? '' : f > .6 ? 'Water is moving well.' : sl ? 'Near slack water.' : 'Some movement.';
 const word = (up ? 'Rising' : 'Falling') + (sl ? ' slowly' : ''); $('tdNow').textContent = (tdSel == null ? '' : clock + ' · ') + word;
 let sub = flow; if (next) { const m = Math.max(1, Math.round((next.t - t) * 60)), dur = m >= 60 ? Math.floor(m / 60) + ' h ' + m % 60 + ' min' : m + ' min'; sub = (next.hi ? 'High' : 'Low') + ' tide at ' + hm(next.t) + (tdSel == null ? ', in ' + dur : ', ' + dur + ' later') + '. ' + flow; }
 $('tdSub').textContent = sub;
 const s = $('tdSvg'); s.setAttribute('aria-valuenow', Math.round(h * 60)); s.setAttribute('aria-valuetext', clock + ', ' + word);
}
{ const s = $('tdSvg'); let drag = false, back = 0;
 // letting go slides the line back to the present time
 const home = () => { cancelAnimationFrame(back); if (tdSel == null) return; if (!tdUI || matchMedia('(prefers-reduced-motion: reduce)').matches) { tdSel = null; tideCursor(); return; }
  const from = tdSel; let t0 = null; const step = t => { if (t0 == null) t0 = t; const p = Math.min(1, (t - t0) / 260); if (p < 1 && tdUI) { tdSel = from + (tdUI.now - from) * (1 - (1 - p) ** 3); tideCursor(); back = requestAnimationFrame(step); } else { tdSel = null; tideCursor(); } }; back = requestAnimationFrame(step); };
 const pick = h => { cancelAnimationFrame(back); tdSel = Math.max(0, Math.min(24, Math.round(h * 12) / 12)); tideCursor(); }; // steps of 5 minutes
 const move = e => { const r = s.getBoundingClientRect(); pick(((e.clientX - r.left) / r.width * 340 - 8) / 324 * 24); };
 s.addEventListener('pointerdown', e => { if (!tdUI || e.button) return; drag = true; try { s.setPointerCapture(e.pointerId); } catch (x) {} move(e); });
 s.addEventListener('pointermove', e => { if (drag && tdUI) move(e); });
 ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => s.addEventListener(n, () => { if (!drag) return; drag = false; home(); }));
 s.addEventListener('blur', () => { if (!drag) home(); });
 s.addEventListener('keydown', e => { if (!tdUI) return; const c = tdSel == null ? tdUI.now : tdSel, d = { ArrowRight: .25, ArrowUp: .25, ArrowLeft: -.25, ArrowDown: -.25, PageUp: 1, PageDown: -1 }[e.key]; if (d) { e.preventDefault(); pick(c + d); } else if (e.key == 'Home' || e.key == 'End') { e.preventDefault(); pick(e.key == 'Home' ? 0 : 24); } else if (e.key == 'Escape') home(); }); }

// ---------- live weather ----------
let WX = null, wxErr = null, loading = false;
const seaSpots = () => SPOTS.filter(s => s.k == 'sea');
// marine grid is coarse: query a point a little offshore
function offshore(s){ let { lat, lon } = s; if (s.lat > 9.4) lat += .15; else if (s.lon > 81) lon += .15; else if (s.lat <= 6.3) lat -= .12; else lon -= .15; return [lat.toFixed(3), lon.toFixed(3)]; }
async function fetchWX(){
 if (loading) return; loading = true; $('srcPill').textContent = 'Updating…';
 try {
  const lat = SPOTS.map(s => s.lat).join(','), lon = SPOTS.map(s => s.lon).join(',');
  const fu = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
   '&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
   '&hourly=temperature_2m,precipitation_probability,precipitation,weather_code,pressure_msl,wind_speed_10m,wind_gusts_10m' +
   '&past_days=3&forecast_days=3&timezone=' + encodeURIComponent(TZNAME);
  const ss = seaSpots(), off = ss.map(offshore);
  const mu = 'https://marine-api.open-meteo.com/v1/marine?latitude=' + off.map(o => o[0]).join(',') + '&longitude=' + off.map(o => o[1]).join(',') +
   '&current=wave_height,sea_surface_temperature&hourly=wave_height,sea_level_height_msl&past_days=1&forecast_days=3&timezone=' + encodeURIComponent(TZNAME);
  const [fr, mr] = await Promise.all([fetch(fu), fetch(mu).catch(() => null)]);
  if (!fr.ok) { let why = 'HTTP ' + fr.status; try { const j = await fr.json(); if (j && j.reason) why = j.reason; } catch (e) {} throw new Error(why); }
  let f = await fr.json(); if (!Array.isArray(f)) f = [f];
  let m = null; if (mr && mr.ok) { m = await mr.json(); if (!Array.isArray(m)) m = [m]; }
  const data = { at: Date.now(), spots: {} };
  SPOTS.forEach((s, i) => { data.spots[s.id] = { f: f[i] || null, m: null }; });
  if (m) ss.forEach((s, i) => { data.spots[s.id].m = m[i] || null; });
  WX = data; wxErr = null; store.set(CACHE_KEY, data);
 } catch (e) { wxErr = e; }
 loading = false; draw();
}
function ensureWX(){ if (!WX || Date.now() - WX.at > MAX_AGE) fetchWX(); }

// conditions for a spot at an hour key like "2026-12-17T06:00"
function condAt(s, key){
 const fb = Object.assign({ live: false, key }, s.c), d = WX && WX.spots[s.id];
 if (!d || !d.f || !d.f.hourly) return fb;
 const H = d.f.hourly, i = H.time.indexOf(key); if (i < 0) return fb;
 const num = (a, j) => (a && typeof a[j] == 'number') ? a[j] : null;
 let rain = 0; for (let j = Math.max(0, i - 71); j <= i; j++) rain += num(H.precipitation, j) || 0;
 const p0 = num(H.pressure_msl, i), p3 = num(H.pressure_msl, i - 3), dp = (p0 != null && p3 != null) ? p0 - p3 : 0;
 let v = fb.v;
 if (s.k == 'sea' && d.m && d.m.hourly) { const j = d.m.hourly.time.indexOf(key), wv = j >= 0 ? num(d.m.hourly.wave_height, j) : null; if (wv != null) v = wv; }
 const w = num(H.wind_speed_10m, i);
 return { live: true, key, w: w != null ? Math.round(w) : fb.w, g: num(H.wind_gusts_10m, i), v: Math.round(v * 10) / 10, r: Math.round(rain), p: dp <= -1 ? -1 : dp >= 1 ? 1 : 0, t: num(H.temperature_2m, i), code: num(H.weather_code, i), pp: num(H.precipitation_probability, i), pr: p0 };
}
const WMO = c => c == null ? ['Unknown','cloud'] : c == 0 ? ['Clear sky','sun'] : c == 1 ? ['Mainly clear','sun'] : c == 2 ? ['Partly cloudy','part'] : c == 3 ? ['Overcast','cloud'] : c <= 48 ? ['Fog','fog'] : c <= 57 ? ['Drizzle','rain'] : c <= 67 ? ['Rain','rain'] : c <= 77 ? ['Snow','cloud'] : c <= 82 ? ['Rain showers','rain'] : ['Thunderstorm','storm'];
const ICON = {
 sun: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="12" fill="#ffd27a"/><g stroke="#ffd27a" stroke-width="3.5" stroke-linecap="round"><path d="M32 6v8M32 50v8M6 32h8M50 32h8M13.6 13.6l5.6 5.6M44.8 44.8l5.6 5.6M13.6 50.4l5.6-5.6M44.8 19.2l5.6-5.6"/></g></svg>',
 part: '<svg viewBox="0 0 64 64"><circle cx="24" cy="24" r="10" fill="#ffd27a"/><path d="M20 50h28a10 10 0 0 0 0-20 14 14 0 0 0-27-2A11 11 0 0 0 20 50z" fill="#cfdde6"/></svg>',
 cloud: '<svg viewBox="0 0 64 64"><path d="M16 48h32a11 11 0 0 0 0-22 15 15 0 0 0-29-2A12 12 0 0 0 16 48z" fill="#9fb4c2"/></svg>',
 rain: '<svg viewBox="0 0 64 64"><path d="M16 40h32a11 11 0 0 0 0-22 15 15 0 0 0-29-2A12 12 0 0 0 16 40z" fill="#9fb4c2"/><g stroke="#45e3c2" stroke-width="3" stroke-linecap="round"><path d="M22 46l-3 8M32 46l-3 8M42 46l-3 8"/></g></svg>',
 storm: '<svg viewBox="0 0 64 64"><path d="M16 38h32a11 11 0 0 0 0-22 15 15 0 0 0-29-2A12 12 0 0 0 16 38z" fill="#7f95a4"/><path d="M34 40l-8 12h7l-4 10 12-15h-7l4-7z" fill="#ffd27a"/></svg>',
 fog: '<svg viewBox="0 0 64 64"><g stroke="#9fb4c2" stroke-width="4" stroke-linecap="round"><path d="M12 24h40M8 34h48M14 44h36"/></g></svg>'
};
const compass = d => d == null ? '' : ['N','NE','E','SE','S','SW','W','NW'][Math.round(d / 45) % 8];

// ---------- scoring ----------
const MODEN = { all: 'all fishing', gt: 'GT & trevally', game: 'offshore fishing', lagoon: 'lagoon fishing', fresh: 'freshwater' };
const MUL = { all: {}, gt: { Water: 1.8, Waves: 1.2, Tide: 1.3 }, game: { Waves: 1.8, Wind: 1.3, Water: .7, Tide: .5 }, lagoon: { Tide: 1.8, Waves: .3 }, fresh: {} };
const BASE = { sea: { Wind: .15, Waves: .15, Water: .15, Pressure: .1, Time: .15, Tide: .1, Moon: .07, Season: .13 }, lagoon: { Wind: .15, Water: .2, Pressure: .1, Time: .2, Tide: .15, Moon: .08, Season: .12 }, lake: { Wind: .15, Water: .2, Pressure: .15, Time: .25, Moon: .1, Season: .15 } };
const wS = w => w < 3 ? .65 : w <= 20 ? 1 : w <= 30 ? 1 - (w - 20) / 20 : Math.max(0, .5 - (w - 30) / 30);
const vS = v => v <= 1 ? 1 : v <= 2 ? 1 - (v - 1) * .6 : Math.max(0, .4 - (v - 2) * .4);
const turb = (s, c) => s.k == 'lake' ? c.r / 45 : s.k == 'lagoon' ? c.r / 55 : c.r / 70 + Math.max(0, c.v - .8) / 1.5 + s.mo * c.r / 50;
const clarity = t => t < .5 ? { l: 'Clear water', s: 1, col: '#41c0e6' } : t < 1.1 ? { l: 'Slightly murky', s: .75, col: '#5f9c8f' } : { l: 'Murky water', s: .4, col: '#8b6a3e' };
const pS = p => p < 0 ? 1 : p > 0 ? .55 : .75;
function seasonS(s, m){ if (s.co == 'i') return .85; if (s.co == 'w') return (m >= 11 || m <= 4) ? 1 : m == 10 ? .6 : .35; return (m >= 5 && m <= 9) ? 1 : (m == 12 || m <= 2) ? .4 : .7; }
function timeS(h, sn){ const d = Math.min(Math.abs(h - sn.rise), Math.abs(h - sn.set)); if (d < 1.5) return 1; if (d < 3) return .75; return (h < sn.rise || h > sn.set) ? .6 : .5; }
function score(s, h, ctx, c){
 const sn = sun(s, ctx.N), mo = ctx.mo, td = tide(sn, mo), cl = clarity(turb(s, c)), md = st.mode;
 const ts = timeS(h, sn), ss = seasonS(s, ctx.m), T = c.key && tideOf(s), tt = T ? hoursOf(c.key.slice(0, 10) + 'T00:00') + h : 0, fl = T ? T.flow(tt) : null, tm = fl != null ? fl : td.m(h);
 const cls = md == 'lagoon' ? ({ 1: .9, .75: 1, .4: .7 })[cl.s] : md == 'gt' ? ({ 1: 1, .75: .6, .4: .2 })[cl.s] : cl.s;
 const V = {
  Wind: [wS(c.w), c.w + ' km/h' + (c.g ? ', gusts ' + Math.round(c.g) : '') + ' · ' + (c.w < 3 ? 'flat calm' : c.w <= 20 ? 'comfortable' : c.w <= 30 ? 'getting rough' : 'too windy')],
  Waves: [vS(c.v), c.v.toFixed(1) + ' m · ' + (c.v <= 1 ? 'calm sea' : c.v <= 2 ? 'choppy' : 'big swell')],
  Water: [cls, cl.l + ' · ' + c.r + ' mm rain in 72 h'],
  Pressure: [pS(c.p), c.p < 0 ? 'Falling · fish often feed before a front' : c.p > 0 ? 'Rising · bites can slow after a front' : 'Steady'],
  Time: [ts, ts == 1 ? (Math.abs(h - sn.rise) < Math.abs(h - sn.set) ? 'Dawn window' : 'Dusk window') : (h < sn.rise || h > sn.set) ? 'Night' : 'Bright midday'],
  Tide: [.5 + .5 * tm, (fl != null ? (T.slope(tt) > 0 ? 'Rising' : 'Falling') + (tm > .6 ? ' · moving well' : tm < .3 ? ' · near slack' : ' · some movement') : tm > .6 ? 'Moving tide' : 'Near slack tide') + (fl == null ? ' (estimate)' : s.k == 'lagoon' ? ' (open coast)' : '')],
  Moon: [.6 + .4 * Math.abs(Math.cos(2 * Math.PI * mo.a)), mo.nm + ' · ' + Math.round(mo.ill * 100) + '% lit'],
  Season: [ss, s.co == 'i' ? 'Fishable all year' : ss == 1 ? 'Calm season on this coast' : ss < .5 ? 'Monsoon side · rough season' : 'Between seasons']
 };
 const W = BASE[s.k], mul = MUL[md] || {}; let sum = 0;
 const P = Object.keys(W).map(n => { const w = W[n] * (mul[n] || 1); sum += w; return { n, v: V[n][0], w, t: V[n][1] }; });
 const tot = Math.round(100 * Math.pow(P.reduce((a, p) => a + p.v * p.w, 0) / sum, 1.6));
 return { tot, P, cl, sn, td, tm };
}
const tier = x => x >= 75 ? ['Great', '#45e3c2'] : x >= 60 ? ['Good', '#2a9d8f'] : x >= 45 ? ['Fair', '#4b7f8c'] : ['Poor', '#3b4f5e'];
const VERD = { Great: 'Excellent conditions', Good: 'Good conditions', Fair: 'Fair conditions', Poor: 'Poor conditions' };
const inkOn = v => v >= 60 ? '#05261f' : '#fff';
const keyAt = (day, h) => day + 'T' + String(h).padStart(2, '0') + ':00';
function scoreNow(s, ctx){ return score(s, ctx.h, ctx, condAt(s, ctx.hourKey)); }
function nextWindow(s, ctx){
 const base = Date.now() + TZ * 36e5, L = [];
 for (let k = 0; k < 24; k++) { const t = new Date(base + k * 36e5), hh = t.getUTCHours(); L.push({ hh, day: t.toISOString().slice(0, 10), v: score(s, k == 0 ? ctx.h : hh + .5, ctx, condAt(s, t.toISOString().slice(0, 13) + ':00')).tot }); }
 let bi = 0; L.forEach((x, i) => { if (x.v > L[bi].v) bi = i; }); let a = bi, b = bi; const mx = L[bi].v;
 while (a > 0 && L[a - 1].v >= mx - 4) a--; while (b < 23 && L[b + 1].v >= mx - 4) b++;
 const tom = L[a].day != ctx.day, from = a == 0 ? 'Now' : String(L[a].hh).padStart(2, '0') + ':00', to = String((L[b].hh + 1) % 24).padStart(2, '0') + ':00';
 return { now: a == 0, txt: from + '–' + to + (tom ? ' tomorrow' : ''), short: (a == 0 ? 'now' : String(L[a].hh).padStart(2, '0')) + '–' + String((L[b].hh + 1) % 24).padStart(2, '0') + (tom ? ' tomorrow' : ''), v: mx };
}
function dayScores(s, ctx){ return [...Array(24)].map((_, i) => score(s, i + .5, ctx, condAt(s, keyAt(ctx.day, i))).tot); }

// ---------- smart bait ----------
const BAIT = {
 gt: { t: 'GT & trevally', clear: ['Popper or stickbait, 120–180 mm, worked fast over reef edges', 'Natural colours: sardine, mackerel, silver'], murky: ['Loud popper or bright stickbait; slow it down', 'Live bait (mullet, sardine) near structure'], deep: 'Jigs 100–200 g on drop-offs 30–60 m when the surface is quiet', m: 'Popping and jigging' },
 game: { t: 'Tuna, sailfish, marlin', clear: ['Skirted trolling lures 6–9 in, 6–8 knots', 'Feathers and cedar plugs for tuna on bird schools'], murky: ['Dark or purple skirts show better in low light', 'Live bait for sailfish along current lines'], deep: 'Look for birds, floating debris and temperature breaks on the 200 m line', m: 'Trolling' },
 lagoon: { t: 'Barramundi, snapper', clear: ['Suspending minnow 80–110 mm along mangrove edges', 'Soft plastic paddle tail 3–4 in, natural colour'], murky: ['Rattling or vibe lures; fish slower and closer to cover', 'Live prawn or mullet on a light float'], deep: 'Fish drains and points as the tide starts to run out', m: 'Spinning and bait' },
 fresh: { t: 'Snakehead, tilapia, mahseer', clear: ['Snakehead: hollow frog or weedless soft plastic over weed', 'Mahseer: small spoon or spinner in running water'], murky: ['Snakehead: noisy topwater, buzzbait', 'Tilapia: bread, dough or worm on a small hook under a float'], deep: 'Fish shaded banks and inlets where water flows in', m: 'Lure and float' }
};
function drawBait(s, r, ctx){ const g = st.mode != 'all' ? st.mode : s.t[0], B = BAIT[g], h = ctx.h, ts = timeS(h, r.sn), mv = s.k != 'lake' ? r.tm : 0, L = r.cl.s >= .75 ? B.clear : B.murky;
 const when = ts == 1 ? 'Prime light window now: fish shallow and on the surface.' : ts >= .75 ? 'Light is good; stay near structure and shade.' : (h < r.sn.rise || h > r.sn.set) ? 'Night: slow baits and bait fishing work best.' : 'Bright midday: go deeper, slower, or wait for the evening window.';
 const tideT = s.k == 'lake' ? 'Reservoir: no tide. Fish wind-blown banks where food gathers.' : mv > .6 ? 'Tide is moving: fish points, channels and drains now.' : 'Near slack tide: move spots; fish start again as it turns.';
 $('baitFor').textContent = 'For ' + B.t;
 $('bait').innerHTML = [['Lure or bait', L[0]], ['Backup', L[1]], ['Light and timing', when], ['Tide', tideT], ['If the surface is dead', B.deep], ['Method', B.m + ' · ' + r.cl.l]].map(x => `<div><b>${esc(x[0])}</b><p>${esc(x[1])}</p></div>`).join('');
}

// ---------- render ----------
const vis = () => SPOTS.filter(x => st.mode == 'all' || x.t.includes(st.mode));
const byId = id => SPOTS.find(s => s.id == id);
function fillSel(){ const v = vis(), g = { sea: 'Coast', lagoon: 'Lagoons & estuaries', lake: 'Lakes, reservoirs & streams' };
 $('sel').innerHTML = ['sea', 'lagoon', 'lake'].map(k => { const L = v.filter(x => x.k == k); return L.length ? `<optgroup label="${g[k]}">` + L.map(x => `<option value="${x.id}">${esc(x.n)}${x.cb ? ' · Colombo' : ''}</option>`).join('') + '</optgroup>' : ''; }).join(''); }
function draw(){
 const ctx = nowL(); ctx.mo = moon();
 const V = vis(); if (!V.some(x => x.id == st.spot)) st.spot = V.map(x => ({ x, v: scoreNow(x, ctx).tot })).sort((a, b) => b.v - a.v)[0].x.id;
 const s = byId(st.spot), c = condAt(s, ctx.hourKey), r = score(s, ctx.h, ctx, c), [tl] = tier(r.tot);
 $('clock').textContent = fmt(ctx.h) + ' · ' + ctx.d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
 $('mode').value = st.mode; fillSel(); $('sel').value = s.id; $('eyeSpot').textContent = s.n; if ($('cSpot') && !$('cf').contains(document.activeElement)) $('cSpot').value = s.id;
 const live = c.live; $('srcPill').className = 'pill' + (live ? ' live' : ''); $('srcPill').textContent = loading ? 'Updating…' : live ? 'Live' : 'Sample data';
 $('err').hidden = !wxErr || !!WX; $('err').textContent = 'Live weather could not be loaded (' + (wxErr ? wxErr.message : '') + '), so sample values are shown. It retries automatically.';
 $('num').textContent = r.tot; $('lbl').textContent = VERD[tl]; $('lbl').style.color = r.tot >= 60 ? '#45e3c2' : '#c2d3dd';
 $('arc').setAttribute('stroke-dasharray', r.tot + ' 100'); $('arc').setAttribute('stroke', tier(r.tot)[1]);
 const hs = dayScores(s, ctx), mx = Math.max(...hs), bi = hs.indexOf(mx); let a = bi, b = bi; while (a > 0 && hs[a - 1] >= mx - 4) a--; while (b < 23 && hs[b + 1] >= mx - 4) b++;
 const nw = nextWindow(s, ctx);
 $('vsub').textContent = 'Assessment for ' + s.n + ', Sri Lanka. ' + (nw.now ? 'Good time is now, until ' + nw.txt.split('–')[1] + '.' : 'Next best: ' + nw.short + ' (score ' + nw.v + ').');
 const h3 = [3, 6, 9, 12, 15, 18, 21].map(i => hs[i]), m3 = Math.max(...h3), n3 = Math.min(...h3);
 $('h3').innerHTML = h3.map(v => `<div class="${v >= m3 - 3 ? 'hi' : ''}" title="${v}" style="height:${25 + 75 * (v - n3) / Math.max(1, m3 - n3)}%"></div>`).join('');
 // weather now
 const d = WX && WX.spots[s.id], cur = d && d.f && d.f.current, mc = d && d.m && d.m.current;
 if (cur) { const [wt, wi] = WMO(cur.weather_code); $('wxIco').innerHTML = ICON[wi]; $('wxT').textContent = Math.round(cur.temperature_2m) + '°'; $('wxC').textContent = wt + ' · feels like ' + Math.round(cur.apparent_temperature) + '°';
  $('wxUpd').textContent = 'Updated ' + String(cur.time || '').slice(11, 16);
  $('wxG').innerHTML = [[Math.round(cur.wind_speed_10m) + ' km/h ' + compass(cur.wind_direction_10m), 'Wind'], [Math.round(cur.wind_gusts_10m) + ' km/h', 'Gusts'], s.k == 'sea' ? [(mc && mc.wave_height != null ? mc.wave_height.toFixed(1) : c.v.toFixed(1)) + ' m', 'Waves'] : [Math.round(cur.pressure_msl) + ' hPa', 'Pressure'], [cur.relative_humidity_2m + '%', 'Humidity'], [c.r + ' mm', 'Rain, 72 h'], s.k == 'sea' && mc && mc.sea_surface_temperature != null ? [mc.sea_surface_temperature.toFixed(1) + '°', 'Sea temp'] : [cur.cloud_cover + '%', 'Cloud']].map(x => `<div><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('');
 } else { $('wxIco').innerHTML = ICON.part; $('wxT').textContent = '–'; $('wxC').textContent = loading ? 'Loading live weather…' : 'Live weather not available'; $('wxUpd').textContent = ''; $('wxG').innerHTML = [[c.w + ' km/h', 'Wind (sample)'], [c.v.toFixed(1) + ' m', 'Waves (sample)'], [c.r + ' mm', 'Rain 72 h (sample)']].map(x => `<div><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join(''); }
 // spot card
 $('sName').textContent = s.n; $('sReg').textContent = s.r; $('pot').hidden = !s.pot; $('fish').textContent = s.f;
 $('sw').style.background = r.cl.col; $('clar').textContent = r.cl.l + ' (estimate)';
 $('clarT').textContent = st.mode == 'gt' && r.cl.s < 1 ? 'GT bite best in clear water: try the drop-off' : r.cl.s == 1 ? 'Good for lures and sight fishing' : r.cl.s > .5 ? 'Bright lures or bait work best' : 'Bait with scent; fish the clearer edges';
 const tf = tideOf(s), nh1 = tf && tf.ex.find(e => e.hi && e.t > hoursOf(ctx.day + 'T00:00') + ctx.h), hi = s.k == 'lake' ? null : nh1 ? hm(nh1.t) : [r.td.hi, r.td.hi + 12.42].filter(x => x < 24).map(fmt)[0];
 $('stats').innerHTML = [[nw.txt, 'Next best window'], [fmt(r.sn.rise) + ' / ' + fmt(r.sn.set), 'Sunrise / sunset'], hi ? [hi, nh1 ? 'Next high tide' : 'High tide (est.)'] : [ctx.mo.nm, 'Moon']].map(x => `<div><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('');
 drawTide(s, ctx);
 $('reps').hidden = !s.rep; $('reps').innerHTML = s.rep ? '<b>Reported catches</b>' + s.rep.map(x => `<div>${esc(x[0])} · <a href="${esc(x[2])}" target="_blank" rel="noopener">${esc(x[1])}</a></div>`).join('') : '';
 // forecast tab
 const nh = Math.floor(ctx.h);
 $('hTitle').textContent = 'Today at ' + s.n; $('hBest').textContent = 'Next best ' + nw.txt + ' · score ' + nw.v;
 $('hours').innerHTML = hs.map((v, i) => `<div class="${i == nh ? 'now' : ''}" title="${fmt(i)} · ${v}" style="height:${Math.max(6, v)}%;background:${tier(v)[1]}"></div>`).join('');
 $('hx').innerHTML = hs.map((_, i) => `<span>${i % 6 == 0 ? String(i).padStart(2, '0') : ''}</span>`).join('');
 const rows = []; for (let k = 0; k < 8; k++) { const t = new Date(Date.now() + TZ * 36e5 + k * 3 * 36e5), key = t.toISOString().slice(0, 13) + ':00', hh = t.getUTCHours(), cc = condAt(s, key), sc = score(s, hh + .5, ctx, cc).tot, [wt] = WMO(cc.code);
  rows.push(`<tr><td>${k == 0 ? 'Now' : String(hh).padStart(2, '0') + ':00'}</td><td class="sc"><b style="background:${tier(sc)[1]};color:${inkOn(sc)}">${sc}</b></td><td>${cc.live ? esc(wt) : '–'}</td><td>${cc.t != null ? Math.round(cc.t) + '°' : '–'}</td><td>${cc.w} km/h${cc.g ? ' (' + Math.round(cc.g) + ')' : ''}</td><td>${cc.pp != null ? cc.pp + '%' : '–'}</td><td>${s.k == 'sea' ? cc.v.toFixed(1) + ' m' : '–'}</td></tr>`); }
 $('fc').innerHTML = rows.join('');
 $('mName').textContent = MODEN[st.mode];
 $('fac').innerHTML = r.P.slice().sort((x, y) => y.w - x.w).map(p => `<div class="row"><span class="n">${p.n}</span><div class="bar"><i style="width:${Math.round(p.v * 100)}%;background:${tier(p.v * 100)[1]}"></i></div><span class="v">${Math.round(p.v * 100)}</span><span class="t">${esc(p.t)}</span></div>`).join('');
 drawBait(s, r, ctx);
 // ranking + map
 const rk = V.map(x => ({ x, v: scoreNow(x, ctx).tot })).sort((p, q) => q.v - p.v);
 $('rCount').textContent = V.length + ' spots';
 $('rank').innerHTML = rk.map(({ x, v }) => `<li><button data-id="${x.id}" aria-current="${x.id == s.id}"><div>${esc(x.n)}<span>${esc(x.r)}${x.pot ? ' · potential' : ''}${x.rep ? ' · reported catches' : ''}</span></div><div class="bar"><i style="width:${v}%;background:${tier(v)[1]}"></i></div><em>${v}</em></button></li>`).join('');
 drawMarkers(rk, s);
}

// ---------- map (MapLibre + OpenFreeMap) ----------
let map = null, markers = {}, popup = null;
function initMap(){
 if (map) return;
 if (!window.maplibregl) { $('map').innerHTML = '<p class="note" style="padding:20px">The map library could not load. Check your connection and reload.</p>'; return; }
 try {
 let styled = false, fellBack = false;
 map = new maplibregl.Map({ container: 'map', style: 'https://tiles.openfreemap.org/styles/dark', bounds: [[79.45, 5.85], [82.05, 9.9]], fitBoundsOptions: { padding: { top: 30, bottom: 50, left: 20, right: 60 } }, attributionControl: { compact: true } });
 map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
 map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }), 'top-right');
 map.on('load', () => { styled = styleReady = true; applyBase(); applyDepth(); draw(); drawPins(); const at = document.querySelector('#map .maplibregl-ctrl-attrib'); if (at) at.classList.remove('maplibregl-compact-show'); });
 map.on('error', () => { if (!styled && !fellBack) { fellBack = true; map.setStyle('https://tiles.openfreemap.org/styles/liberty'); } });
 map.on('moveend', layout);
 map.on('click', e => onMapClick(e));
 } catch (e) { map = null; $('map').innerHTML = '<p class="note" style="padding:20px">This device or browser cannot show the map (WebGL is off or not supported). The spot list below still works.</p>'; }
}
// Satellite layer: Sentinel-2 cloudless 2016 (CC BY 4.0, commercial use allowed; newer years are not). About 10 m per pixel.
const SAT = { type: 'raster', tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'], tileSize: 256, maxzoom: 14,
 attribution: '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless - https://s2maps.eu</a> by <a href="https://eox.at" target="_blank" rel="noopener">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2016 &amp; 2017)' };
const mv = Object.assign({ base: 'map', show: 'bite', depth: false }, store.get('fz_map') || {});
const lblPaint = {}, hidden = {}; let styleReady = false;
function applyBase(){
 const sat = mv.base == 'sat';
 document.querySelectorAll('#mBase button').forEach(b => b.setAttribute('aria-pressed', b.dataset.b == mv.base));
 if (!map || !styleReady) return; // runs again when the map has loaded
 const L = map.getStyle().layers, sym = L.filter(l => l.type == 'symbol' && l.layout && l.layout['text-field'] && !l.id.startsWith('fz-'));
 if (sat && !map.getLayer('fz-sat')) { if (!map.getSource('fz-sat')) map.addSource('fz-sat', SAT); const first = L.find(l => l.id == 'fz-depth-tiles') || L.find(l => l.type == 'symbol'); map.addLayer({ id: 'fz-sat', type: 'raster', source: 'fz-sat', paint: { 'raster-brightness-max': 1, 'raster-saturation': .1, 'raster-contrast': .08 } }, first && first.id); }
 map.setMaxZoom(sat ? 14 : 20); // the free photos are about 10 m per pixel and turn blurry beyond this
 if (!sat && map.getLayer('fz-sat')) { map.removeLayer('fz-sat'); map.removeSource('fz-sat'); }
 // the style draws its thick black roads above the photo: hide them on satellite, keep the names
 const cut = L.findIndex(l => l.type == 'symbol');
 L.forEach((l, i) => { if (i < cut || l.type == 'symbol' || l.id.startsWith('fz-')) return; if (sat && !(l.id in hidden)) { hidden[l.id] = (l.layout && l.layout.visibility) || 'visible'; map.setLayoutProperty(l.id, 'visibility', 'none'); } else if (!sat && l.id in hidden) { map.setLayoutProperty(l.id, 'visibility', hidden[l.id]); delete hidden[l.id]; } });
 // labels need more contrast on top of photos
 for (const l of sym) { if (!lblPaint[l.id]) lblPaint[l.id] = ['text-color', 'text-halo-color', 'text-halo-width'].map(k => [k, map.getPaintProperty(l.id, k)]);
  const p = sat ? [['text-color', '#ffffff'], ['text-halo-color', '#0b1a26'], ['text-halo-width', 1.4]] : lblPaint[l.id]; for (const [k, v] of p) map.setPaintProperty(l.id, k, v); }
}
// Depth zones and contour lines from the GEBCO 2026 grid (depth.json, about 598 KB compressed, fetched only when switched on).
const DEPTH = [[0, 5, '#a6f4ea'], [5, 10, '#8be8ee'], [10, 20, '#82def0'], [20, 30, '#58c8ec'], [30, 50, '#35ade3'], [50, 100, '#2390d4'], [100, 200, '#1f74c0'], [200, 500, '#215aa6'], [500, 1000, '#21458a'], [1000, 2000, '#1d346e'], [2000, 3000, '#182755'], [3000, 6000, '#121c3f']];
const depthTxt = (a, b) => a >= 3000 ? 'more than 3000 m' : a + '–' + b + ' m';
$('dRamp').innerHTML = DEPTH.filter(d => [0, 10, 30, 100, 500, 2000].includes(d[0])).map(d => `<span style="background:${d[2]};color:${d[0] < 100 ? '#05202b' : '#fff'}">${d[0]}${d[0] == 2000 ? '+' : ''}</span>`).join('');
function applyDepth(){
 $('mDepth').firstElementChild.setAttribute('aria-pressed', !!mv.depth); $('lgDepth').hidden = !mv.depth;
 if (!map || !styleReady) return;
 const ids = ['fz-depth-tiles', 'fz-depth-label'];
 if (!mv.depth) { ids.forEach(i => { if (map.getLayer(i)) map.removeLayer(i); if (map.getSource(i)) map.removeSource(i); }); return; }
 if (map.getLayer(ids[0])) return;
 if (!depthProto) { depthProto = true; DepthTiles.setColors(DEPTH.map(d => d[2])); maplibregl.addProtocol('fzdepth', DepthTiles.protocol); }
 const before = (map.getStyle().layers.find(l => l.type == 'symbol') || {}).id;
 map.addSource(ids[0], { type: 'raster', tiles: ['fzdepth://{z}/{x}/{y}'], tileSize: 256, minzoom: 4, maxzoom: 16, bounds: [78.5, 5, 83, 10.5], attribution: '<a href="https://www.gebco.net" target="_blank" rel="noopener">GEBCO 2026 Grid</a> (not for navigation)' });
 // The depths are coarse, so the colour gets lighter when zoomed in further than they can support.
 map.addLayer({ id: ids[0], type: 'raster', source: ids[0], paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 11, .72, 14, .5], 'raster-fade-duration': 150 } }, before);
 map.addSource(ids[1], { type: 'geojson', data: new URL('depth.json', location.href.split('#')[0]).href, tolerance: .25 });
 map.addLayer({ id: ids[1], type: 'symbol', source: ids[1], minzoom: 8.5, filter: ['has', 'd'], layout: { 'symbol-placement': 'line', 'symbol-spacing': 260, 'text-field': ['concat', ['to-string', ['get', 'd']], ' m'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-max-angle': 22, 'text-padding': 6 }, paint: { 'text-color': '#ffffff', 'text-halo-color': '#0b2a44', 'text-halo-width': 1.3 } });
}
let depthProto = false;
async function depthPop(e){ if (!mv.depth || !map.getLayer('fz-depth-tiles')) return;
 if (!map.queryRenderedFeatures(e.point).some(f => f.sourceLayer == 'water')) return; // land
 const d = await DepthTiles.at(e.lngLat.lng, e.lngLat.lat).catch(() => null); if (!mv.depth) return;
 const box = document.createElement('div'); box.className = 'pop'; box.innerHTML = d ? `<b>${depthTxt(d.a, d.b)} deep</b><span style="margin-bottom:0">Rough estimate. Not for navigation.</span>` : '<b>No depth data here</b><span style="margin-bottom:0">The depth map does not cover this water.</span>';
 if (popup) popup.remove(); popup = new maplibregl.Popup({ offset: 6, maxWidth: '240px' }).setLngLat(e.lngLat).setDOMContent(box).addTo(map); }
$('mDepth').addEventListener('click', e => { if (!e.target.closest('button')) return; mv.depth = !mv.depth; store.set('fz_map', mv); if (!mv.depth && popup) popup.remove(); applyDepth(); });
// Catches per spot. Catches with a hidden spot are never counted on the map.
const NEW_MS = 7 * 864e5;
function catchStats(){ const o = {}; for (const c of catches) { if (c.hide_spot || !byId(c.spot)) continue; const q = o[c.spot] || (o[c.spot] = { n: 0, fresh: false, list: [] }); q.n++; if (q.list.length < 3) q.list.push(c); const age = Date.now() - new Date(c.caught_at).getTime(); if (age >= 0 && age < NEW_MS) q.fresh = true; } return o; }
const FISH = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M2 12c2.6-4 6-5.8 9.4-5.8 3 0 5.4 1.6 7 4L22 7.4v9.2l-3.6-2.8c-1.6 2.4-4 4-7 4C8 17.8 4.6 16 2 12zm5.2-2.3a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z"/></svg>';
function setShow(){ document.querySelectorAll('#mShow button').forEach(b => b.setAttribute('aria-pressed', b.dataset.s == mv.show)); $('lgBite').hidden = mv.show != 'bite'; $('lgCatch').hidden = mv.show != 'catch'; }
function mapNote(cs){ const el = $('mNote'); let t = ''; if (mv.show == 'catch' && !Object.keys(cs).length) t = cLoaded ? 'No catches with a public spot yet. Log one in the Log tab and it shows here.' : cLoaded === false ? 'Could not load catches. Check your connection.' : cLoaded === null ? 'Catches show here when the database is connected.' : 'Loading catches…'; if (el.textContent != t) el.textContent = t; el.hidden = !t; }
$('mBase').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; mv.base = b.dataset.b; store.set('fz_map', mv); applyBase(); });
$('mShow').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; mv.show = b.dataset.s; store.set('fz_map', mv); if (popup) popup.remove(); for (const id in markers) { markers[id].remove(); delete markers[id]; } setShow(); layout(); });
let lastRK = [], lastSel = null, groups = [];
function mkEl(cls){ const el = document.createElement('button'); el.type = 'button'; el.className = cls; return el; }
function drawMarkers(rk, s){ lastRK = rk; lastSel = s; layout(); }
// Spots closer than ~44 px on screen are grouped into one marker; tap it to zoom in.
function layout(){
 if (!map || !lastRK.length) return;
 const cs = catchStats(), cm = mv.show == 'catch'; mapNote(cs);
 const pts = lastRK.filter(o => !cm || cs[o.x.id]).map(o => ({ o, p: map.project([o.x.lon, o.x.lat]) })), used = new Set(), next = [];
 for (const a of pts) { if (used.has(a.o.x.id)) continue; const g = [a]; used.add(a.o.x.id);
  for (const b of pts) if (!used.has(b.o.x.id) && Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) < 44) { g.push(b); used.add(b.o.x.id); }
  next.push(g.map(q => q.o)); }
 const want = new Set(next.filter(g => g.length == 1).map(g => g[0].x.id));
 for (const id in markers) if (!want.has(id)) { markers[id].remove(); delete markers[id]; }
 for (const m of groups) m.remove(); groups = [];
 for (const g of next) {
  if (g.length == 1) { const { x, v } = g[0]; let mk = markers[x.id];
   if (!mk) { const el = mkEl('mk'); el.setAttribute('aria-label', x.n); el.addEventListener('click', e => { e.stopPropagation(); openPop(x.id); }); mk = markers[x.id] = new maplibregl.Marker({ element: el }).setLngLat([x.lon, x.lat]).addTo(map); }
   const el = mk.getElement(); const q = cs[x.id], tag = q && q.fresh ? '<u>NEW</u>' : ''; el.dataset.v = v;
   if (cm) { el.classList.add('ct'); el.innerHTML = FISH + '<i>' + q.n + '</i>' + tag; el.setAttribute('aria-label', x.n + ', ' + q.n + (q.n == 1 ? ' catch' : ' catches') + (tag ? ', new' : '')); }
   else { el.innerHTML = v + tag; el.style.background = tier(v)[1]; el.style.color = inkOn(v); el.classList.toggle('on', !!lastSel && x.id == lastSel.id); }
  } else {
   const best = g[0], lat = g.reduce((t, o) => t + o.x.lat, 0) / g.length, lon = g.reduce((t, o) => t + o.x.lon, 0) / g.length;
   const el = mkEl('mk grp'); const tag = g.some(o => cs[o.x.id] && cs[o.x.id].fresh) ? '<u>NEW</u>' : '';
   if (cm) { const n = g.reduce((t, o) => t + cs[o.x.id].n, 0); el.className = 'mk ct'; el.innerHTML = FISH + '<i>' + n + '</i>' + tag; el.setAttribute('aria-label', n + ' catches at ' + g.length + ' spots, tap to zoom in'); }
   else { el.innerHTML = '<b>' + best.v + '</b><i>' + g.length + '</i>' + tag; el.style.background = tier(best.v)[1]; el.style.color = inkOn(best.v); el.setAttribute('aria-label', g.length + ' spots, best ' + best.x.n + ' ' + best.v); }
   el.addEventListener('click', e => { e.stopPropagation(); const bb = new maplibregl.LngLatBounds(); g.forEach(o => bb.extend([o.x.lon, o.x.lat])); map.fitBounds(bb, { padding: 70, maxZoom: 13 }); });
   groups.push(new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(map));
  }
 }
}
function openPop(id){ const x = byId(id), v = markers[id] ? markers[id].getElement().dataset.v : '';
 const box = document.createElement('div'); box.className = 'pop'; box.innerHTML = `<b>${esc(x.n)}</b><span>${esc(x.r)} · bite index ${esc(v)}</span>`; const q = catchStats()[id];
 if (q) box.innerHTML += '<ul>' + q.list.map(c => `<li>${esc(c.species)}${c.kg ? ' · ' + esc(+c.kg) + ' kg' : ''}${c.depth_m ? ' · ' + esc(+c.depth_m) + ' m deep' : ''} · ${ago(c.caught_at)}</li>`).join('') + '</ul>';
 const bt = document.createElement('button'), ct = mv.show == 'catch'; bt.textContent = ct ? 'See catches' : 'Open forecast'; bt.addEventListener('click', () => { if (ct) { goSpot(id, 'community'); document.querySelector('#fil [data-f=spot]').click(); } else goSpot(id, 'home'); }); box.appendChild(bt);
 if (popup) popup.remove(); popup = new maplibregl.Popup({ offset: 22, maxWidth: '260px' }).setLngLat([x.lon, x.lat]).setDOMContent(box).addTo(map); }

// ---------- navigation ----------
const VIEWS = ['home', 'map', 'forecast', 'scanner', 'log', 'community'];
function route(){ const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home'; for (const x of VIEWS) $('v-' + x).hidden = x != v; document.querySelectorAll('.bnav a').forEach(a => a.setAttribute('aria-current', a.getAttribute('href') == '#' + v ? 'page' : 'false')); if (v == 'map') { initMap(); if (map) setTimeout(() => map.resize(), 50); } }
function goSpot(id, view){ st.spot = id; save(); draw(); if (location.hash != '#' + view) location.hash = view; else scrollTo({ top: 0, behavior: 'smooth' }); }
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
$('sel').addEventListener('change', e => { st.spot = e.target.value; save(); draw(); if (map && byId(st.spot)) map.easeTo({ center: [byId(st.spot).lon, byId(st.spot).lat], zoom: Math.max(map.getZoom(), 8) }); });
$('mode').addEventListener('change', e => { st.mode = e.target.value; save(); draw(); });
$('sel').addEventListener('change', () => { if (typeof renderAll == 'function') { $('cSpot').value = st.spot; renderAll(); } });
$('rank').addEventListener('click', e => { const b = e.target.closest('button'); if (b) goSpot(b.dataset.id, 'home'); });

// ---------- phase 3: sign-in, catches, log, community, private pins (Supabase) ----------
const SPECIES = ['Giant trevally (GT)','Bluefin trevally','Other trevally','Barramundi (koral)','Yellowfin tuna','Skipjack tuna','Dogtooth tuna','Sailfish','Marlin','Mahi-mahi','Wahoo','Spanish mackerel','Barracuda','Queenfish','Amberjack','Snapper','Grouper','Mullet','Snakehead','Giant snakehead','Tilapia','Mahseer','Catfish','Rainbow trout','Threadfin','Mangrove jack','Other'];
const CFG = window.FZ_CONFIG || {};
let sb = null, user = null, profile = null, catches = [], names = {}, pins = [], pinMarkers = [], pinMode = false, pinDraft = null, photoBlob = null, cLoaded = undefined, fil = 'all';
const REDIRECT = location.origin + location.pathname;
const ago = t => { const m = Math.round((Date.now() - new Date(t).getTime()) / 6e4); return m < 60 ? Math.max(1, m) + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
const photoUrl = p => p && sb ? sb.storage.from('catch-photos').getPublicUrl(p).data.publicUrl : '';
const nm = id => names[id] || 'Angler';
const spotName = c => c.hide_spot ? 'Sri Lanka' : ((byId(c.spot) || { n: 'Unknown spot' }).n);

async function initSB(){
 $('cSp').innerHTML = SPECIES.map(x => `<option>${esc(x)}</option>`).join('');
 $('cSpot').innerHTML = SPOTS.map(x => `<option value="${x.id}">${esc(x.n)}</option>`).join('');
 if (!window.supabase || !CFG.supabaseUrl || !CFG.supabaseAnonKey) { renderAcct(); cLoaded = null; renderAll(); return; }
 sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true } });
 sb.auth.onAuthStateChange((ev, session) => { const was = user && user.id; user = session ? session.user : null; if ((user && user.id) !== was) { loadMine(); renderAcct(); renderAll(); if (cLoaded !== undefined) setTimeout(loadFeed, 0); }
  if (/[?&]code=/.test(location.search)) history.replaceState(null, '', location.pathname + (location.hash || '#scanner')); });
 const { data } = await sb.auth.getSession(); user = data.session ? data.session.user : null;
 renderAcct(); loadFeed(); loadMine();
}
function renderAcct(){
 let h;
 if (!sb) h = '<p class="note" style="margin:0">Sign-in is being set up. Catch logging opens as soon as the database is connected.</p>';
 else if (!user) h = `<b style="display:block;margin-bottom:10px">Sign in to log catches</b><div class="row"><button class="btn gbtn" type="button" data-g>Continue with Google</button></div><div class="row" style="margin-top:10px"><input type="email" data-em placeholder="Your email" autocomplete="email" aria-label="Email"><button class="btn ghost" type="button" data-ml>Email me a link</button></div><p class="note" data-am style="margin:8px 0 0"></p>`;
 else h = `<div class="row" style="justify-content:space-between"><span>Signed in as <b>${esc(profile ? profile.display_name : (user.email || 'angler'))}</b></span><span><button class="btn ghost" type="button" data-rn style="min-height:38px">Change name</button> <button class="btn ghost" type="button" data-so style="min-height:38px">Sign out</button></span></div>`;
 document.querySelectorAll('[data-acct]').forEach(el => { el.innerHTML = h; });
 $('cf').hidden = !user; $('pinbar').hidden = !user;
}
document.addEventListener('click', async e => {
 const t = e.target.closest('button'); if (!t || !sb) return;
 const box = t.closest('[data-acct]'), msg = box && box.querySelector('[data-am]');
 if (t.hasAttribute('data-g')) { const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: REDIRECT } }); if (error && msg) msg.textContent = 'Google sign-in is not set up yet. Use email for now.'; }
 if (t.hasAttribute('data-ml')) { const em = box.querySelector('[data-em]').value.trim(); if (!/^\S+@\S+\.\S+$/.test(em)) { msg.textContent = 'Type a valid email address.'; return; } t.disabled = true; msg.textContent = 'Sending…';
  const { error } = await sb.auth.signInWithOtp({ email: em, options: { emailRedirectTo: REDIRECT } }); t.disabled = false;
  msg.textContent = error ? 'Could not send: ' + error.message : 'Check your inbox and tap the link. Open it in the same browser as this app.'; }
 if (t.hasAttribute('data-so')) { await sb.auth.signOut(); }
 if (t.hasAttribute('data-rn')) { const row = t.closest('.row'); row.innerHTML = `<input data-nn maxlength="40" value="${esc(profile ? profile.display_name : '')}" aria-label="Display name"><button class="btn" type="button" data-ns>Save name</button>`; }
 if (t.hasAttribute('data-ns')) { const v = box.querySelector('[data-nn]').value.trim().slice(0, 40); if (!v) return; const { error } = await sb.from('profiles').upsert({ id: user.id, display_name: v }); if (!error) { profile = { id: user.id, display_name: v }; names[user.id] = v; } renderAcct(); renderAll(); }
});
// Hidden spots: the catches_feed view blanks the spot of other people's hidden catches on the server.
// Until that view exists in the database, never ask for the spot of those catches.
const FEED_COLS = 'id,user_id,species,kg,cm,method,water,note,photo_path,hide_spot,caught_at,created_at';
async function fetchFeed(){
 const r = await sb.from('catches_feed').select('*').order('caught_at', { ascending: false }).limit(300);
 if (!r.error || !['PGRST205', '42P01'].includes(r.error.code)) return r;
 const newest = q => q.order('caught_at', { ascending: false }).limit(300);
 let hidden = sb.from('catches').select(FEED_COLS).eq('hide_spot', true); if (user) hidden = hidden.neq('user_id', user.id);
 const open = user ? sb.from('catches').select('*').or('hide_spot.eq.false,user_id.eq.' + user.id) : sb.from('catches').select('*').eq('hide_spot', false);
 const [o, h] = await Promise.all([newest(open), newest(hidden)]);
 if (o.error || h.error) return o.error ? o : h;
 return { data: o.data.concat(h.data).sort((x, y) => new Date(y.caught_at) - new Date(x.caught_at)).slice(0, 300), error: null };
}
async function loadFeed(){
 if (!sb) return;
 const { data, error } = await fetchFeed();
 if (error) { cLoaded = false; $('feed').innerHTML = '<p class="note">Could not load catches: ' + esc(error.message) + '</p>'; return; }
 catches = data || []; cLoaded = true;
 const ids = [...new Set(catches.map(c => c.user_id).concat(user ? [user.id] : []))];
 if (ids.length) { const { data: ps } = await sb.from('profiles').select('id,display_name').in('id', ids); (ps || []).forEach(p => { names[p.id] = p.display_name; if (user && p.id == user.id) profile = p; }); }
 renderAcct(); renderAll();
}
async function loadMine(){
 pins = [];
 if (sb && user) { const { data } = await sb.from('pins').select('*').order('created_at', { ascending: false }); pins = data || [];
  if (!profile) { const { data: p } = await sb.from('profiles').select('id,display_name').eq('id', user.id).maybeSingle(); if (p) { profile = p; names[p.id] = p.display_name; renderAcct(); } } }
 drawPins(); renderAll();
}
const card = (c, own) => `<article class="card cc">${c.photo_path ? `<div class="img" style="background-image:url('${esc(photoUrl(c.photo_path))}')"></div>` : ''}<div class="b"><h3>${esc(c.species)}${c.kg ? ' · ' + esc(+c.kg) + ' kg' : ''}${c.cm ? ' · ' + esc(c.cm) + ' cm' : ''}</h3><div class="meta">${esc(spotName(c))}${c.method ? ' · ' + esc(c.method) : ''}${c.water ? ' · ' + esc(c.water.toLowerCase()) + ' water' : ''}${c.depth_m ? ' · ' + esc(+c.depth_m) + ' m deep' : ''}</div>${c.note ? `<div class="nt">${esc(c.note)}</div>` : ''}<div class="ft"><span>${esc(nm(c.user_id))} · ${ago(c.caught_at)}</span><span>${own ? `<button class="lnk" data-del="${esc(c.id)}">Delete</button>` : user ? `<button class="lnk" data-rep="${esc(c.id)}">Report</button>` : ''}</span></div></div></article>`;
function renderAll(){
 // feed
 const fe = $('feed');
 if (cLoaded === null) fe.innerHTML = '<div class="card"><p class="note" style="margin:0">The community feed opens when the database is connected.</p></div>';
 else if (cLoaded) { const L = catches.filter(c => fil == 'all' || (c.spot == st.spot && !c.hide_spot)); fe.innerHTML = L.length ? L.map(c => card(c, user && c.user_id == user.id)).join('') : '<div class="card"><p class="note" style="margin:0">' + (fil == 'spot' ? 'No catches at ' + esc(byId(st.spot).n) + ' yet.' : 'No catches yet. Log the first one.') + '</p></div>'; }
 // leaderboards
 const rec = {}; for (const c of catches) if (c.kg && (!rec[c.species] || +c.kg > +rec[c.species].kg)) rec[c.species] = c;
 const R = Object.values(rec).sort((a, b) => b.kg - a.kg).slice(0, 6);
 const cnt = {}; for (const c of catches) cnt[c.user_id] = (cnt[c.user_id] || 0) + 1; const A = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 5);
 const mk = new Date(Date.now() + TZ * 36e5).toISOString().slice(0, 7), mName = new Date(Date.now() + TZ * 36e5).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
 const G = catches.filter(c => c.kg && new Date(new Date(c.caught_at).getTime() + TZ * 36e5).toISOString().slice(0, 7) == mk && /trevally/i.test(c.species)).sort((a, b) => b.kg - a.kg).slice(0, 5);
 const li = (i, a, b, c) => `<li><i>${i}</i><div>${a}<span>${b}</span></div><em>${c}</em></li>`, empty = (a, b) => `<li><i>–</i><div>${a}<span>${b}</span></div><em></em></li>`;
 $('lb').innerHTML = cLoaded ? `<div class="card champ"><h3>${esc(mName)} GT challenge</h3><p class="note" style="margin:4px 0 0">Heaviest trevally logged this month.</p><ol>${G.length ? G.map((c, i) => li(i + 1, esc(nm(c.user_id)), esc(c.species) + ' · ' + esc(spotName(c)), esc(+c.kg) + ' kg')).join('') : empty('No entries yet', 'Log a trevally with its weight')}</ol></div>` +
  `<div class="card"><h3>Records by species</h3><ol>${R.length ? R.map((c, i) => li(i + 1, esc(c.species), esc(nm(c.user_id)) + ' · ' + esc(spotName(c)), esc(+c.kg) + ' kg')).join('') : empty('No weighed catches yet', 'Records appear here')}</ol></div>` +
  `<div class="card"><h3>Top anglers</h3><ol>${A.length ? A.map(([id, n], i) => li(i + 1, esc(nm(id)), 'catches logged', n)).join('') : empty('No anglers yet', 'Be the first')}</ol></div>` : '';
 // my log
 const M = user ? catches.filter(c => c.user_id == user.id) : [];
 const hr = c => new Date(new Date(c.caught_at).getTime() + TZ * 36e5).getUTCHours();
 const tally = (arr, f) => { const o = {}; for (const c of arr) { const k = f(c); if (k != null) o[k] = (o[k] || 0) + 1; } return Object.entries(o).sort((a, b) => b[1] - a[1]); };
 const big = M.filter(c => c.kg).sort((a, b) => b.kg - a.kg)[0], bs = tally(M, c => c.spot)[0], bh = tally(M, hr)[0];
 $('logBody').hidden = !user; $('kpis').hidden = !user;
 $('kpis').innerHTML = [[M.length, 'Catches logged'], [new Set(M.map(c => c.species)).size, 'Species'], [big ? (+big.kg) + ' kg' : '–', big ? 'Biggest: ' + big.species : 'Biggest fish'], [bs ? (byId(bs[0]) || { n: '?' }).n : '–', 'Best spot'], [bh ? String(bh[0]).padStart(2, '0') + ':00' : '–', 'Best hour']].map(x => `<div><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('');
 const bySp = tally(M, c => c.species).slice(0, 8), mx = bySp.length ? bySp[0][1] : 1;
 $('bySp').innerHTML = bySp.length ? bySp.map(([k, v]) => `<div class="r"><span>${esc(k)}</span><div class="bar"><i style="width:${v / mx * 100}%;background:var(--mint)"></i></div><em>${v}</em></div>`).join('') : '<p class="note">Log your first catch to see stats.</p>';
 const H = Array(24).fill(0); M.forEach(c => H[hr(c)]++); const hm = Math.max(1, ...H);
 $('byHr').innerHTML = H.map((v, i) => `<div title="${i}:00 · ${v}" style="height:${v / hm * 100}%"></div>`).join('');
 const pb = {}; for (const c of M) if (c.kg && (!pb[c.species] || +c.kg > +pb[c.species].kg)) pb[c.species] = c;
 $('pbs').innerHTML = Object.values(pb).length ? Object.values(pb).sort((a, b) => b.kg - a.kg).map(c => `<div class="prow"><div>${esc(c.species)}<span>${esc(spotName(c))} · ${ago(c.caught_at)}</span></div><b>${esc(+c.kg)} kg</b></div>`).join('') : '<p class="note">Add weights to your catches to track personal bests.</p>';
 $('pins').innerHTML = pins.length ? pins.map(p => `<div class="prow"><div>${esc(p.name)}<span>${esc(p.note || '')} · ${(+p.lat).toFixed(4)}, ${(+p.lon).toFixed(4)}</span></div><button data-pin="${esc(p.id)}">Delete</button></div>`).join('') : '<p class="note">No pins yet. Open the map and tap "Add private pin".</p>';
 $('myFeed').innerHTML = !user ? '<p class="note">Sign in to see your catches.</p>' : M.length ? M.map(c => card(c, true)).join('') : '<p class="note">No catches yet.</p>';
 layout();
}
// catch form
async function shrink(file){ try { const bm = await createImageBitmap(file); const k = Math.min(1, 1600 / Math.max(bm.width, bm.height)); const cv = document.createElement('canvas'); cv.width = Math.round(bm.width * k); cv.height = Math.round(bm.height * k); cv.getContext('2d').drawImage(bm, 0, 0, cv.width, cv.height); return await new Promise(r => cv.toBlob(r, 'image/jpeg', .82)); } catch (e) { return null; } }
const onPhoto = async e => { const f = e.target.files[0]; photoBlob = null; $('cPrev').hidden = true; $('cAI').hidden = true; $('cAIo').textContent = ''; if (!f) return; $('cPhN').textContent = 'Preparing photo…'; photoBlob = await shrink(f);
 if (photoBlob) { $('cPrev').src = URL.createObjectURL(photoBlob); $('cPrev').hidden = false; $('cPhN').textContent = 'Ready · ' + Math.round(photoBlob.size / 1024) + ' KB, location removed'; $('cAI').hidden = false; } else $('cPhN').textContent = 'That photo could not be read. Try a JPEG.'; e.target.value = ''; };
$('cPh').addEventListener('change', onPhoto); $('cCam').addEventListener('change', onPhoto);
$('cAI').addEventListener('click', async () => { if (!sb || !photoBlob) return; const b = $('cAI'); b.disabled = true; $('cAIo').textContent = 'Looking at the photo…';
 try { const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(photoBlob); });
  const { data, error } = await sb.functions.invoke('identify-fish', { body: { image: b64, mediaType: 'image/jpeg' } });
  if (error) { let m = 'AI identification is not available yet.'; try { const j = await error.context.json(); if (j && j.error) m = j.error; } catch (x) {} $('cAIo').textContent = m; }
  else { const sp0 = SPECIES.includes(data.species) ? data.species : 'Other'; $('cSp').value = sp0; $('cAIo').textContent = 'AI: ' + (data.common_name || sp0) + ' (' + (data.confidence || '?') + ' confidence). ' + (data.notes || '') + ' Change it if wrong.'; }
 } catch (e) { $('cAIo').textContent = 'AI identification is not available yet.'; }
 b.disabled = false; });
$('cf').addEventListener('submit', async e => { e.preventDefault(); if (!sb || !user) return; const btn = $('cSave'); btn.disabled = true; $('cMsg').textContent = 'Saving…';
 try { let photo_path = null;
  if (photoBlob) { $('cMsg').textContent = 'Uploading photo…'; const path = user.id + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg'; const { error } = await sb.storage.from('catch-photos').upload(path, photoBlob, { contentType: 'image/jpeg' }); if (error) throw error; photo_path = path; }
  const kg = parseFloat($('cKg').value), cm = parseInt($('cCm').value), de = Math.round(parseFloat($('cDe').value) * 10) / 10;
  const { error } = await sb.from('catches').insert({ spot: $('cSpot').value, species: $('cSp').value, kg: isFinite(kg) ? Math.round(kg * 10) / 10 : null, cm: isFinite(cm) ? cm : null, ...(de > 0 ? { depth_m: de } : {}), method: $('cMe').value, water: $('cWa').value, note: $('cNote').value.trim().slice(0, 400) || null, photo_path, hide_spot: $('cHide').checked });
  if (error) throw error;
  $('cf').reset(); photoBlob = null; $('cPrev').hidden = true; $('cAI').hidden = true; $('cAIo').textContent = ''; $('cPhN').textContent = 'Optional. Resized and stripped of location before upload.'; $('cSpot').value = st.spot;
  $('cMsg').textContent = 'Saved.'; await loadFeed(); location.hash = 'community';
 } catch (err) { $('cMsg').textContent = 'Could not save: ' + (err.message || 'try again'); }
 btn.disabled = false; });
// feed actions
document.addEventListener('click', async e => {
 const d = e.target.closest('[data-del],[data-rep],[data-pin]'); if (!d || !sb || !user) return;
 if (d.dataset.armed != '1') { d.dataset.armed = '1'; const t = d.textContent; d.textContent = 'Tap again'; setTimeout(() => { d.dataset.armed = ''; d.textContent = t; }, 4000); return; }
 if (d.dataset.del) { const c = catches.find(x => x.id == d.dataset.del); const { error } = await sb.from('catches').delete().eq('id', d.dataset.del); if (!error && c && c.photo_path) sb.storage.from('catch-photos').remove([c.photo_path]); loadFeed(); }
 if (d.dataset.rep) { await sb.from('reports').insert({ catch_id: d.dataset.rep }); d.textContent = 'Reported'; d.disabled = true; }
 if (d.dataset.pin) { await sb.from('pins').delete().eq('id', d.dataset.pin); loadMine(); }
});
$('fil').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; fil = b.dataset.f; document.querySelectorAll('#fil button').forEach(x => x.setAttribute('aria-pressed', x == b)); renderAll(); });
$('refresh').addEventListener('click', () => loadFeed());
// private pins on the map
function drawPins(){ if (!map) return; pinMarkers.forEach(m => m.remove()); pinMarkers = [];
 for (const p of pins) { const el = document.createElement('div'); el.className = 'pinmk'; el.title = p.name; el.addEventListener('click', ev => { ev.stopPropagation(); const box = document.createElement('div'); box.className = 'pop'; box.innerHTML = `<b>${esc(p.name)}</b><span>${esc(p.note || 'Private pin')}</span>`; if (popup) popup.remove(); popup = new maplibregl.Popup({ offset: 14 }).setLngLat([p.lon, p.lat]).setDOMContent(box).addTo(map); });
  pinMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map)); } }
function setPinMode(on){ pinMode = on; $('map').classList.toggle('pinning', on); $('pinBtn').textContent = on ? 'Cancel' : '+ Add private pin'; $('pinHint').textContent = on ? 'Tap the map where you want the pin.' : 'Only you can see your pins.'; if (!on) { $('pinF').hidden = true; pinDraft = null; } }
function onMapClick(e){ if (!pinMode) { depthPop(e); return; } pinDraft = { lat: +e.lngLat.lat.toFixed(5), lon: +e.lngLat.lng.toFixed(5) }; $('pinF').hidden = false; $('pinHint').textContent = 'Pin at ' + pinDraft.lat + ', ' + pinDraft.lon + '. Name it and save.'; $('pName').focus(); }
$('pinBtn').addEventListener('click', () => setPinMode(!pinMode));
$('pCancel').addEventListener('click', () => setPinMode(false));
$('pinHere').addEventListener('click', () => { if (!navigator.geolocation) { $('pinHint').textContent = 'This browser cannot share your location.'; return; } $('pinHint').textContent = 'Finding your location…';
 navigator.geolocation.getCurrentPosition(p => { pinDraft = { lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5) }; pinMode = true; $('pinF').hidden = false; $('pinHint').textContent = 'Pin at your location (' + pinDraft.lat + ', ' + pinDraft.lon + '). Name it and save.'; if (map) map.easeTo({ center: [pinDraft.lon, pinDraft.lat], zoom: 12 }); $('pName').focus(); },
  () => { $('pinHint').textContent = 'Location not allowed. Tap the map instead.'; }, { enableHighAccuracy: true, timeout: 15000 }); });
$('pinF').addEventListener('submit', async e => { e.preventDefault(); if (!sb || !user || !pinDraft) return; const { error } = await sb.from('pins').insert({ name: $('pName').value.trim().slice(0, 40), note: $('pNote').value.trim().slice(0, 120) || null, lat: pinDraft.lat, lon: pinDraft.lon });
 if (error) { $('pinHint').textContent = 'Could not save the pin: ' + error.message; return; } $('pinF').reset(); setPinMode(false); $('pinHint').textContent = 'Pin saved. Only you can see it.'; loadMine(); });

// ---------- start ----------
WX = store.get(CACHE_KEY);
applyBase(); applyDepth(); setShow();
draw(); route(); ensureWX(); initSB();
setInterval(() => { ensureWX(); draw(); }, 5 * 60e3);
addEventListener('online', () => ensureWX());
document.addEventListener('visibilitychange', () => { if (!document.hidden) { ensureWX(); draw(); } });
if ('serviceWorker' in navigator) { const had = !!navigator.serviceWorker.controller; let done = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !done) { done = true; location.reload(); } }); navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {}); }
})();
