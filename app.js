// FishZone – phase 1 + 2: live weather (Open-Meteo), bite index, forecast, map.
'use strict';
(() => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const TZ = 5.5, R = Math.PI / 180, TZNAME = 'Asia/Colombo';
const CACHE_KEY = 'fz_wx_v1', MAX_AGE = 30 * 60e3;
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
   '&current=wave_height,sea_surface_temperature&hourly=wave_height&forecast_days=3&timezone=' + encodeURIComponent(TZNAME);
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
 const fb = Object.assign({ live: false }, s.c), d = WX && WX.spots[s.id];
 if (!d || !d.f || !d.f.hourly) return fb;
 const H = d.f.hourly, i = H.time.indexOf(key); if (i < 0) return fb;
 const num = (a, j) => (a && typeof a[j] == 'number') ? a[j] : null;
 let rain = 0; for (let j = Math.max(0, i - 71); j <= i; j++) rain += num(H.precipitation, j) || 0;
 const p0 = num(H.pressure_msl, i), p3 = num(H.pressure_msl, i - 3), dp = (p0 != null && p3 != null) ? p0 - p3 : 0;
 let v = fb.v;
 if (s.k == 'sea' && d.m && d.m.hourly) { const j = d.m.hourly.time.indexOf(key), wv = j >= 0 ? num(d.m.hourly.wave_height, j) : null; if (wv != null) v = wv; }
 const w = num(H.wind_speed_10m, i);
 return { live: true, w: w != null ? Math.round(w) : fb.w, g: num(H.wind_gusts_10m, i), v: Math.round(v * 10) / 10, r: Math.round(rain), p: dp <= -1 ? -1 : dp >= 1 ? 1 : 0, t: num(H.temperature_2m, i), code: num(H.weather_code, i), pp: num(H.precipitation_probability, i), pr: p0 };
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
 const ts = timeS(h, sn), ss = seasonS(s, ctx.m), tm = td.m(h);
 const cls = md == 'lagoon' ? ({ 1: .9, .75: 1, .4: .7 })[cl.s] : md == 'gt' ? ({ 1: 1, .75: .6, .4: .2 })[cl.s] : cl.s;
 const V = {
  Wind: [wS(c.w), c.w + ' km/h' + (c.g ? ', gusts ' + Math.round(c.g) : '') + ' · ' + (c.w < 3 ? 'flat calm' : c.w <= 20 ? 'comfortable' : c.w <= 30 ? 'getting rough' : 'too windy')],
  Waves: [vS(c.v), c.v.toFixed(1) + ' m · ' + (c.v <= 1 ? 'calm sea' : c.v <= 2 ? 'choppy' : 'big swell')],
  Water: [cls, cl.l + ' · ' + c.r + ' mm rain in 72 h'],
  Pressure: [pS(c.p), c.p < 0 ? 'Falling · fish often feed before a front' : c.p > 0 ? 'Rising · bites can slow after a front' : 'Steady'],
  Time: [ts, ts == 1 ? (Math.abs(h - sn.rise) < Math.abs(h - sn.set) ? 'Dawn window' : 'Dusk window') : (h < sn.rise || h > sn.set) ? 'Night' : 'Bright midday'],
  Tide: [.5 + .5 * tm, tm > .6 ? 'Moving tide (estimate)' : 'Near slack tide (estimate)'],
  Moon: [.6 + .4 * Math.abs(Math.cos(2 * Math.PI * mo.a)), mo.nm + ' · ' + Math.round(mo.ill * 100) + '% lit'],
  Season: [ss, s.co == 'i' ? 'Fishable all year' : ss == 1 ? 'Calm season on this coast' : ss < .5 ? 'Monsoon side · rough season' : 'Between seasons']
 };
 const W = BASE[s.k], mul = MUL[md] || {}; let sum = 0;
 const P = Object.keys(W).map(n => { const w = W[n] * (mul[n] || 1); sum += w; return { n, v: V[n][0], w, t: V[n][1] }; });
 const tot = Math.round(100 * Math.pow(P.reduce((a, p) => a + p.v * p.w, 0) / sum, 1.6));
 return { tot, P, cl, sn, td };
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
function drawBait(s, r, ctx){ const g = st.mode != 'all' ? st.mode : s.t[0], B = BAIT[g], h = ctx.h, ts = timeS(h, r.sn), mv = s.k != 'lake' ? r.td.m(h) : 0, L = r.cl.s >= .75 ? B.clear : B.murky;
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
 $('mode').value = st.mode; fillSel(); $('sel').value = s.id; $('eyeSpot').textContent = s.n;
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
 const hi = s.k != 'lake' ? [r.td.hi, r.td.hi + 12.42].filter(x => x < 24).map(fmt)[0] : null;
 $('stats').innerHTML = [[nw.txt, 'Next best window'], [fmt(r.sn.rise) + ' / ' + fmt(r.sn.set), 'Sunrise / sunset'], hi ? [hi, 'High tide (est.)'] : [ctx.mo.nm, 'Moon']].map(x => `<div><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('');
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
 map.on('load', () => { styled = true; draw(); const at = document.querySelector('#map .maplibregl-ctrl-attrib'); if (at) at.classList.remove('maplibregl-compact-show'); });
 map.on('error', () => { if (!styled && !fellBack) { fellBack = true; map.setStyle('https://tiles.openfreemap.org/styles/liberty'); } });
 map.on('moveend', layout);
 } catch (e) { map = null; $('map').innerHTML = '<p class="note" style="padding:20px">This device or browser cannot show the map (WebGL is off or not supported). The spot list below still works.</p>'; }
}
let lastRK = [], lastSel = null, groups = [];
function mkEl(cls){ const el = document.createElement('button'); el.type = 'button'; el.className = cls; return el; }
function drawMarkers(rk, s){ lastRK = rk; lastSel = s; layout(); }
// Spots closer than ~44 px on screen are grouped into one marker; tap it to zoom in.
function layout(){
 if (!map || !lastRK.length) return;
 const pts = lastRK.map(o => ({ o, p: map.project([o.x.lon, o.x.lat]) })), used = new Set(), next = [];
 for (const a of pts) { if (used.has(a.o.x.id)) continue; const g = [a]; used.add(a.o.x.id);
  for (const b of pts) if (!used.has(b.o.x.id) && Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) < 44) { g.push(b); used.add(b.o.x.id); }
  next.push(g.map(q => q.o)); }
 const want = new Set(next.filter(g => g.length == 1).map(g => g[0].x.id));
 for (const id in markers) if (!want.has(id)) { markers[id].remove(); delete markers[id]; }
 for (const m of groups) m.remove(); groups = [];
 for (const g of next) {
  if (g.length == 1) { const { x, v } = g[0]; let mk = markers[x.id];
   if (!mk) { const el = mkEl('mk'); el.setAttribute('aria-label', x.n); el.addEventListener('click', e => { e.stopPropagation(); openPop(x.id); }); mk = markers[x.id] = new maplibregl.Marker({ element: el }).setLngLat([x.lon, x.lat]).addTo(map); }
   const el = mk.getElement(); el.textContent = v; el.style.background = tier(v)[1]; el.style.color = inkOn(v); el.classList.toggle('on', lastSel && x.id == lastSel.id); el.dataset.v = v;
  } else {
   const best = g[0], lat = g.reduce((t, o) => t + o.x.lat, 0) / g.length, lon = g.reduce((t, o) => t + o.x.lon, 0) / g.length;
   const el = mkEl('mk grp'); el.innerHTML = '<b>' + best.v + '</b><i>' + g.length + '</i>'; el.style.background = tier(best.v)[1]; el.style.color = inkOn(best.v);
   el.setAttribute('aria-label', g.length + ' spots, best ' + best.x.n + ' ' + best.v);
   el.addEventListener('click', e => { e.stopPropagation(); const bb = new maplibregl.LngLatBounds(); g.forEach(o => bb.extend([o.x.lon, o.x.lat])); map.fitBounds(bb, { padding: 70, maxZoom: 13 }); });
   groups.push(new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(map));
  }
 }
}
function openPop(id){ const x = byId(id), v = markers[id] ? markers[id].getElement().dataset.v : '';
 const box = document.createElement('div'); box.className = 'pop'; box.innerHTML = `<b>${esc(x.n)}</b><span>${esc(x.r)} · bite index ${esc(v)}</span>`; const bt = document.createElement('button'); bt.textContent = 'Open forecast'; bt.addEventListener('click', () => goSpot(id, 'home')); box.appendChild(bt);
 if (popup) popup.remove(); popup = new maplibregl.Popup({ offset: 22, maxWidth: '260px' }).setLngLat([x.lon, x.lat]).setDOMContent(box).addTo(map); }

// ---------- navigation ----------
const VIEWS = ['home', 'map', 'forecast', 'scanner', 'log', 'community'];
function route(){ const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home'; for (const x of VIEWS) $('v-' + x).hidden = x != v; document.querySelectorAll('.bnav a').forEach(a => a.setAttribute('aria-current', a.getAttribute('href') == '#' + v ? 'page' : 'false')); if (v == 'map') { initMap(); if (map) setTimeout(() => map.resize(), 50); } }
function goSpot(id, view){ st.spot = id; save(); draw(); if (location.hash != '#' + view) location.hash = view; else scrollTo({ top: 0, behavior: 'smooth' }); }
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
$('sel').addEventListener('change', e => { st.spot = e.target.value; save(); draw(); if (map && byId(st.spot)) map.easeTo({ center: [byId(st.spot).lon, byId(st.spot).lat], zoom: Math.max(map.getZoom(), 8) }); });
$('mode').addEventListener('change', e => { st.mode = e.target.value; save(); draw(); });
$('rank').addEventListener('click', e => { const b = e.target.closest('button'); if (b) goSpot(b.dataset.id, 'home'); });

// ---------- start ----------
WX = store.get(CACHE_KEY);
draw(); route(); ensureWX();
setInterval(() => { ensureWX(); draw(); }, 5 * 60e3);
addEventListener('online', () => ensureWX());
document.addEventListener('visibilitychange', () => { if (!document.hidden) { ensureWX(); draw(); } });
if ('serviceWorker' in navigator) { const had = !!navigator.serviceWorker.controller; let done = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !done) { done = true; location.reload(); } }); navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {}); }
})();
