'use strict';
// Draws the depth zones as map tiles, cut exactly along the coastline (water shapes from the OpenFreeMap / OpenStreetMap tiles).
// The GEBCO grid is about 450 m, so without this cut the colour spills onto land.
const DepthTiles = (() => {
 const BOX = [78.51, 5.01, 82.99, 10.49]; // area covered by depth.json
 let colors = [], data = null, tpl = null; const water = new Map();
 const mx = lon => (lon + 180) / 360, my = lat => { const s = Math.sin(lat * Math.PI / 180); return .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
 const prep = ring => { const p = new Float64Array(ring.length * 2); let a = 9, b = 9, c = -9, d = -9; ring.forEach((q, i) => { const x = p[i * 2] = mx(q[0]), y = p[i * 2 + 1] = my(q[1]); if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }); return { p, bb: [a, b, c, d] }; };
 function load(){ return data || (data = fetch(new URL('depth.json', location.href.split('#')[0])).then(r => { if (!r.ok) throw Error('depth ' + r.status); return r.json(); }).then(j => { const bands = [], lines = [];
   for (const f of j.features) { const g = f.geometry.coordinates; if ('a' in f.properties) bands.push({ a: f.properties.a, b: f.properties.b, polys: g.map(poly => { const r = poly.map(prep); return { r, bb: r[0].bb }; }) }); else for (const l of g) lines.push(prep(l)); }
   return { bands, lines, json: j }; }).catch(e => { data = null; throw e; })); }
 // Minimal vector tile reader: only the "water" layer.
 function readWater(buf){ const B = new Uint8Array(buf), td = new TextDecoder();
  const V = o => { let r = 0, m = 1, b; do { b = B[o.i++]; r += (b & 127) * m; m *= 128; } while (b > 127); return r; };
  const each = (s, e, fn) => { const o = { i: s }; while (o.i < e) { const k = V(o), t = k & 7, n = k >>> 3; if (t == 2) { const l = V(o); fn(n, o.i, o.i + l); o.i += l; } else if (t == 0) fn(n, V(o)); else if (t == 5) o.i += 4; else if (t == 1) o.i += 8; else throw Error('tile'); } };
  const nums = (s, e) => { const o = { i: s }, a = []; while (o.i < e) a.push(V(o)); return a; }, out = [];
  each(0, B.length, (n, s, e) => { if (n != 3) return; let name = '', ext = 4096; const keys = [], vals = [], feats = [];
   each(s, e, (m, x, y) => { if (m == 1) name = td.decode(B.subarray(x, y)); else if (m == 2) feats.push([x, y]); else if (m == 3) keys.push(td.decode(B.subarray(x, y))); else if (m == 4) { let v = null; each(x, y, (k, c, d) => { if (k == 1) v = td.decode(B.subarray(c, d)); }); vals.push(v); } else if (m == 5) ext = x; });
   if (name != 'water') return;
   for (const [x, y] of feats) { let type = 0, tags = [], g = []; each(x, y, (k, c, d) => { if (k == 3) type = c; else if (k == 2) tags = nums(c, d); else if (k == 4) g = nums(c, d); }); if (type != 3) continue;
    let cls = ''; for (let i = 0; i < tags.length; i += 2) if (keys[tags[i]] == 'class') cls = vals[tags[i + 1]];
    const rings = []; let r, px = 0, py = 0, i = 0; const z = v => v % 2 ? -(v + 1) / 2 : v / 2;
    while (i < g.length) { const c = g[i] & 7, n = g[i++] >>> 3; if (c == 7) continue; for (let k = 0; k < n; k++) { px += z(g[i++]); py += z(g[i++]); if (c == 1) rings.push(r = []); r.push(px / ext, py / ext); } }
    out.push({ cls, rings }); } });
  return out; }
 function getWater(z, x, y){ const k = z + '/' + x + '/' + y; if (water.has(k)) return water.get(k);
  if (!tpl) tpl = fetch('https://tiles.openfreemap.org/planet').then(r => r.json()).then(j => j.tiles[0]).catch(e => { tpl = null; throw e; });
  const p = tpl.then(t => fetch(t.replace('{z}', z).replace('{x}', x).replace('{y}', y))).then(r => { if (r.status == 204 || r.status == 404) return new ArrayBuffer(0); if (!r.ok) throw Error('water ' + r.status); return r.arrayBuffer(); }).then(readWater).catch(e => { water.delete(k); throw e; });
  water.set(k, p); if (water.size > 80) water.delete(water.keys().next().value); return p; }
 const cv = S => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
 async function draw(z, x, y, S = 512){
  const n = 2 ** z, wz = Math.min(z - 1, 14), sh = z - wz, wx = x >> sh, wy = y >> sh;
  const [D, W] = await Promise.all([load(), getWater(wz, wx, wy).catch(() => null)]);
  const k = n * S, ox = x * S, oy = y * S, hit = b => b[2] * n >= x && b[0] * n <= x + 1 && b[3] * n >= y && b[1] * n <= y + 1;
  const path = (g, p, close) => { let lx = 1e9, ly = 1e9; const N = p.length; for (let i = 0; i < N; i += 2) { const X = p[i] * k - ox, Y = p[i + 1] * k - oy; if (!i) g.moveTo(X, Y); else if (i == N - 2 || Math.abs(X - lx) + Math.abs(Y - ly) > .7) g.lineTo(X, Y); else continue; lx = X; ly = Y; } if (close) g.closePath(); };
  // The water shape is drawn on its own canvas first: an empty shape must erase everything (inland tiles have no sea).
  const mask = (g, ok) => { const c = cv(S), m = c.getContext('2d'), f = 2 ** sh, dx = (x - wx * f) * S, dy = (y - wy * f) * S; m.beginPath(); for (const w of W) if (ok(w.cls)) for (const r of w.rings) { for (let i = 0; i < r.length; i += 2) { const X = r[i] * f * S - dx, Y = r[i + 1] * f * S - dy; i ? m.lineTo(X, Y) : m.moveTo(X, Y); } m.closePath(); } m.fill('nonzero'); g.globalCompositeOperation = 'destination-in'; g.drawImage(c, 0, 0); g.globalCompositeOperation = 'source-over'; };
  const top = cv(S), g = top.getContext('2d');
  D.bands.forEach((b, i) => { g.fillStyle = colors[i]; g.beginPath(); for (const q of b.polys) if (hit(q.bb)) for (const r of q.r) path(g, r.p, true); g.fill('evenodd'); });
  g.strokeStyle = '#eafcff'; g.globalAlpha = z > 10 ? .6 : z > 8 ? .4 : .2; g.lineWidth = (z > 11 ? 1.2 : .8) * S / 256; g.lineJoin = 'round'; g.beginPath(); for (const l of D.lines) if (hit(l.bb)) path(g, l.p); g.stroke(); g.globalAlpha = 1;
  if (!W) return top; // no coastline available: show the depths uncut
  mask(g, c => c != 'swimming_pool');
  // Sea between the real coast and the first depth cell gets the shallowest colour, so no dark gap shows.
  const out = cv(S), h = out.getContext('2d'), X = v => mx(v) * k - ox, Y = v => my(v) * k - oy; h.fillStyle = colors[0]; h.fillRect(X(BOX[0]), Y(BOX[3]), X(BOX[2]) - X(BOX[0]), Y(BOX[1]) - Y(BOX[3])); mask(h, c => c == 'ocean' || c == 'dock'); h.drawImage(top, 0, 0); return out; }
 // Depth zone at a point: { a, b }, or null where there is no depth data.
 async function at(lon, lat){ const D = await load(), x = mx(lon), y = my(lat);
  const inside = p => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > y) != (p[j + 1] > y) && x < (p[j] - p[i]) * (y - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; };
  for (const b of D.bands) for (const q of b.polys) { const o = q.bb; if (x < o[0] || x > o[2] || y < o[1] || y > o[3]) continue; if (q.r.reduce((c, r) => c != inside(r.p), false)) return { a: b.a, b: b.b }; } return null; }
 return { draw, at, load, readWater, setColors(c){ colors = c; },
  // MapLibre protocol handler: fzdepth://z/x/y
  async protocol(p){ const [z, x, y] = p.url.split('://')[1].split('/').map(Number), c = await draw(z, x, y); const b = await new Promise(r => c.toBlob(r, 'image/png')); return { data: await b.arrayBuffer() }; } };
})();
