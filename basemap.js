/* basemap.js — خلفية اللوحة: صورة فضائية مرفوعة + طبقة صور فضائية حيّة (حيث يسمح المتصفح بتحميلها)
   الصورة تُرسم بإحداثيات العالم (متر)، وتُخفَّف (تقليل تشبّع + رفع إضاءة) ليبقى التركيز على المخطط. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Basemap = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TILE_URL = (z, x, y) => 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + z + '/' + y + '/' + x;
  const MAXZ = 18, MINZ = 2, MAX_TILES = 140, CACHE_MAX = 500;
  const BM = { available: false, tainted: false, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics', onUpdate: null, TILE_URL };
  const FILTER_OK = (() => { try { return typeof document !== 'undefined' && 'filter' in document.createElement('canvas').getContext('2d'); } catch (e) { return false; } })();

  /* ---------- البلاطات ---------- */
  const cache = new Map(); let seq = 0, okCount = 0, failCount = 0;
  function trim() {
    if (cache.size <= CACHE_MAX) return;
    const arr = Array.from(cache.entries()).sort((a, b) => a[1].used - b[1].used);
    for (let i = 0; i < arr.length - CACHE_MAX * 0.8; i++) cache.delete(arr[i][0]);
  }
  function load(t, url, anon) {
    const im = new Image(); if (anon) im.crossOrigin = 'anonymous';
    im.onload = () => { t.img = im; t.ok = true; t.tainted = !anon; if (!anon) BM.tainted = true; okCount++; BM.available = true; t.done && t.done(); if (BM.onUpdate) BM.onUpdate(); };
    im.onerror = () => {
      if (anon) return load(t, url, false);        // قد يمنع الخادم CORS: نعرضها بلا تصدير
      t.fail = true; failCount++; t.done && t.done(); if (BM.onUpdate) BM.onUpdate();
    };
    im.src = url;
  }
  function tile(z, x, y) {
    const key = z + '/' + x + '/' + y; let t = cache.get(key);
    if (t) { t.used = ++seq; return t; }
    t = { img: null, ok: false, fail: false, tainted: false, used: ++seq, done: null };
    cache.set(key, t); trim(); load(t, TILE_URL(z, x, y), true);
    return t;
  }
  const lon2x = (lon, n) => (lon + 180) / 360 * n;
  const lat2y = (lat, n) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n; };
  const x2lon = (x, n) => x / n * 360 - 180;
  const y2lat = (y, n) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;

  // البلاطات اللازمة لمشهد (w×h بكسل CSS) وإسقاط tp={fwd,inv}
  function tilesFor(w, h, v, tp) {
    const cs = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(d => tp.inv(v.cx + d[0] / v.k, v.cy - d[1] / v.k));
    let lonA = Infinity, lonB = -Infinity, latA = Infinity, latB = -Infinity;
    for (const c of cs) { lonA = Math.min(lonA, c[0]); lonB = Math.max(lonB, c[0]); latA = Math.min(latA, c[1]); latB = Math.max(latB, c[1]); }
    latA = Math.max(-84, latA); latB = Math.min(84, latB);
    const mid = (latA + latB) / 2;
    let z = Math.ceil(Math.log2(156543.03 * Math.cos(mid * Math.PI / 180) * v.k) - 0.35);
    z = Math.max(MINZ, Math.min(MAXZ, z));
    let list;
    for (;;) {
      const n = Math.pow(2, z), x0 = Math.floor(lon2x(lonA, n)), x1 = Math.floor(lon2x(lonB, n)), y0 = Math.floor(lat2y(latB, n)), y1 = Math.floor(lat2y(latA, n));
      list = [];
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (x >= 0 && x < n && y >= 0 && y < n) list.push({ x, y, z });
      if (list.length <= MAX_TILES || z <= MINZ) break;
      z--;
    }
    return { z, list };
  }
  function drawTiles(og, w, h, v, tp, clip) {
    const T = tilesFor(w, h, v, tp), n = Math.pow(2, T.z);
    const sx = x => w / 2 + (x - v.cx) * v.k, sy = y => h / 2 - (y - v.cy) * v.k;
    let any = false, bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const t of T.list) {
      const nw = tp.fwd(x2lon(t.x, n), y2lat(t.y, n)), se = tp.fwd(x2lon(t.x + 1, n), y2lat(t.y + 1, n));
      const X0 = sx(nw[0]), Y0 = sy(nw[1]), X1 = sx(se[0]), Y1 = sy(se[1]);
      if (X1 < -2 || X0 > w + 2 || Y1 < -2 || Y0 > h + 2) continue;
      const rec = tile(t.z, t.x, t.y);
      let drew = false;
      if (rec.ok) { og.drawImage(rec.img, X0, Y0, X1 - X0 + 0.6, Y1 - Y0 + 0.6); drew = true; }
      else {   // بلاطة أقل دقة محمّلة سابقًا تسدّ المكان إلى أن تصل البلاطة الأدق
        for (let d = 1; d <= 3 && !drew && t.z - d >= 0; d++) {
          const p = cache.get((t.z - d) + '/' + (t.x >> d) + '/' + (t.y >> d));
          if (p && p.ok) {
            const m = 1 << d, ux = (t.x % m) / m, uy = (t.y % m) / m, iw = p.img.naturalWidth || 256, ih = p.img.naturalHeight || 256;
            og.drawImage(p.img, ux * iw, uy * ih, iw / m, ih / m, X0, Y0, X1 - X0 + 0.6, Y1 - Y0 + 0.6); drew = true;
          }
        }
      }
      if (drew) { any = true; bx0 = Math.min(bx0, X0); by0 = Math.min(by0, Y0); bx1 = Math.max(bx1, X1); by1 = Math.max(by1, Y1); }
    }
    if (any) clip.rect(bx0, by0, bx1 - bx0, by1 - by0);
    return any;
  }
  // يحمّل بلاطات مشهد ما ويعيد وعدًا عند اكتمالها (للتصدير)
  BM.prefetch = function (w, h, v, tp, timeout) {
    const T = tilesFor(w, h, v, tp), pending = [];
    for (const t of T.list) { const r = tile(t.z, t.x, t.y); if (!r.ok && !r.fail) pending.push(new Promise(res => { const old = r.done; r.done = () => { if (old) old(); res(); }; })); }
    if (!pending.length) return Promise.resolve();
    return Promise.race([Promise.all(pending), new Promise(res => setTimeout(res, timeout || 8000))]);
  };
  // اختبار توفر الصور: داخل صفحات المنصة تُحجب الصور الخارجية فيفشل التحميل
  BM.probe = function () {
    return new Promise(res => {
      if (typeof Image === 'undefined') return res(false);
      const im = new Image(), timer = setTimeout(() => res(false), 5000);
      im.onload = () => { clearTimeout(timer); BM.available = true; res(true); };
      im.onerror = () => { clearTimeout(timer); res(false); };
      im.src = TILE_URL(1, 1, 0);
    });
  };
  BM.stats = () => ({ ok: okCount, fail: failCount });

  /* ---------- الصورة المرفوعة ---------- */
  function drawImg(og, w, h, v, im, clip) {
    const k = v.k, cx = w / 2 + (im.x - v.cx) * k, cy = h / 2 - (im.y - v.cy) * k;
    const nw = im.el.naturalWidth || im.el.width, nh = im.el.naturalHeight || im.el.height;
    og.save(); og.translate(cx, cy); og.rotate(-im.rot); og.scale(im.w * k / nw, im.h * k / nh);
    og.drawImage(im.el, -nw / 2, -nh / 2); og.restore();
    const c = Math.cos(-im.rot), s = Math.sin(-im.rot), hw = im.w * k / 2, hh = im.h * k / 2;
    [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].forEach((p, i) => { const X = cx + p[0] * c - p[1] * s, Y = cy + p[0] * s + p[1] * c; if (i) clip.lineTo(X, Y); else clip.moveTo(X, Y); });
    clip.closePath();
  }

  /* ---------- الرسم مع التخفيف ---------- */
  let scratch = null;
  // o: {img: {el,x,y,w,h,rot}|null, tiles: {fwd,inv}|null, fade: 0..1}. يعيد true إن رُسم شيء.
  BM.draw = function (g, w, h, ratio, v, o) {
    const hasImg = !!(o.img && o.img.el), hasTiles = !!o.tiles;
    if (!hasImg && !hasTiles) return false;
    const W = Math.round(w * ratio), H = Math.round(h * ratio);
    if (!scratch) scratch = document.createElement('canvas');
    if (scratch.width !== W || scratch.height !== H) { scratch.width = W; scratch.height = H; }
    const og = scratch.getContext('2d');
    og.setTransform(1, 0, 0, 1, 0, 0); og.globalCompositeOperation = 'source-over'; og.globalAlpha = 1; og.filter = 'none'; og.clearRect(0, 0, W, H);
    og.setTransform(ratio, 0, 0, ratio, 0, 0);
    const clip = new Path2D(); let painted = false;
    if (hasTiles) painted = drawTiles(og, w, h, v, o.tiles, clip) || painted;
    if (hasImg) { drawImg(og, w, h, v, o.img, clip); painted = true; }
    if (!painted) return false;
    const t = Math.max(0, Math.min(1, o.fade || 0));
    if (t > 0 && !FILTER_OK) {   // متصفح بلا ctx.filter: تقليل التشبع بدمج «saturation» داخل مساحة الصورة فقط
      og.save(); og.clip(clip); og.globalCompositeOperation = 'saturation'; og.fillStyle = 'rgba(128,128,128,' + (0.88 * t).toFixed(3) + ')'; og.fillRect(0, 0, w, h); og.restore();
    }
    if (t > 0) { og.setTransform(1, 0, 0, 1, 0, 0); og.globalCompositeOperation = 'source-atop'; og.fillStyle = 'rgba(255,255,255,' + (0.8 * t).toFixed(3) + ')'; og.fillRect(0, 0, W, H); }
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
    if (t > 0 && FILTER_OK) g.filter = 'saturate(' + (1 - 0.88 * t).toFixed(3) + ')';
    g.drawImage(scratch, 0, 0);
    g.restore();
    return true;
  };

  // يضع صورة أولية: تغطي المستطيل المحدد بهامش، مع الحفاظ على نسبة أبعاد الصورة
  BM.place = function (el, box, margin) {
    const nw = el.naturalWidth || el.width, nh = el.naturalHeight || el.height, asp = nw / nh;
    const bw = Math.max(box.w, 50), bh = Math.max(box.h, 50), m = margin || 1.3;
    let w = Math.max(bw * m, bh * m * asp); const hgt = w / asp;
    return { el, x: box.cx, y: box.cy, w, h: hgt, rot: 0, name: '' };
  };

  return BM;
});
