/* app.js — واجهة «تقسيم الأراضي واختبار أثر الكود العمراني» */
(function () {
  'use strict';
  const E = window.Planner, IO = window.PlanIO, BM = window.Basemap, I18N = window.I18N, T = I18N.T, Env = window.Env;
  const $ = s => document.querySelector(s), $$ = s => Array.from(document.querySelectorAll(s));
  const fmt = (n, d = 0) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const val = name => { const el = document.querySelector('input[name="' + name + '"]:checked'); return el ? el.value : ''; };
  const CATS = ['a', 'b', 'c', 'i', 's'];
  // وحدة المساحة: فدان (مصر) أو هكتار
  const unitM2 = () => st.unit === 'ha' ? 10000 : E.FEDDAN;
  const inUnit = m2 => m2 / unitM2();
  const unitWord = () => st.unit === 'ha' ? T('هكتار') : T('فدان');
  const catName = c => ({ a: T('مختلط على الطريق A'), b: T('مختلط على الطريق B (ترام)'), c: T('مختلط على الشارع C'), i: T('سكني داخل المديول'), s: T('مركز خدمات') })[c];
  const RESTAT = new Set(['fA', 'fB', 'fC', 'fI', 'fS', 'comFloors', 'aptArea', 'hh', 'cars', 'parkM2']);

  /* ---------- الحالة ---------- */
  const SAMPLE = [[-2100, -1500], [600, -1700], [2150, -1200], [2400, 400], [1300, 1500], [-600, 1700], [-2150, 900], [-2500, -400]];   // نحو 13 كم² يظهر فيها تدرج A وB وC
  const CAIRO = { lon: 31.2357, lat: 30.0444 };
  const st = {
    poly: SAMPLE.map(p => p.slice()), geo: null, sample: true, hideRes: false,
    drawing: false, draft: [], backup: null, cursor: null,
    res: null, err: null, paths: null, labels: [], cands: [], dl: null,
    view: { cx: 0, cy: 0, k: 1 },
    anchor: IO.makeProjection(CAIRO.lon, CAIRO.lat),
    bg: null, fadeUser: null, adjust: false, tilesOn: false, pendingOverlay: null,
    colorMode: 'use', custom: {}, hover: null,
    unit: 'fed', unitUser: false, sheet: 'half',
    env: { rose: null, raw: null, rawKey: '', scan: null, manualLoc: false, applied: null }
  };
  const F = {};
  $$('input[data-k]').forEach(i => { F[i.dataset.k] = i; });
  const cv = $('#cv'), stage = $('#stage'), ctx = cv.getContext('2d');
  const cvs = [cv];
  let W = 100, H = 100, DPR = 1, colors = {};

  /* ---------- ألوان من متغيرات CSS ---------- */
  function readColors() {
    const cs = getComputedStyle(document.documentElement), g = n => cs.getPropertyValue(n).trim();
    colors = {
      bg: g('--c-bg'), grid: g('--c-grid'), ring: g('--c-ring'), street: g('--c-street'), path: g('--c-path'), park: g('--c-park'),
      plot: g('--c-plot'), plotline: g('--c-plotline'), res: g('--c-res'), mix: g('--c-mix'), srv: g('--c-srv'), bline: g('--c-bline'),
      green: g('--c-green'), court: g('--c-court'), tree: g('--c-tree'), site: g('--c-site'), text: g('--c-text'), mid: g('--c-mid'),
      a: g('--c-a'), b: g('--c-b'), c: g('--c-c'), tram: g('--c-tram')
    };
    Object.assign(colors, st.custom);
  }
  const RAMP = [[250, 236, 176], [243, 170, 80], [214, 98, 40], [150, 36, 28]];
  function heightColor(f) {
    const t = Math.max(0, Math.min(1, (f - 2) / 14)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(t)), u = t - i;
    const c = RAMP[i].map((v, j) => Math.round(v + (RAMP[i + 1][j] - v) * u));
    return 'rgb(' + c.join(',') + ')';
  }
  function netOpts() { return st.res ? st.res.opts : E.defaultsFor(); }
  function floorsOf(cat) { const o = netOpts(); return { a: o.fA, b: o.fB, c: o.fC, i: o.fI, s: o.fS }[cat]; }
  function catColor(cat, res) {
    if (st.colorMode === 'height' && (res || st.res)) return heightColor(floorsOf(cat));
    return cat === 's' ? colors.srv : (cat === 'i' ? colors.res : colors.mix);
  }

  /* ---------- الخيارات ---------- */
  function readOpts() {
    const o = {};
    for (const k in F) { const v = parseFloat(F[k].value); if (isFinite(v)) o[k] = v; }
    o.srvOn = $('#srv-on').checked ? 1 : 0;
    o.parkOn = $('#park-on').checked ? 1 : 0;
    o.angle = $('#angle-auto').checked ? null : parseFloat($('#f-angle').value);
    return o;
  }
  function applyDefaults() {
    const d = E.defaultsFor();
    Object.keys(d).filter(k => F[k]).forEach(k => { F[k].value = d[k]; F[k].closest('.fld').classList.remove('bad'); });
  }

  /* ---------- أدوات المسارات ---------- */
  function addRing(p, r) { p.moveTo(r[0][0], r[0][1]); for (let i = 1; i < r.length; i++) p.lineTo(r[i][0], r[i][1]); p.closePath(); }
  function polysPath(polys) { const p = new Path2D(); for (const pl of polys) { addRing(p, pl.o); for (const h of pl.h) addRing(p, h); } return p; }
  function pathsFor(r) {
    if (!r) return null;
    const P = { site: new Path2D(), ring: polysPath(r.layers.ring), a: polysPath(r.layers.a), b: polysPath(r.layers.b), c: polysPath(r.layers.c), tram: polysPath(r.layers.tram), mid: new Path2D(), lines: { a: new Path2D(), b: new Path2D(), c: new Path2D() } };
    addRing(P.site, r.ring); r.ringMid.forEach(rg => addRing(P.mid, rg));
    for (const l of r.lines) { P.lines[l.cls].moveTo(l.a[0], l.a[1]); P.lines[l.cls].lineTo(l.b[0], l.b[1]); }
    return P;
  }
  const buildPaths = () => { st.paths = pathsFor(st.res); };
  const curLayer = () => ({ res: st.res, paths: st.paths });

  /* ---------- الخلفية ---------- */
  const projNow = () => st.geo ? st.geo.proj : st.anchor;
  const hasSite = () => !!st.poly && !st.sample && !st.drawing;
  const fadeValue = () => st.fadeUser !== null ? st.fadeUser : (hasSite() ? 75 : 0);
  const tilesActive = () => st.tilesOn && BM.available;
  // الصورة تبدأ كاملة الوضوح ثم تخفّ تدريجيًا بعد تحديد الأرض (أو رفع KMZ)
  const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let fadeCur = null, fadeT = 0, fadeRaf = 0;
  function fadeShown() {
    const t = fadeValue();
    if (fadeCur === null || REDUCED || Math.abs(fadeCur - t) < 0.5) { fadeCur = t; return t; }
    const now = performance.now();
    if (now - fadeT > 12) { fadeT = now; fadeCur += (t - fadeCur) * 0.11 + Math.sign(t - fadeCur) * 0.35; if (Math.abs(t - fadeCur) < 0.8) fadeCur = t; }
    if (fadeCur !== t && !fadeRaf) fadeRaf = requestAnimationFrame(() => { fadeRaf = 0; draw(); });
    return fadeCur;
  }
  function bmOpts(noTiles, exact) {
    const p = projNow();
    return { img: st.bg && !st.bg.hidden ? st.bg : null, tiles: tilesActive() && !noTiles ? { fwd: p.fwd, inv: p.inv } : null, fade: (exact ? fadeValue() : fadeShown()) / 100 };
  }

  /* ---------- الرسم ---------- */
  function niceStep(m) { const e = Math.pow(10, Math.floor(Math.log10(m))), f = m / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e; }
  const FONT = "'IBM Plex Sans Arabic','Segoe UI',Tahoma,sans-serif";
  const isEn = () => I18N.lang() === 'en';

  function legendItems() {
    const C = colors, out = [];
    const add = (k, label) => out.push({ k, label, color: C[k], edit: true });
    add('ring', T('الطريق المحيط')); add('a', T('الطريق A (رئيسي)')); add('b', T('الطريق B (ترام)')); add('tram', T('ترام')); add('c', T('الشارع C (سيارات)')); add('path', T('شوارع المشاة (فراغات داخلية)'));
    out.push({ sep: true });
    if (st.colorMode === 'height') {
      for (const [c, l] of [['a', T('على الطريق A')], ['b', T('على الطريق B')], ['c', T('على الشارع C')], ['i', T('داخل المديول')], ['s', T('خدمات')]]) out.push({ k: 'h_' + c, label: T('{0} · {1} دور', l, floorsOf(c)), color: heightColor(floorsOf(c)), edit: false });
    } else { add('res', T('سكني')); add('mix', T('مختلط (تجاري + سكني)')); add('srv', T('مراكز خدمات')); }
    add('court', T('فناء مشترك (حديقة للسكان)')); add('green', T('ساحات ومساحات خضراء'));
    return out;
  }

  function drawTo(g, w, h, ratio, v, o) {
    const lay = o.lay || curLayer(), res = lay.res, P = lay.paths, C = colors;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.fillStyle = C.bg; g.fillRect(0, 0, w * ratio, h * ratio);
    const based = BM.draw(g, w, h, ratio, v, o.bm || bmOpts());

    // شبكة المساحة (تخفت فوق الصورة)
    const step = niceStep(46 / v.k);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.strokeStyle = C.grid; g.lineWidth = 1; g.globalAlpha = based ? 0.35 : 1; g.beginPath();
    const x0 = v.cx - w / 2 / v.k, x1 = v.cx + w / 2 / v.k, y0 = v.cy - h / 2 / v.k, y1 = v.cy + h / 2 / v.k;
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const sx = Math.round(w / 2 + (x - v.cx) * v.k) + 0.5; g.moveTo(sx, 0); g.lineTo(sx, h); }
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) { const sy = Math.round(h / 2 - (y - v.cy) * v.k) + 0.5; g.moveTo(0, sy); g.lineTo(w, sy); }
    g.stroke(); g.globalAlpha = 1;

    // العالم (متر)
    g.setTransform(ratio * v.k, 0, 0, -ratio * v.k, ratio * (w / 2 - v.cx * v.k), ratio * (h / 2 + v.cy * v.k));
    const u = o.ui || 1, px = u / v.k;
    if (res && P && !st.hideRes) drawNet(g, v, px, C, w, h, lay);
    if (st.hover && o.interactive) {
      g.beginPath(); const hr = st.hover.ring; g.moveTo(hr[0][0], hr[0][1]); for (let i = 1; i < hr.length; i++) g.lineTo(hr[i][0], hr[i][1]); g.closePath();
      g.strokeStyle = C.site; g.lineWidth = 2.4 * px; g.lineJoin = 'round'; g.stroke();
    }
    const poly = st.poly || (st.drawing && st.draft.length ? st.draft : null);
    if (poly && poly.length > 1) {
      g.beginPath(); g.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) g.lineTo(poly[i][0], poly[i][1]);
      if (st.poly) g.closePath();
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 5.4 * px; g.stroke();
      g.strokeStyle = C.site; g.lineWidth = 2.6 * px; g.stroke();
      if (st.poly && !st.res) { g.fillStyle = C.site; g.globalAlpha = 0.08; g.fill(); g.globalAlpha = 1; }
    }

    // طبقة الشاشة
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const sx = x => w / 2 + (x - v.cx) * v.k, sy = y => h / 2 - (y - v.cy) * v.k;
    if (res && !st.hideRes && o.labels !== false && res.grid) {
      const gp = res.grid;
      if (gp.pw * v.k >= 30) {
        g.font = '600 ' + Math.min(12, Math.max(9, gp.pw * v.k / 3.2)) + 'px ' + FONT;
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'ltr'; g.lineJoin = 'round'; g.lineWidth = 3; g.strokeStyle = C.bg;
        g.fillStyle = C.text;
        const put = (x, y, txt) => { const X = sx(x), Y = sy(y); if (X > -30 && X < w + 30 && Y > -20 && Y < h + 20) { g.globalAlpha = 0.75; g.strokeText(txt, X, Y); g.globalAlpha = 0.92; g.fillText(txt, X, Y); } };
        netLabels(res, put, v, w, h);
        g.globalAlpha = 1;
      }
    }
    if (o.interactive) {
      g.fillStyle = C.bg; g.strokeStyle = C.site; g.lineWidth = 2;
      if (st.poly && !st.geo && !st.drawing && !st.adjust) for (const p of st.poly) { g.beginPath(); g.arc(sx(p[0]), sy(p[1]), 5.5, 0, 7); g.fill(); g.stroke(); }
      if (st.drawing) {
        if (st.draft.length && st.cursor) { const l = st.draft[st.draft.length - 1]; g.beginPath(); g.moveTo(sx(l[0]), sy(l[1])); g.lineTo(sx(st.cursor[0]), sy(st.cursor[1])); g.setLineDash([6, 5]); g.strokeStyle = C.site; g.lineWidth = 1.6; g.stroke(); g.setLineDash([]); }
        st.draft.forEach((p, i) => {
          const near = i === 0 && st.draft.length >= 3 && st.cursor && Math.hypot(sx(p[0]) - sx(st.cursor[0]), sy(p[1]) - sy(st.cursor[1])) < 14;
          g.beginPath(); g.arc(sx(p[0]), sy(p[1]), near ? 9 : 5, 0, 7); g.fillStyle = near ? C.site : C.bg; g.fill(); g.strokeStyle = C.site; g.lineWidth = 2; g.stroke();
        });
      }
    }
    // سهم الشمال
    const narrow = w < 600, nx0 = o.northX !== undefined ? o.northX : (narrow ? 30 : 90), nx = o.northX === undefined && isEn() ? w - nx0 : nx0, ny = o.northX !== undefined ? 56 : (narrow ? h - 96 : 56);
    const dk = parseInt(String(C.text).slice(1, 3), 16) > 128, haloC = dk ? 'rgba(11,18,24,.78)' : 'rgba(255,255,255,.8)';   // نص فاتح في الوضع الداكن يحتاج خلفية داكنة
    const halo = (fn) => { g.save(); g.strokeStyle = haloC; g.fillStyle = haloC; g.lineWidth = 4 * u; g.lineJoin = 'round'; fn(); g.restore(); };
    const skipN = narrow && o.northX === undefined && st.drawing && st.draft.length > 0;   // شريط الرسم السفلي يغطي موضع السهم على الجوال
    if (!skipN) {
    if (based) halo(() => { g.beginPath(); g.moveTo(nx, ny + 18 * u); g.lineTo(nx, ny - 14 * u); g.stroke(); g.beginPath(); g.moveTo(nx, ny - 20 * u); g.lineTo(nx - 6 * u, ny - 8 * u); g.lineTo(nx + 6 * u, ny - 8 * u); g.closePath(); g.fill(); g.stroke(); });
    g.strokeStyle = C.text; g.fillStyle = C.text; g.lineWidth = 1.5 * u; g.globalAlpha = 0.9;
    g.beginPath(); g.moveTo(nx, ny + 18 * u); g.lineTo(nx, ny - 14 * u); g.stroke();
    g.beginPath(); g.moveTo(nx, ny - 20 * u); g.lineTo(nx - 6 * u, ny - 8 * u); g.lineTo(nx + 6 * u, ny - 8 * u); g.closePath(); g.fill();
    g.font = '600 ' + 12 * u + 'px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'top'; g.direction = isEn() ? 'ltr' : 'rtl'; g.fillText(T('شمال'), nx, ny + 22 * u);
    g.globalAlpha = 1;
    // سهم الرياح السائدة (يظهر بعد تشغيل الدراسة البيئية مع بيانات رياح)
    const sc = st.env.scan, wr = sc && sc.hasWind ? currentRose() : null;
    if (wr && res) {
      const to = (wr.dominant + 180) * D2R, ux = Math.sin(to), uy = -Math.cos(to), wx = nx + (o.northX === undefined && isEn() ? -58 : 58) * u, wy = ny + (narrow && o.northX === undefined ? -28 : 2) * u, L2 = 17 * u;
      const arrow = () => { g.beginPath(); g.moveTo(wx - ux * L2, wy - uy * L2); g.lineTo(wx + ux * L2, wy + uy * L2); g.stroke(); g.beginPath(); g.moveTo(wx + ux * (L2 + 6 * u), wy + uy * (L2 + 6 * u)); g.lineTo(wx + ux * (L2 - 6 * u) - uy * 6 * u, wy + uy * (L2 - 6 * u) + ux * 6 * u); g.lineTo(wx + ux * (L2 - 6 * u) + uy * 6 * u, wy + uy * (L2 - 6 * u) - ux * 6 * u); g.closePath(); g.fill(); };
      if (based) halo(arrow);
      g.strokeStyle = C.tram; g.fillStyle = C.tram; g.lineWidth = 2 * u; g.lineJoin = 'round'; arrow();
      g.fillStyle = C.text; g.font = '600 ' + 11 * u + 'px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(T('الرياح'), wx, wy + 20 * u);
    }
    }
    // مقياس الرسم
    const len = niceStep(120 * u / v.k), bw = len * v.k, bx = w / 2 - bw / 2, by = h - (o.scaleBottom || 40);
    if (based) { g.fillStyle = dk ? 'rgba(11,18,24,.7)' : 'rgba(255,255,255,.7)'; g.fillRect(bx - 8 * u, by - 26 * u, bw + 16 * u, 34 * u); }
    g.strokeStyle = C.text; g.lineWidth = 2 * u; g.beginPath();
    g.moveTo(bx, by - 5 * u); g.lineTo(bx, by); g.lineTo(bx + bw, by); g.lineTo(bx + bw, by - 5 * u); g.stroke();
    g.fillStyle = C.text; g.textAlign = 'center'; g.textBaseline = 'bottom'; g.font = '500 ' + 12 * u + 'px ' + FONT; g.direction = isEn() ? 'ltr' : 'rtl';
    g.fillText(len >= 1000 ? T('{0} كم', fmt(len / 1000)) : T('{0} م', fmt(len)), bx + bw / 2, by - 7 * u);

    if (o.legend) {   // مفتاح الألوان داخل الصورة المصدّرة (صفوف متتالية)
      const L = o.legend, en = isEn(), dir = en ? 1 : -1;
      g.direction = en ? 'ltr' : 'rtl'; g.textAlign = en ? 'left' : 'right'; g.textBaseline = 'middle'; g.font = '500 ' + L + 'px ' + FONT;
      let x = en ? 24 : w - 24, y = 30;
      for (const it of legendItems()) {
        if (it.sep) continue;
        const tw = g.measureText(it.label).width, need = tw + L * 2.4 + 22;
        if (en ? x + need > w - 40 : x - need < 40) { x = en ? 24 : w - 24; y += L * 1.7; }
        const sw = L * 1.4;
        if (en) {
          g.fillStyle = it.color; g.fillRect(x, y - L / 2, sw, L); g.strokeStyle = C.plotline; g.lineWidth = 1; g.strokeRect(x, y - L / 2, sw, L);
          g.fillStyle = C.text; g.fillText(it.label, x + sw + 8, y); x += sw + 8 + tw + 22;
        } else {
          g.fillStyle = C.text; g.fillText(it.label, x, y);
          x -= tw + 8; g.fillStyle = it.color; g.fillRect(x - sw, y - L / 2, sw, L);
          g.strokeStyle = C.plotline; g.lineWidth = 1; g.strokeRect(x - sw, y - L / 2, sw, L);
          x -= sw + 22;
        }
      }
    }
    if (o.legend) {   // توقيع المطوّر في زاوية الصورة المصدّرة
      const en = isEn(), L = o.legend * 0.8, txt = T('محمد محسن الخياط') + '  ·  muhammad.elkhayat@gmail.com';
      g.font = '500 ' + L + 'px ' + FONT; g.direction = en ? 'ltr' : 'rtl'; g.textBaseline = 'middle'; g.textAlign = en ? 'left' : 'right';
      const tw = g.measureText(txt).width, x = en ? 24 : w - 24, y = h - 30;
      g.fillStyle = dk ? 'rgba(11,18,24,.72)' : 'rgba(255,255,255,.78)';
      g.fillRect(en ? x - 10 : x - tw - 10, y - L * 0.95, tw + 20, L * 1.9);
      g.fillStyle = C.text; g.globalAlpha = 0.85; g.fillText(txt, x, y); g.globalAlpha = 1;
    }
  }
  // انزياح الظل (متر) في الإطار المحلي للخلية: اتجاه أسفل اليمين على الشاشة
  function shadowVec(theta, off) {
    const wx = off * Math.SQRT1_2, wy = -off * Math.SQRT1_2, c = Math.cos(theta), s = Math.sin(theta);
    return [wx * c + wy * s, -wx * s + wy * c];
  }

  // أشجار على شبكة متداخلة داخل المضلعات (الفناء المشترك والساحات): مسار واحد يُرسم بملء واحد
  function treePath(polys, step, rad, minDim, minArea) {
    const p = new Path2D();
    for (const pl of polys) {
      if ((pl.area || 0) < minArea) continue;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const q of pl.o) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
      const w = x1 - x0, h = y1 - y0; if (Math.min(w, h) < minDim) continue;
      const nx = Math.max(1, Math.floor(w / step)), ny = Math.max(1, Math.floor(h / step)), sx = w / nx, sy = h / ny;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = x0 + (i + 0.5 + (j % 2 ? 0.25 : -0.25)) * sx, y = y0 + (j + 0.5) * sy;
        if (!inRing(pl.o, x, y) || pl.h.some(hh => inRing(hh, x, y))) continue;
        p.moveTo(x + rad, y); p.arc(x, y, rad, 0, 6.2832);
      }
    }
    return p;
  }
  function cellPaths(f) {
    if (f._p) return f._p;
    const p = { ped: polysPath(f.ped), green: polysPath(f.green), court: polysPath(f.court || []), region: polysPath(f.region), plots: new Path2D(), fps: {}, has: f.plots.length > 0, trees: null, treesG: null };
    for (const c of CATS) p.fps[c] = new Path2D();
    for (const pl of f.plots) { addRing(p.plots, pl.o); if (pl.fp) addRing(p.fps[pl.cat], pl.fp); }
    return (f._p = p);
  }
  function cellVisible(cell, v, w, h, r) {
    if (!cell._w) {
      const b = cell.bb, th = r.theta, cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
      cell._w = [cx * Math.cos(th) - cy * Math.sin(th), cx * Math.sin(th) + cy * Math.cos(th), Math.hypot(b[2] - b[0], b[3] - b[1]) / 2];
    }
    const q = cell._w;
    return Math.abs(q[0] - v.cx) < w / 2 / v.k + q[2] && Math.abs(q[1] - v.cy) < h / 2 / v.k + q[2];
  }
  function netLabels(r, put, v, w, h) {
    const c = Math.cos(r.theta), s = Math.sin(r.theta), fl = { a: r.opts.fA, b: r.opts.fB, c: r.opts.fC, i: r.opts.fI, s: r.opts.fS };
    for (const cell of r.cells) {
      if (!cellVisible(cell, v, w, h, r)) continue;
      for (const p of cell.fab.plots) {
        if (!p.fp) continue;
        if (!p.c) {   // مركز المبنى: عرض القطعة × منتصف المسقط داخل القطعة (بعيدًا عن الفناء)
          const a = bbox(p), f = p._fb || (p._fb = bbox({ o: p.fp }));
          p.c = [(a[0] + a[2]) / 2, (Math.max(a[1], f[1]) + Math.min(a[3], f[3])) / 2];
        }
        const x = p.c[0] + cell.tx, y = p.c[1] + cell.ty;
        put(x * c - y * s, x * s + y * c, String(fl[p.cat]));
      }
    }
  }
  function drawNet(g, v, px, C, w, h, lay) {
    const r = lay.res, P = lay.paths, Wd = r.widths, th = r.theta;
    g.fillStyle = C.green; g.fill(P.site);   // قاعدة خضراء: ما لا يُرسم يُحسب مساحة خضراء
    const pwpx = r.grid.pw * v.k, lod = pwpx >= 9 ? 2 : (pwpx >= 4 ? 1 : 0);
    const cols = {}; for (const c of CATS) cols[c] = catColor(c, r);
    const fl = { a: r.opts.fA, b: r.opts.fB, c: r.opts.fC, i: r.opts.fI, s: r.opts.fS };
    const sh = {}; if (lod === 2) for (const c of CATS) sh[c] = shadowVec(th, Math.min(0.9 * fl[c], 9));
    for (const cell of r.cells) {
      if (!cellVisible(cell, v, w, h, r)) continue;
      const cp = cellPaths(cell.fab);
      g.save(); g.rotate(th); g.translate(cell.tx, cell.ty);
      if (lod === 0) {
        g.globalAlpha = 0.85; g.fillStyle = cols.i; g.fill(cp.region, 'evenodd'); g.globalAlpha = 1;
        g.fillStyle = C.court; g.globalAlpha = 0.9; g.fill(cp.court, 'evenodd'); g.globalAlpha = 1;
        g.fillStyle = C.green; g.fill(cp.green, 'evenodd');
        for (const c of ['a', 'b', 'c', 's']) { g.fillStyle = cols[c]; g.fill(cp.fps[c]); }
      } else {
        g.fillStyle = C.path; g.fill(cp.ped, 'evenodd');
        if (cp.has) {
          g.fillStyle = C.plot; g.fill(cp.plots);
          g.fillStyle = C.court; g.fill(cp.court, 'evenodd');   // الفناء المشترك: حديقة مغلقة بين مبنيي الصفين
          if (lod === 2) {
            g.strokeStyle = C.plotline; g.lineWidth = 0.8 * px; g.stroke(cp.plots);
            if (!cp.trees) cp.trees = treePath(cell.fab.court || [], 9, 2.4, 6, 40);
            if (!cp.treesG) cp.treesG = treePath(cell.fab.green, 13, 2.6, 12, 300);
            g.fillStyle = C.tree; g.globalAlpha = 0.9; g.fill(cp.trees); g.fill(cp.treesG); g.globalAlpha = 1;
            g.fillStyle = 'rgba(0,0,0,.2)';
            for (const c of CATS) { g.save(); g.translate(sh[c][0], sh[c][1]); g.fill(cp.fps[c]); g.restore(); }
          }
          for (const c of CATS) { g.fillStyle = cols[c]; g.fill(cp.fps[c]); }
          if (lod === 2) { g.strokeStyle = C.bline; g.lineWidth = 0.8 * px; g.globalAlpha = 0.7; for (const c of CATS) g.stroke(cp.fps[c]); g.globalAlpha = 1; }
        }
      }
      g.restore();
    }
    g.fillStyle = C.ring; g.fill(P.ring, 'evenodd');
    g.fillStyle = C.c; g.fill(P.c, 'evenodd');
    g.fillStyle = C.b; g.fill(P.b, 'evenodd');
    g.fillStyle = C.a; g.fill(P.a, 'evenodd');
    g.fillStyle = C.tram; g.fill(P.tram, 'evenodd');
    if (v.k > 0.06) {   // حواف الطرق
      g.strokeStyle = C.plotline; g.globalAlpha = 0.5; g.lineWidth = 0.9 * px; g.lineJoin = 'round';
      g.stroke(P.c); g.stroke(P.b); g.stroke(P.a); g.globalAlpha = 1;
    }
    g.lineCap = 'butt';
    for (const cls of ['c', 'b', 'a']) if (Wd[cls] * v.k < 2.4) { g.strokeStyle = C[cls]; g.lineWidth = 2.4 * px; g.stroke(P.lines[cls]); }
    if (8 * v.k < 3) { g.strokeStyle = C.tram; g.lineWidth = 1.5 * px; g.stroke(P.lines.b); }
    g.strokeStyle = C.mid; g.lineWidth = 1.2 * px; g.setLineDash([9 * px, 9 * px]); g.stroke(P.mid);
    for (const cls of ['a', 'b', 'c']) if (Wd[cls] * v.k >= 8) g.stroke(P.lines[cls]);
    g.setLineDash([]);
  }

  let raf = 0;
  function draw() { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; drawTo(ctx, W, H, DPR, st.view, { interactive: true }); }); }
  BM.onUpdate = draw;

  function resize() {
    const r = $('#pane0').getBoundingClientRect();
    DPR = Math.min(2, window.devicePixelRatio || 1); W = Math.max(50, r.width); H = Math.max(50, r.height);
    for (const c of cvs) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); }
    draw();
  }

  /* ---------- العرض: افتراضيًا نافذة 1000×1000 م ثم تبعيد ---------- */
  function boundsOf(pts) {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const p of pts) { if (p[0] < a) a = p[0]; if (p[0] > c) c = p[0]; if (p[1] < b) b = p[1]; if (p[1] > d) d = p[1]; }
    return { x0: a, y0: b, x1: c, y1: d };
  }
  const clampK = k => Math.max(0.004, Math.min(120, k));
  function pads() { const narrow = W < 600; return { x: narrow ? 40 : 90, top: narrow ? 84 : 66, bot: 64 }; }
  function siteBounds() {
    const pts = st.poly || (st.draft.length ? st.draft : null);
    return pts ? boundsOf(pts) : null;
  }
  function k1km() { const p = pads(); return Math.min(W - p.x, H - p.top - p.bot) / 1000; }
  function setView(cx, cy, k) { const p = pads(); k = clampK(k); st.view = { cx, cy: cy + (p.top - p.bot) / 2 / k, k }; draw(); }
  function fitView() {   // الموقع كاملًا
    const b = siteBounds() || { x0: -500, x1: 500, y0: -500, y1: 500 }, p = pads();
    const bw = Math.max(b.x1 - b.x0, 20), bh = Math.max(b.y1 - b.y0, 20);
    setView((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, Math.min((W - p.x) / bw, (H - p.top - p.bot) / bh));
  }
  function homeView() {   // نافذة 1000×1000 م حول مركز الموقع، أو الموقع كاملًا إن كان أصغر منها
    const b = siteBounds();
    if (!b) { setView(0, 0, k1km()); return; }
    const p = pads(), bw = Math.max(b.x1 - b.x0, 20), bh = Math.max(b.y1 - b.y0, 20);
    setView((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, Math.max(Math.min((W - p.x) / bw, (H - p.top - p.bot) / bh), k1km()));
  }
  function km1View() { const v = st.view, p = pads(); setView(v.cx, v.cy - (p.top - p.bot) / 2 / v.k, k1km()); }
  const s2w = (sx, sy) => [st.view.cx + (sx - W / 2) / st.view.k, st.view.cy - (sy - H / 2) / st.view.k];
  function zoomAt(sx, sy, f) {
    const v = st.view, w = s2w(sx, sy), k = clampK(v.k * f);
    v.k = k; v.cx = w[0] - (sx - W / 2) / k; v.cy = w[1] + (sy - H / 2) / k; draw();
  }

  /* ---------- التخطيط ---------- */
  let pending = false;
  function schedule() {
    if (pending) return; pending = true;
    requestAnimationFrame(() => {
      if (st.poly) { $('#hint').textContent = T('جارٍ الحساب…'); setTimeout(() => { pending = false; replan(); }, 25); }
      else { pending = false; replan(); }
    });
  }
  const errText = c => ({
    few: T('ارسم ثلاث نقاط على الأقل لتكوين الأرض.'),
    selfx: T('حدود الأرض تتقاطع مع نفسها. اسحب النقاط لإزالة التقاطع.'),
    small: T('الأرض صغيرة جدًا. المساحة الدنيا نحو 1500 م².'),
    big: T('الأرض كبيرة جدًا لهذه الأبعاد. كبّر أبعاد القطعة أو اختر جزءًا من الأرض.'),
    narrow: T('الأرض ضيقة بالنسبة لعرض الطريق المحيط. قلّل عرض الطريق المحيط.'),
    none: T('لم تتولد قطع. صغّر أبعاد القطعة أو الارتدادات.')
  })[c] || '';
  function replan() {
    if (!st.poly) { st.res = null; st.err = st.drawing ? null : 'few'; }
    else {
      const r = E.plan(st.poly, readOpts());
      if (r.ok) { st.res = r; st.err = r.stats.nPlots ? null : 'none'; }
      else { st.res = null; st.err = r.error; }
    }
    st.hideRes = false; st.hover = null; hideTip(); buildPaths(); renderAll(); draw(); envRefresh();
  }
  function fastStats() {   // تغيير الأدوار أو مساحة الشقة لا يغيّر الهندسة
    if (!st.res) return false;
    E.restat(st.res, readOpts()); renderStats(); renderKPI(); renderSum(); renderLegend(); draw(); return true;
  }

  function renderStart() { $('#startbar').hidden = !(st.drawing && !st.draft.length && tilesActive()); }
  function renderAll() { renderStart(); renderStats(); renderKPI(); renderSum(); renderSiteInfo(); renderLegend(); renderHint(); renderBg(); stage.classList.toggle('drawing', st.drawing); $('#btn-zip').disabled = $('#btn-png').disabled = !st.res; }

  const pct = x => fmt(x * 100, 1) + '%';
  function renderKPI() {
    const k = $('#kpi'); if (!st.res) { k.hidden = true; return; }
    k.hidden = false;
    const s = st.res.stats;
    $('#k-pop').textContent = fmt(s.population);
    $('#k-units').textContent = fmt(s.units);
    $('#k-bld').textContent = fmt(s.nPlots);
    const ar = inUnit(s.siteArea);
    $('#k-area').textContent = fmt(ar, ar < 100 ? 1 : 0);
    $('#k-area-l').textContent = T('مساحة الأرض ({0})', unitWord());
  }
  function renderSum() {
    const ul = $('#sum'); ul.textContent = '';
    if (!st.res) return;
    const s = st.res.stats;
    for (const [n, t, hot] of [[fmt(s.population), T('السكان المتوقع'), 1], [fmt(s.units), T('إجمالي الشقق'), 1], [fmt(s.nPlots), T('عدد المباني')], [fmt(inUnit(s.siteArea), inUnit(s.siteArea) < 100 ? 1 : 0), unitWord()]]) {
      const li = document.createElement('li'), b = document.createElement('b'); b.textContent = n; if (hot) li.className = 'hot'; li.append(b, t); ul.append(li);
    }
  }

  function renderStats() {
    const body = $('#stats-body'), m = $('#msg');
    let text = errText(st.err), warn = false;
    if (st.drawing && !st.poly) text = '';
    if (!text && st.geo && st.geo.holes) { text = T('في الملف {0} فتحة (حدود داخلية) لا تُدعم، فحُسبت جزءًا من الأرض. اطرح مساحتها يدويًا من النتائج.', st.geo.holes); warn = true; }
    m.hidden = !text; m.textContent = text; m.classList.toggle('warn', warn);
    if (!st.res) { body.innerHTML = st.drawing ? '<p class="note">' + T('ارسم حدود الأرض ثم اضغط إنهاء.') + '</p>' : ''; return; }
    body.innerHTML = netStatsHtml(st.res);
  }
  function netStatsHtml(res) {
    const s = res.stats, km = x => x > 0 ? T('{0} كم', fmt(x, x < 10 ? 1 : 0)) : '—';
    const segs = [['var(--c-ring)', T('طرق'), s.pctRoads], ['var(--c-path)', T('شوارع مشاة وفراغات داخلية'), s.pctWalk], ['var(--c-res)', T('مبانٍ وارتدادات'), s.pctPlots - s.pctCourt], ['var(--c-court)', T('أفنية مشتركة'), s.pctCourt], ['var(--c-green)', T('ساحات وخضراء'), s.pctGreen]];
    let note = '';
    const aKm = s.aMult * s.cSp / 1000, bKm = s.bMult * s.cSp / 1000;
    if (s.top === 'b') note = T('اتساع الأرض أقل من {0} كم، فلا يظهر الطريق A. أعلى رتبة داخلها الطريق B بترام.', fmt(0.9 * aKm, 1));
    else if (s.top === 'c') note = T('اتساع الأرض أقل من {0} كم، فكل خطوط الشبكة فيها شوارع C. كبّر الأرض أو قلّل تباعد B لتظهر رتب أعلى.', fmt(1.5 * bKm, 1));
    const rows = CATS.filter(c => s.byCat[c].n > 0).map(c => {
      const b = s.byCat[c];
      return '<tr><td><span class="sw" style="background:' + catColor(c, res) + '"></span>' + catName(c) + '</td><td>' + fmt(b.n) + '</td><td>' + b.floors + '</td><td>' + (c === 's' ? '—' : fmt(b.apts)) + '</td></tr>';
    }).join('');
    const k = (n) => fmt(n / 1e3, 0);
    return '<div class="lbl">' + T('الاستعمالات والارتفاعات') + '</div>' +
      '<table class="tbl"><thead><tr><th>' + T('الاستعمال') + '</th><th>' + T('مبانٍ') + '</th><th>' + T('أدوار') + '</th><th>' + T('شقق') + '</th></tr></thead><tbody>' + rows +
      '<tr class="tot"><td>' + T('الإجمالي') + '</td><td>' + fmt(s.nPlots) + '</td><td></td><td>' + fmt(s.apartments) + '</td></tr></tbody></table>' +
      '<dl class="dl">' +
      '<dt>' + T('المسطحات السكنية المبنية') + '</dt><dd>' + T('{0} ألف م²', k(s.gfaRes)) + '</dd>' +
      '<dt>' + T('المسطحات التجارية (أدوار أرضية)') + '</dt><dd>' + T('{0} ألف م²', k(s.gfaCom)) + '</dd>' +
      '<dt>' + T('مسطحات الخدمات') + '</dt><dd>' + T('{0} ألف م²', k(s.gfaSrv)) + '</dd>' +
      '<dt>' + T('أفنية مشتركة (حدائق السكان)') + '</dt><dd>' + T('{0} فناء · {1} هكتار', fmt(s.nCourt), fmt(s.courtArea / 1e4, 1)) + '</dd>' +
      '<dt>' + T('عرض الفناء') + '</dt><dd>' + T('{0} م', fmt(2 * res.opts.rear, 0)) + '</dd>' +
      (s.parkSpaces ? '<dt>' + T('مواقف السيارات') + '</dt><dd>' + T('{0} موقف', fmt(s.parkSpaces)) + '</dd>' +
        '<dt>' + T('مساحة المواقف') + '</dt><dd>' + T('{0} ألف م²', k(s.parkArea)) + '</dd>' +
        '<dt>' + T('قبو تحت المباني') + '</dt><dd>' + (s.parkLevels === 1 ? T('طابق واحد') : s.parkLevels === 2 ? T('طابقان') : T('{0} طوابق', fmt(s.parkLevels))) + '</dd>' +
        '<dt>' + T('لو كانت مكشوفة') + '</dt><dd>' + T('{0}% من الأرض', fmt(s.parkPct * 100, 1)) + '</dd>' : '') +
      '<dt>' + T('مساحة الأرض') + '</dt><dd>' + T('{0} كم² · {1} {2}', fmt(s.km2, s.km2 < 10 ? 2 : 1), fmt(inUnit(s.siteArea)), unitWord()) + '</dd>' +
      '<dt>' + T('المديولات') + '</dt><dd>' + T('{0} ({1} كاملة)', fmt(s.nModules), fmt(s.nFull)) + '</dd>' +
      '<dt>' + T('الطريق A') + '</dt><dd>' + km(s.lenA) + '</dd>' +
      '<dt>' + T('الطريق B والترام') + '</dt><dd>' + km(s.lenB) + '</dd>' +
      '<dt>' + T('الشارع C') + '</dt><dd>' + km(s.lenC) + '</dd>' +
      '<dt>' + T('نسبة البناء') + '</dt><dd>' + fmt(s.coverage * 100) + '%</dd>' +
      '<dt>' + T('الكثافة السكانية') + '</dt><dd>' + T('{0} نسمة/{1}', fmt(s.population / inUnit(s.siteArea)), unitWord()) + '</dd>' +
      '<dt>' + T('معامل الكثافة البنائية (FAR)') + '</dt><dd>' + fmt(s.far, 2) + '</dd>' +
      '<dt>' + T('المساحة المفتوحة للفرد') + '</dt><dd>' + T('{0} م²', fmt(openPerCap(s), 1)) + '</dd>' +
      '<dt>' + T('اتجاه الشبكة') + '</dt><dd>' + fmt(((res.angle % 180) + 180) % 180, 0) + '°</dd></dl>' +
      '<div><div class="lbl" style="margin-bottom:6px">' + T('توزيع المساحات') + '</div><div class="split" role="img" aria-label="' + T('توزيع المساحات') + '">' +
      segs.map(x => '<i style="width:' + (x[2] * 100).toFixed(2) + '%;background:' + x[0] + '"></i>').join('') + '</div>' +
      '<ul class="splitleg">' + segs.map(x => '<li><span class="sw" style="background:' + x[0] + '"></span>' + x[1] + ' ' + pct(x[2]) + '</li>').join('') + '</ul></div>' +
      (note ? '<p class="note">' + note + '</p>' : '');
  }
  // نصيب الفرد من المساحة المفتوحة (م²): حدائق وساحات وأفنية مشتركة
  function openPerCap(s) { return s.population ? (s.pctGreen + s.pctCourt) * s.siteArea / s.population : 0; }
  function renderSiteInfo() {
    const n = $('#site-note'), tag = $('#tag');
    tag.textContent = '';
    if (!st.poly) { n.textContent = st.drawing ? T('عدد النقاط: {0}', st.draft.length) : ''; return; }
    const a = Math.abs(E.ringArea(st.poly)), L = E.ringLength(st.poly);
    n.textContent = T('المساحة {0} م² ({1} {3}) · المحيط {2} م', fmt(a), fmt(inUnit(a), 1), fmt(L), unitWord());
    if (st.sample) tag.textContent = T('أرض تجريبية. ارسم أرضك أو ارفع ملف KMZ.');
    else if (st.geo) { const b = document.createElement('b'); b.textContent = st.geo.name; tag.append(T('الأرض') + ': ', b); }
  }
  function renderLegend() {
    const ul = $('#legend'); ul.textContent = '';
    for (const it of legendItems()) {
      const li = document.createElement('li');
      if (it.sep) { li.className = 'sep'; ul.append(li); continue; }
      const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = it.color;
      if (it.edit) {
        const lab = document.createElement('label'); lab.className = 'ed'; lab.title = T('انقر لتغيير اللون');
        const inp = document.createElement('input'); inp.type = 'color'; inp.value = /^#[0-9a-f]{6}$/i.test(it.color) ? it.color : '#888888'; inp.setAttribute('aria-label', T('لون {0}', it.label));
        inp.addEventListener('input', () => { st.custom[it.k] = inp.value; colors[it.k] = inp.value; sw.style.background = inp.value; $('#legend-reset').hidden = false; draw(); });
        lab.append(sw, inp); li.append(lab, it.label);
      } else li.append(sw, it.label);
      ul.append(li);
    }
    $('#legend-reset').hidden = !Object.keys(st.custom).length;
  }
  function renderHint() {
    const h = $('#hint');
    h.classList.remove('fade'); void h.offsetWidth; if (!st.drawing && !st.adjust) h.classList.add('fade');
    if (st.adjust) h.textContent = T('اسحب لتحريك الصورة، والعجلة لتكبيرها.');
    else if (st.drawing) h.textContent = st.draft.length < 3 ? T('انقر لإضافة نقاط الحدود ({0}).', st.draft.length) : (matchMedia('(pointer:coarse)').matches ? T('انقر النقطة الأولى أو اضغط «إنهاء الرسم» لإغلاق المضلع ({0} نقاط).', st.draft.length) : T('انقر النقطة الأولى أو اضغط Enter لإغلاق المضلع ({0} نقاط).', st.draft.length));
    else if (st.poly && !st.geo) h.textContent = T('اسحب النقاط الحمراء لتعديل الحدود. مرّر المؤشر على أي مبنى لترى استعماله وارتفاعه.');
    else if (st.geo) h.textContent = T('العجلة للتقريب والسحب للتحريك. مرّر المؤشر على أي مبنى لتفاصيله.');
    else h.textContent = '';
  }
  function renumber() { let i = 1; $$('#side h2 .n').forEach(n => { if (!n.closest('[hidden]')) n.textContent = i++; }); }
  function renderStatic() {
    const rearV = parseFloat(F.rear.value);
    $('#court-note').textContent = T('العمارات متلاصقة بلا ارتداد جانبي، والارتداد الخلفي لصفّين متقابلين يكوّن فناءً مشتركًا') + (rearV > 0 ? T(' عرضه {0} م.', fmt(2 * rearV, 0)) : '.');
    $('#srv-fields').hidden = !$('#srv-on').checked;
    $('#park-fields').hidden = $('#park-note').hidden = !$('#park-on').checked;
    $('#wrap-angle').hidden = $('#angle-auto').checked;
    renumber();
  }

  /* ---------- الخلفية: واجهة التحكم ---------- */
  function renderBg() {
    const has = !!st.bg, tiles = tilesActive();
    $('#bg-ctl').hidden = !(has || tiles); $('#bg-row').hidden = !has; $('#bgq').hidden = !(has || tiles);
    $('#bg-file-t').textContent = has ? T('استبدال الصورة') : T('أضف صورة فضائية');
    const f = Math.round(fadeValue());
    $('#bg-fade').value = f; $('#bg-fade-v').textContent = f + '%'; $('#bgq-fade').value = f;
    $('#bg-hide').setAttribute('aria-pressed', has && st.bg.hidden ? 'true' : 'false'); $('#bg-hide').textContent = has && st.bg.hidden ? T('إظهار') : T('إخفاء');
    $('#bg-adjust').setAttribute('aria-pressed', st.adjust ? 'true' : 'false'); $('#bg-adj').hidden = !(has && st.adjust);
    stage.classList.toggle('adjusting', st.adjust);
    const at = $('#attr'); at.hidden = !tiles; at.textContent = tiles ? BM.attribution : '';
    const sc = $('#satchip'); sc.hidden = has || tiles;
    sc.querySelector('b').textContent = BM.available ? T('تفعيل الصورة الفضائية') : T('أضف صورة فضائية');
    sc.querySelector('small').textContent = BM.available ? T('صور حيّة من Esri') : T('لقطة من Google Earth');
    showBgNote();
    if (has) {
      const sc = st.bg.base ? st.bg.w / st.bg.base.w : 1, sv = Math.round(Math.log2(sc) * 50);
      $('#bg-scale').value = Math.max(-100, Math.min(100, sv)); $('#bg-scale-v').textContent = Math.round(sc * 100) + '%';
      const deg = st.bg.rot * 180 / Math.PI; $('#bg-rot').value = Math.max(-180, Math.min(180, deg)); $('#bg-rot-v').textContent = Math.round(deg * 10) / 10 + '°';
    }
  }
  // ملاحظة قسم الخلفية: تُحفظ كمفتاح وقيم لتُترجم عند تبديل اللغة
  let bgNote = ['ضع الصورة خلف المخطط ثم ارسم الأرض فوقها. تُخفَّف الصورة تلقائيًا بعد تحديد الأرض.'];
  const showBgNote = () => { $('#bg-note').textContent = T.apply(null, bgNote); };
  const setBgNote = (...a) => { bgNote = a; showBgNote(); };
  function setFade(v) { st.fadeUser = Math.max(0, Math.min(100, v)); fadeCur = st.fadeUser; renderBg(); draw(); }
  function adoptBg(el, box, margin, name) {
    const im = BM.place(el, box, margin); im.name = name || ''; im.base = { w: im.w, h: im.h }; im.hidden = false;
    st.bg = im; st.fadeUser = null; st.adjust = false; renderBg(); draw();
  }
  function loadBgImage(file) {
    const url = URL.createObjectURL(file), el = new Image();
    el.onload = () => {
      const b = hasSite() ? siteBounds() : null;
      const box = b ? { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, w: b.x1 - b.x0, h: b.y1 - b.y0 } : { cx: st.view.cx, cy: st.view.cy, w: W / st.view.k * 0.9, h: H / st.view.k * 0.9 };
      adoptBg(el, box, b ? 1.3 : 1, file.name);
      if (!b && !st.drawing) startDraw();   // الموقع التجريبي يخفي الصورة: نبدأ رسم الحدود فوقها
      setBgNote('إن لم تنطبق الصورة على الأرض فاضغط «ضبط موضع الصورة» وحرّكها وكبّرها.');
    };
    el.onerror = () => say(T('تعذّرت قراءة الصورة. استخدم JPG أو PNG.'));
    el.src = url;
  }
  async function applyOverlay(po, proj) {
    try {
      const blob = await IO.overlayBlob(po.buf, po.ov.href); if (!blob) return;
      const el = new Image();
      el.onload = () => {
        const o = po.ov, a = proj.fwd(o.west, o.south), b = proj.fwd(o.east, o.north);
        const im = { el, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]), rot: o.rotation * Math.PI / 180, name: 'KMZ', hidden: false };
        im.base = { w: im.w, h: im.h }; st.bg = im; st.fadeUser = null; renderBg(); draw();
        setBgNote('استُخدمت صورة الغطاء الموجودة داخل ملف KMZ خلفيةً للمخطط.');
      };
      el.src = URL.createObjectURL(blob);
    } catch (e) { /* لا غطاء قابل للاستخدام */ }
  }
  function parseLatLon(t) {
    const m = String(t).match(/(-?\d+(?:\.\d+)?)\s*[,،\s]\s*(-?\d+(?:\.\d+)?)/);
    if (!m) return null;
    const lat = parseFloat(m[1]), lon = parseFloat(m[2]);
    return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? { lat, lon } : null;
  }
  const LRI = '\u2066', PDI = '\u2069';
  let geoState = null;   // null = المثال الافتراضي، وإلا [مفتاح، قيم...]
  function renderGeoMsg() {
    const t = geoState ? T.apply(null, geoState) : T('مثال: القاهرة الجديدة، أو الإحداثيات {0} (العرض ثم الطول).', LRI + '30.0444, 31.2357' + PDI);
    $('#geo-msg').textContent = t; $('#sb-msg').textContent = geoState ? t : '';
  }
  const geoMsg = (...a) => { geoState = a.length ? a : null; renderGeoMsg(); };
  // ينقل الخريطة إلى مكان. أرض مرسومة بلا إحداثيات تُوضع مركزها هناك، وموقع KMZ له إحداثياته فيُكتفى بتحريك العرض.
  function flyTo(lon, lat, spanM) {
    flyTo0(lon, lat, spanM); syncEnvLoc();
  }
  function flyTo0(lon, lat, spanM) {
    const p = pads(), k = Math.min(W - p.x, H - p.top - p.bot) / Math.max(200, spanM);
    if (st.geo) { const q = st.geo.proj.fwd(lon, lat); setView(q[0], q[1], k); return; }
    if (st.poly && !st.drawing) {
      const b = siteBounds(), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      const pr = IO.makeProjection(lon, lat), o = pr.inv(-cx, -cy);
      st.anchor = IO.makeProjection(o[0], o[1]); homeView(); return;
    }
    if (st.draft.length || st.bg) { const q = st.anchor.fwd(lon, lat); setView(q[0], q[1], k); return; }
    st.anchor = IO.makeProjection(lon, lat); setView(0, 0, k);
  }
  async function geocode(q) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=' + (isEn() ? 'en' : 'ar') + '&q=' + encodeURIComponent(q), { signal: ctl.signal });
      if (!r.ok) throw new Error('http'); const j = await r.json(); return j[0] || null;
    } finally { clearTimeout(t); }
  }
  async function goToPlace(inp) {
    const q = (inp || $('#geo-in')).value.trim();
    if (!q) { geoMsg('اكتب اسم مكان أو إحداثيات (خط العرض ثم خط الطول).'); return; }
    const c = parseLatLon(q);
    if (c) { flyTo(c.lon, c.lat, 1500); geoMsg('انتقلت إلى {0}', LRI + c.lat + ', ' + c.lon + PDI); return; }
    geoMsg('جارٍ البحث…');
    try {
      const r = await geocode(q);
      if (!r) { geoMsg('لم أجد هذا المكان. جرّب اسمًا آخر أو اكتب الإحداثيات.'); return; }
      const lat = +r.lat, lon = +r.lon; let span = 2500;
      if (r.boundingbox) { const bb = r.boundingbox.map(Number); span = Math.max(Math.abs(bb[1] - bb[0]) * 111320, Math.abs(bb[3] - bb[2]) * 111320 * Math.cos(lat * Math.PI / 180)); }
      flyTo(lon, lat, Math.min(60000, Math.max(1200, span * 1.15)));
      geoMsg('انتقلت إلى: {0}', String(r.display_name || q).split(/[,،]/).slice(0, 2).join(isEn() ? ',' : '،'));
    } catch (e) { geoMsg('تعذّر البحث بالاسم الآن. اكتب الإحداثيات بدلًا منه.'); }
  }

  /* ---------- الرسم اليدوي ---------- */
  function setSrc(v) { $('#src-' + v).checked = true; $('#pane-draw').hidden = v !== 'draw'; $('#pane-kmz').hidden = v !== 'kmz'; }
  function setDrawButtons() { $('#draw-idle').hidden = st.drawing; $('#draw-active').hidden = !st.drawing; $('#rand-area').hidden = st.drawing; $('#btn-finish').disabled = st.draft.length < 3; $('#btn-undo').disabled = !st.draft.length;
    $('#drawbar').hidden = !(st.drawing && st.draft.length); $('#db-finish').disabled = st.draft.length < 3; $('#db-undo').disabled = !st.draft.length; }
  function startDraw() {
    st.backup = { poly: st.poly, geo: st.geo, sample: st.sample };
    st.poly = null; st.geo = null; st.sample = false; st.res = null; st.paths = null; st.err = null; st.drawing = true; st.draft = []; st.adjust = false;
    hideTip(); setSrc('draw'); setDrawButtons(); renderAll(); draw(); cv.focus(); if (sheetOn()) setSheet('peek');
  }
  function finishDraw() {
    if (st.draft.length < 3) return;
    st.poly = st.draft.map(p => p.slice()); st.drawing = false; st.draft = []; st.backup = null;
    setDrawButtons(); replan(); if (sheetOn()) setSheet('half');
  }
  function cancelDraw() {
    if (st.backup) { st.poly = st.backup.poly; st.geo = st.backup.geo; st.sample = st.backup.sample; st.backup = null; }
    st.drawing = false; st.draft = []; setDrawButtons(); replan(); if (sheetOn() && st.sheet === 'peek') setSheet('half');
  }
  function undoPoint() { st.draft.pop(); setDrawButtons(); renderAll(); draw(); }
  function randomSite() {
    const m2 = Math.min(60000 * E.FEDDAN, Math.max(5 * E.FEDDAN, (parseFloat($('#f-randfed').value) || 25) * unitM2()));
    st.poly = E.randomSite(m2); st.geo = null; st.sample = false; st.drawing = false; st.draft = [];
    setSrc('draw'); setDrawButtons(); replan(); homeView();
  }

  /* ---------- التلميح عند التحويم ---------- */
  const tip = $('#tip');
  function hideTip() { tip.hidden = true; if (st.hover) { st.hover = null; draw(); } }
  const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const bbox = p => { if (!p._b) { let a = Infinity, b2 = Infinity, c2 = -Infinity, d = -Infinity; for (const q of p.o) { a = Math.min(a, q[0]); c2 = Math.max(c2, q[0]); b2 = Math.min(b2, q[1]); d = Math.max(d, q[1]); } p._b = [a, b2, c2, d]; } return p._b; };
  function hitTest(wx, wy, r) {
    if (!r) return null;
    const th = r.theta, c = Math.cos(th), s = Math.sin(th), x = wx * c + wy * s, y = -wx * s + wy * c;
    for (const cell of r.cells) {
      const b = cell.bb; if (x < b[0] || x > b[2] || y < b[1] || y > b[3] || !cell.fab.plots.length) continue;
      const lx = x - cell.tx, ly = y - cell.ty, toW = ring => ring.map(q => { const u = q[0] + cell.tx, v = q[1] + cell.ty; return [u * c - v * s, u * s + v * c]; });
      for (const p of cell.fab.plots) {   // أولًا: المسقط نفسه (يشمل أجنحة إغلاق الفناء)
        if (!p.fp) continue;
        const fb = p._fb || (p._fb = bbox({ o: p.fp }));
        if (lx < fb[0] || lx > fb[2] || ly < fb[1] || ly > fb[3] || !inRing(p.fp, lx, ly)) continue;
        return { plot: p, cat: p.cat, ring: toW(p.fp) };
      }
      for (const ct of cell.fab.court || []) {   // ثانيًا: الفناء المشترك
        const cb = bbox(ct); if (lx < cb[0] || lx > cb[2] || ly < cb[1] || ly > cb[3] || !inRing(ct.o, lx, ly) || ct.h.some(hh => inRing(hh, lx, ly))) continue;
        return { court: ct, cat: 'court', ring: toW(ct.o) };
      }
      for (const p of cell.fab.plots) {   // ثالثًا: القطعة (الارتداد الأمامي)
        const pb = bbox(p); if (lx < pb[0] || lx > pb[2] || ly < pb[1] || ly > pb[3] || !inRing(p.o, lx, ly)) continue;
        return { plot: p, cat: p.cat, ring: toW(p.fp || p.o) };
      }
    }
    return null;
  }
  function tipHtml(hit, r) {
    const o = r.opts;
    if (hit.cat === 'court') return '<b>' + T('فناء مشترك للسكان') + '</b>' + T('حديقة مغلقة بين مبنيي صفين متقابلين') + '<br>' + T('المساحة {0} م² · العرض {1} م', fmt(hit.court.area), fmt(2 * o.rear, 0));
    const p = hit.plot, cat = hit.cat, fp = p.fpArea;
    const f = floorsOf(cat), mixed = cat === 'a' || cat === 'b' || cat === 'c', com = mixed ? Math.min(o.comFloors, f) : 0, apf = p.apf || 0;
    let h = '<b>' + (cat === 's' ? T('مركز خدمات') : mixed ? T('مبنى مختلط الاستعمال') : T('عمارة سكنية')) + '</b>';
    h += cat === 's' ? T('تعليمي · صحي · ديني · تجاري · إداري') + '<br>' : mixed ? T('على {0}', { a: T('الطريق A'), b: T('الطريق B (ترام)'), c: T('الشارع C') }[cat]) + '<br>' : T('داخل المديول') + '<br>';
    h += T('{0} دور', f) + (com ? ' ' + T('({0} تجاري)', com) : '') + '<br>' + T('القطعة {0} م² · المسقط {1} م²', fmt(p.area), fmt(fp));
    if (cat !== 's') h += '<br>' + T('{0} شقة ({1} في الدور)', fmt((f - com) * apf), apf) + '<br>' + T('يطل خلفه على فناء مشترك');
    return h;
  }
  let hoverRaf = 0, hoverPt = null;
  function scheduleHover(p) {
    hoverPt = { x: p.x, y: p.y }; if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0; const q = hoverPt; if (!q || st.drawing || st.adjust || drag) { if (tip.hidden === false) hideTip(); return; }
      const r = st.res; if (!r) { if (!tip.hidden) hideTip(); return; }
      const k = st.view.k;
      if (r.grid.pw * k < 3) { if (!tip.hidden) hideTip(); return; }
      const w = s2w(q.x, q.y), hit = hitTest(w[0], w[1], r);
      if (!hit) { if (!tip.hidden || st.hover) hideTip(); return; }
      st.hover = { ring: hit.ring }; tip.innerHTML = tipHtml(hit, r); tip.hidden = false;
      const cr = cv.getBoundingClientRect(), sr = stage.getBoundingClientRect(), ox = cr.left - sr.left, oy = cr.top - sr.top;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      let x = q.x - tw - 14, y = q.y + 14; if (x < 8) x = q.x + 16; if (y + th > H - 8) y = q.y - th - 12;
      tip.style.left = ox + Math.max(8, x) + 'px'; tip.style.top = oy + Math.max(8, y) + 'px'; draw();
    });
  }

  /* ---------- مؤشر الفأرة واللمس (على اللوحتين) ---------- */
  const ptrs = new Map(); let drag = null, pinch = null;
  const pos = e => { const r = e.currentTarget.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function hitVertex(x, y) {
    if (!st.poly || st.geo || st.drawing || st.adjust) return -1;
    const v = st.view;
    for (let i = 0; i < st.poly.length; i++) if (Math.hypot(W / 2 + (st.poly[i][0] - v.cx) * v.k - x, H / 2 - (st.poly[i][1] - v.cy) * v.k - y) <= 11) return i;
    return -1;
  }
  const setCursor = c => cvs.forEach(el => { el.style.cursor = c; });
  function bindCanvas(c) {
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId); const p = pos(e); ptrs.set(e.pointerId, p); hideTip();
      if (ptrs.size === 2) { drag = null; const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; return; }
      if (st.adjust && st.bg) { drag = { type: 'bg', x: p.x, y: p.y, ox: st.bg.x, oy: st.bg.y, moved: false }; return; }
      const hv = hitVertex(p.x, p.y);
      drag = hv >= 0 ? { type: 'vtx', i: hv, x: p.x, y: p.y, moved: false } : { type: 'pan', x: p.x, y: p.y, cx: st.view.cx, cy: st.view.cy, moved: false };
    });
    c.addEventListener('pointermove', e => {
      const p = pos(e); if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, p);
      st.cursor = s2w(p.x, p.y);
      if (pinch && ptrs.size === 2) {
        const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        st.view.cx -= (mx - pinch.mx) / st.view.k; st.view.cy += (my - pinch.my) / st.view.k;
        zoomAt(mx, my, d / pinch.d); pinch = { d, mx, my }; return;
      }
      if (drag) {
        if (Math.hypot(p.x - drag.x, p.y - drag.y) > 5) drag.moved = true;
        if (drag.type === 'vtx' && drag.moved) { st.poly[drag.i] = s2w(p.x, p.y).map(v => Math.round(v * 10) / 10); st.sample = false; renderSiteInfo(); if (st.res) { st.hideRes = true; draw(); } else schedule(); }
        else if (drag.type === 'pan' && drag.moved) { st.view.cx = drag.cx - (p.x - drag.x) / st.view.k; st.view.cy = drag.cy + (p.y - drag.y) / st.view.k; }
        else if (drag.type === 'bg' && drag.moved) { st.bg.x = drag.ox + (p.x - drag.x) / st.view.k; st.bg.y = drag.oy - (p.y - drag.y) / st.view.k; }
      } else if (!st.drawing && !st.adjust) scheduleHover(p);
      setCursor(st.adjust ? 'move' : st.drawing ? 'crosshair' : (hitVertex(p.x, p.y) >= 0 ? 'pointer' : (drag && drag.moved ? 'grabbing' : 'grab')));
      draw();
    });
    const up = e => {
      const p = pos(e); ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
      if (drag && drag.type === 'vtx' && drag.moved && st.hideRes) { st.hideRes = false; schedule(); }
      if (drag && drag.type === 'bg' && drag.moved) renderBg();
      if (drag && !drag.moved && st.drawing && ptrs.size === 0) clickDraw(p);
      if (ptrs.size === 0) drag = null;
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => { st.cursor = null; hoverPt = null; hideTip(); draw(); });
    c.addEventListener('wheel', e => {
      e.preventDefault(); const p = pos(e), f = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015));
      if (st.adjust && st.bg) {   // في وضع الضبط تكبّر العجلة الصورة حول المؤشر
        const w = s2w(p.x, p.y), b = st.bg;
        b.x = w[0] + (b.x - w[0]) * f; b.y = w[1] + (b.y - w[1]) * f; b.w *= f; b.h *= f; renderBg(); draw(); return;
      }
      zoomAt(p.x, p.y, f);
    }, { passive: false });
  }
  bindCanvas(cv);
  function clickDraw(p) {
    const v = st.view;
    if (st.draft.length >= 3) {
      const f = st.draft[0];
      if (Math.hypot(W / 2 + (f[0] - v.cx) * v.k - p.x, H / 2 - (f[1] - v.cy) * v.k - p.y) < 14) { finishDraw(); return; }
    }
    if (!st.draft.length && !st.geo && !st.bg && tilesActive()) {   // أول نقطة: يُثبَّت مرجع الإسقاط عندها لتقليل التشوه مهما بعُد الموقع
      const w0 = s2w(p.x, p.y), ll = st.anchor.inv(w0[0], w0[1]), na = IO.makeProjection(ll[0], ll[1]);
      const c0 = st.anchor.inv(v.cx, v.cy), nc = na.fwd(c0[0], c0[1]);
      st.anchor = na; st.view = { cx: nc[0], cy: nc[1], k: v.k };
    }
    st.draft.push(s2w(p.x, p.y).map(x => Math.round(x * 10) / 10));
    setDrawButtons(); renderAll(); draw();
  }
  document.addEventListener('keydown', e => {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (st.drawing) {
      if (e.key === 'Enter') { e.preventDefault(); finishDraw(); }
      else if (e.key === 'Backspace') { e.preventDefault(); undoPoint(); }
      else if (e.key === 'Escape') cancelDraw();
    } else if (st.adjust && e.key === 'Escape') { st.adjust = false; renderBg(); renderHint(); draw(); }
  });

  /* ---------- KMZ ---------- */
  function say(text) { const m = $('#msg'); m.hidden = !text; m.textContent = text; }
  async function loadFile(f) {
    try {
      const buf = await f.arrayBuffer();
      const txt = await IO.kmlTextFromFile(buf, f.name);
      const feats = IO.parseKML(txt);
      if (!feats.length) { say(T('لم أجد مضلعًا في هذا الملف. ارسم الأرض في Google Earth كـ «مضلع» (Polygon) ثم احفظه KMZ.')); return; }
      const ovs = IO.parseGroundOverlays(txt);
      st.pendingOverlay = ovs.length ? { buf, ov: ovs[0] } : null;
      st.cands = feats;
      const sel = $('#pick-site'); sel.textContent = '';
      feats.forEach((ft, i) => { const op = document.createElement('option'); op.value = i; op.textContent = ft.name + ' (' + fmt(inUnit(ft.area), 1) + ' ' + unitWord() + ')'; sel.append(op); });
      $('#pick-wrap').hidden = feats.length < 2;
      useCandidate(0, f.name);
    } catch (err) {
      const c = err && err.message;
      say(c === 'not-zip' || c === 'no-kml' ? T('تعذّرت قراءة الملف. تأكد أنه KMZ أو KML صالح.') : c === 'no-inflate' ? T('المتصفح لا يدعم فك الضغط. احفظ الملف بصيغة KML وارفعه.') : T('تعذّرت قراءة الملف.'));
    }
  }
  function useCandidate(i, fileName) {
    const ft = st.cands[i];
    let lo = 0, la = 0; for (const p of ft.ring) { lo += p[0]; la += p[1]; }
    const proj = IO.makeProjection(lo / ft.ring.length, la / ft.ring.length);
    st.poly = ft.ring.map(p => proj.fwd(p[0], p[1]).map(v => Math.round(v * 100) / 100));
    st.geo = { proj, name: ft.name || fileName || 'KMZ', holes: ft.holes || 0 }; st.sample = false; st.drawing = false; st.draft = [];
    setDrawButtons(); replan(); homeView();
    if (st.pendingOverlay) applyOverlay(st.pendingOverlay, proj);
    else if (BM.available) { st.tilesOn = true; $('#bg-tiles').checked = true; renderBg(); draw(); }   // أرض بإحداثيات حقيقية: الصورة الحيّة مباشرة حيث تتوفر
  }
  $('#file-kmz').addEventListener('change', async e => { const f = e.target.files && e.target.files[0]; if (f) { setSrc('kmz'); await loadFile(f); } e.target.value = ''; });
  $('#pick-site').addEventListener('change', e => { useCandidate(+e.target.value); });
  let dragDepth = 0;
  stage.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; $('#drop').hidden = false; });
  stage.addEventListener('dragover', e => e.preventDefault());
  stage.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
  stage.addEventListener('drop', async e => {
    e.preventDefault(); dragDepth = 0; $('#drop').hidden = true; const f = e.dataTransfer && e.dataTransfer.files[0];
    if (!f) return;
    if (/^image\//.test(f.type)) loadBgImage(f); else { setSrc('kmz'); await loadFile(f); }
  });

  /* ---------- التصدير ---------- */
  function flash(text) {
    const n = $('#export-note'), keep = n.dataset.keep || n.textContent; n.dataset.keep = keep; n.textContent = text;
    clearTimeout(flash.t); flash.t = setTimeout(() => { n.textContent = keep; }, 4500);
  }
  async function save(filename, data, extra) {
    if (!st.dl) return;
    try { await st.dl.save({ filename, data }); flash(T('تم الحفظ.') + (extra ? ' ' + extra : '')); }
    catch (e) {
      const c = e && e.code;
      if (c === 'declined') return;
      if (c === 'rate_limited') flash(T('انتظر لحظة ثم أعد المحاولة.'));
      else if (c === 'host_unavailable' || c === 'unavailable' || c === 'not_granted' || c === 'capability_disabled' || c === 'capability_removed') { $('#export').hidden = true; }
      else flash(T('تعذّر الحفظ. أعد المحاولة.'));
    }
  }
  $('#btn-zip').addEventListener('click', async () => {
    if (!st.res) return;
    flash(T('جارٍ تجهيز الملف…'));
    const flat = E.flatten(st.res); let exp = flat, extra = '';
    if (flat.plots.length > 25000) { exp = Object.assign({}, flat, { plots: [] }); extra = T('لتقليل الحجم صُدّرت الطرق والمديولات دون القطع والمباني.'); }
    const files = [{ name: 'land-subdivision.dxf', text: IO.toDXF(exp, I18N.lang()) }];
    if (st.geo) files.push({ name: 'land-subdivision.kml', text: IO.toKML(exp, st.geo.proj, T('تقسيم الأراضي واختبار أثر الكود العمراني'), I18N.lang()) }, { name: 'land-subdivision.geojson', text: IO.toGeoJSON(exp, st.geo.proj, I18N.lang()) });
    save('land-subdivision.zip', new Blob([await IO.makeZip(files)], { type: 'application/zip' }), extra);
  });
  async function makePng() {
    const b = boundsOf(st.res.ring), bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    const w = 2400, h = Math.round(w * Math.min(1.1, Math.max(0.6, (bh + 120) / (bw + 120))));
    const k = Math.min((w - 240) / bw, (h - 300) / bh), v = { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2 - 20 / k, k };
    const oc = document.createElement('canvas'); oc.width = w; oc.height = h;
    const bm = bmOpts(BM.tainted, true);
    if (bm.tiles) await BM.prefetch(w, h, v, bm.tiles, 9000);
    drawTo(oc.getContext('2d'), w, h, 1, v, { legend: 26, northX: 120, scaleBottom: 70, labels: false, ui: 2.2, bm });
    return new Promise(res => oc.toBlob(b2 => res(b2), 'image/png'));
  }
  $('#btn-png').addEventListener('click', async () => {
    if (!st.res) return;
    flash(T('جارٍ تجهيز الصورة…'));
    const blob = await makePng();
    if (blob) save('land-subdivision.png', blob); else flash(T('تعذّر إنشاء الصورة.'));
  });

  /* ---------- ربط عناصر الشريط الجانبي ---------- */
  $$('input[name="src"]').forEach(i => i.addEventListener('change', () => { setSrc(val('src')); }));
  $$('input[name="cmode"]').forEach(i => i.addEventListener('change', () => { st.colorMode = val('cmode'); renderLegend(); renderStats(); draw(); }));
  $('#srv-on').addEventListener('change', () => { renderStatic(); schedule(); });
  $('#park-on').addEventListener('change', () => { renderStatic(); if (st.res) fastStats(); else schedule(); });
  $('#angle-auto').addEventListener('change', () => { renderStatic(); schedule(); });
  $('#f-angle').addEventListener('input', schedule);
  Object.values(F).forEach(inp => {
    const apply = () => { if (inp.dataset.k === 'rear') renderStatic(); if (RESTAT.has(inp.dataset.k) && st.res) fastStats(); else schedule(); };
    inp.addEventListener('input', () => {
      const v = parseFloat(inp.value), good = isFinite(v) && v >= +inp.min && v <= +inp.max;
      inp.closest('.fld').classList.toggle('bad', !good); if (good) apply();
    });
    inp.addEventListener('change', () => {
      let v = parseFloat(inp.value); const d = E.defaultsFor()[inp.dataset.k];
      if (!isFinite(v)) v = d; inp.value = Math.min(+inp.max, Math.max(+inp.min, v)); inp.closest('.fld').classList.remove('bad'); apply();
    });
  });
  $('#btn-start').addEventListener('click', startDraw);
  $('#btn-finish').addEventListener('click', finishDraw);
  $('#btn-undo').addEventListener('click', undoPoint);
  $('#btn-cancel').addEventListener('click', cancelDraw);
  $('#btn-random').addEventListener('click', randomSite);
  $('#z-in').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.5));
  $('#z-out').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.5));
  $('#z-fit').addEventListener('click', fitView);
  $('#z-km').addEventListener('click', km1View);
  $('#legend-reset').addEventListener('click', () => { st.custom = {}; readColors(); renderLegend(); draw(); });

  // الخلفية
  $('#bg-file').addEventListener('change', e => { const f = e.target.files && e.target.files[0]; if (f) loadBgImage(f); e.target.value = ''; });
  $('#bg-fade').addEventListener('input', e => setFade(+e.target.value));
  $('#bgq-fade').addEventListener('input', e => setFade(+e.target.value));
  $('#bg-hide').addEventListener('click', () => { if (st.bg) { st.bg.hidden = !st.bg.hidden; renderBg(); draw(); } });
  $('#bg-remove').addEventListener('click', () => { st.bg = null; st.adjust = false; st.fadeUser = null; renderBg(); renderHint(); draw(); });
  $('#bg-adjust').addEventListener('click', () => { if (!st.bg) return; st.adjust = !st.adjust; hideTip(); renderBg(); renderHint(); draw(); });
  $('#bg-scale').addEventListener('input', e => {
    const b = st.bg; if (!b) return; const sc = Math.pow(2, +e.target.value / 50);
    b.w = b.base.w * sc; b.h = b.base.h * sc; $('#bg-scale-v').textContent = Math.round(sc * 100) + '%'; draw();
  });
  $('#bg-rot').addEventListener('input', e => { if (!st.bg) return; st.bg.rot = +e.target.value * Math.PI / 180; $('#bg-rot-v').textContent = e.target.value + '°'; draw(); });
  $('#bg-tiles').addEventListener('change', e => { st.tilesOn = e.target.checked; if (st.tilesOn && st.fadeUser === null && !hasSite()) { /* ترك التخفيف تلقائيًا */ } renderBg(); draw(); });
  // الإحداثيات تُكتب من اليسار إلى اليمين كي لا ينعكس ترتيب خط العرض والطول
  for (const el of [$('#geo-in'), $('#sb-geo')]) el.addEventListener('input', () => { el.dir = el.value && /^[\s\d.,،+\-]*$/.test(el.value) ? 'ltr' : 'rtl'; });
  $('#geo-go').addEventListener('click', () => goToPlace($('#geo-in')));
  $('#sb-form').addEventListener('submit', e => { e.preventDefault(); goToPlace($('#sb-geo')); });
  $('#satchip').addEventListener('click', () => {
    if (BM.available) { st.tilesOn = true; $('#bg-tiles').checked = true; renderBg(); draw(); } else $('#bg-file').click();
  });
  $('#geo-in').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); goToPlace($('#geo-in')); } });

  /* ---------- اللغة: عربي ⇄ English ---------- */
  function applyLang(l) {
    I18N.set(l); I18N.applyDom();
    const en = l === 'en', root = document.documentElement;
    root.lang = l; root.dir = en ? 'ltr' : 'rtl';
    document.title = T('تقسيم الأراضي واختبار أثر الكود العمراني');
    const lb = $('#lang-btn'); lb.textContent = en ? 'ع' : 'EN'; lb.lang = en ? 'ar' : 'en';
    lb.setAttribute('aria-label', en ? 'التبديل إلى العربية' : 'Switch to English'); lb.title = en ? 'العربية' : 'English';
    st.hover = null; hideTip();
    if (!st.unitUser) setUnit(en ? 'ha' : 'fed', false);
    updateUnitUI(); renderRose(); syncEnvLoc();
    renderStatic(); setDrawButtons(); renderAll(); renderGeoMsg(); if (st.env.scan && st.res) runEnv(); draw();
    try { localStorage.setItem('lang', l); } catch (e) { /* التخزين غير متاح */ }
  }
  $('#lang-btn').addEventListener('click', () => applyLang(isEn() ? 'ar' : 'en'));

  /* ---------- وحدة المساحة ---------- */
  function setUnit(u, byUser) {
    if (u === st.unit) { if (byUser) st.unitUser = true; return; }
    const old = unitM2(); st.unit = u; if (byUser) st.unitUser = true;
    const f = $('#f-randfed'), v = parseFloat(f.value);
    if (isFinite(v)) { const nv = v * old / unitM2(); f.value = nv >= 50 ? Math.round(nv / 5) * 5 : Math.round(nv * 10) / 10; }
    f.min = 5 * E.FEDDAN / unitM2() >= 50 ? Math.round(5 * E.FEDDAN / unitM2()) : 5;
    updateUnitUI(); renderAll(); draw();
    if (byUser) { try { localStorage.setItem('unit', u); } catch (e) { /* التخزين غير متاح */ } }
  }
  function updateUnitUI() {
    const b = $('#unit-btn'), next = st.unit === 'ha' ? 'فدان' : 'هكتار';
    b.textContent = unitWord(); b.setAttribute('aria-label', T('تبديل وحدة المساحة إلى {0}', T(next))); b.title = b.getAttribute('aria-label');
    $('#rand-unit').textContent = unitWord();
  }
  $('#unit-btn').addEventListener('click', () => setUnit(st.unit === 'ha' ? 'fed' : 'ha', true));

  /* ---------- لوحة الإعدادات السفلية على الجوال ---------- */
  const side = $('#side'), grip = $('#grip');
  const sheetOn = () => matchMedia('(max-width:820px)').matches && !matchMedia('(max-height:520px) and (orientation:landscape)').matches;
  const sheetPx = () => { const h = window.innerHeight; return { peek: 96, half: Math.round(h * 0.44), full: Math.round(h * 0.9) }; };
  function setSheet(name, px) {
    if (!sheetOn()) { side.style.removeProperty('--sheet-h'); return; }
    st.sheet = name || st.sheet;
    side.style.setProperty('--sheet-h', (px !== undefined ? px : sheetPx()[st.sheet]) + 'px');
    grip.setAttribute('aria-expanded', st.sheet === 'peek' ? 'false' : 'true');
  }
  {
    let drag = null;
    grip.addEventListener('pointerdown', e => {
      if (!sheetOn()) return;
      grip.setPointerCapture(e.pointerId); drag = { y0: e.clientY, h0: side.offsetHeight, t0: performance.now(), moved: false, y: e.clientY, t: performance.now() };
      side.classList.add('dragging');
    });
    grip.addEventListener('pointermove', e => {
      if (!drag) return;
      const P = sheetPx(), h = Math.max(P.peek, Math.min(P.full, drag.h0 + drag.y0 - e.clientY));
      if (Math.abs(e.clientY - drag.y0) > 6) drag.moved = true;
      drag.vy = (drag.y - e.clientY) / Math.max(1, performance.now() - drag.t); drag.y = e.clientY; drag.t = performance.now();
      if (drag.moved) side.style.setProperty('--sheet-h', h + 'px');
    });
    const end = e => {
      if (!drag) return;
      const d = drag; drag = null; side.classList.remove('dragging');
      const P = sheetPx(), order = ['peek', 'half', 'full'];
      if (!d.moved) { setSheet(st.sheet === 'peek' ? 'half' : st.sheet === 'half' ? 'full' : 'half'); return; }
      const h = side.offsetHeight + (d.vy || 0) * 180;
      setSheet(order.reduce((a, k) => Math.abs(P[k] - h) < Math.abs(P[a] - h) ? k : a, 'half'));
    };
    grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
    grip.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSheet(st.sheet === 'peek' ? 'half' : st.sheet === 'half' ? 'full' : 'half'); } });
    window.addEventListener('resize', () => setSheet());
  }
  $('#db-finish').addEventListener('click', finishDraw);
  $('#db-undo').addEventListener('click', undoPoint);
  $('#db-cancel').addEventListener('click', cancelDraw);

  /* ---------- موقعي ---------- */
  function locateMe() {
    if (!navigator.geolocation) { geoMsg('هذا المتصفح لا يدعم تحديد الموقع.'); return; }
    geoMsg('جارٍ تحديد موقعك…');
    navigator.geolocation.getCurrentPosition(
      pos => { flyTo(pos.coords.longitude, pos.coords.latitude, 1500); geoMsg('انتقلت إلى موقعك الحالي.'); },
      err => (err && err.code === 1 ? geoMsg('لم يُسمح بتحديد الموقع. فعّله من إعدادات المتصفح.') : geoMsg('تعذّر تحديد موقعك الآن.')),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
  }
  $('#geo-me').addEventListener('click', locateMe);
  $('#sb-me').addEventListener('click', locateMe);

  /* ---------- الدراسة البيئية السريعة ---------- */
  const DIRS8 = ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي'];
  const dir8 = az => T(DIRS8[Math.round((((az % 360) + 360) % 360) / 45) % 8]);
  const D2R = Math.PI / 180, num = x => '<span class="num">' + x + '</span>';
  function siteLonLat() {
    const pts = st.poly && st.poly.length ? st.poly : [[0, 0]]; let cx = 0, cy = 0;
    for (const p of pts) { cx += p[0]; cy += p[1]; }
    const ll = projNow().inv(cx / pts.length, cy / pts.length); return { lon: ll[0], lat: ll[1] };
  }
  function syncEnvLoc() {
    if (!st.env.manualLoc) { const c = siteLonLat(); $('#env-lat').value = c.lat.toFixed(2); $('#env-lon').value = c.lon.toFixed(2); }
    $('#env-loc').textContent = st.env.manualLoc ? T('إحداثيات أدخلتَها يدويًا.') : st.geo ? T('الإحداثيات من ملف KMZ.') : st.sample ? T('أرض تجريبية: الإحداثيات افتراضية (القاهرة).') : T('الإحداثيات من مرجع الخريطة الحالي. عدّلها إن لزم.');
  }
  function currentRose() {
    return val('wsrc') === 'net' ? st.env.rose : Env.roseDominant(+$('#env-wdir').value, 35);
  }
  const SEASONS = { summer: [6, 7, 8, 9], winter: [12, 1, 2], spring: [3, 4, 5], all: null };
  function buildRoseFromRaw() {
    const r = st.env.raw; if (!r) { st.env.rose = null; return; }
    const ro = Env.roseFromSamples(r.dir, r.spd, r.time, SEASONS[$('#env-season').value]);
    st.env.rose = ro.source === 'none' ? null : ro;
  }
  function roseSvg(r) {
    const R = 64, c = 75, mx = Math.max.apply(null, r.freq) || 1, imax = r.freq.indexOf(mx);
    let g = '<circle cx="75" cy="75" r="' + R + '" fill="none" stroke="currentColor" stroke-opacity=".25"/><circle cx="75" cy="75" r="' + R / 2 + '" fill="none" stroke="currentColor" stroke-opacity=".18" stroke-dasharray="2 3"/>';
    for (let i = 0; i < 16; i++) {
      const len = 6 + (R - 8) * r.freq[i] / mx, a1 = (i * 22.5 - 9) * D2R, a2 = (i * 22.5 + 9) * D2R;
      const pt = (a, l) => (c + l * Math.sin(a)).toFixed(1) + ',' + (c - l * Math.cos(a)).toFixed(1);
      g += '<path d="M75,75 L' + pt(a1, len) + ' L' + pt(a2, len) + ' Z" fill="' + (i === imax ? 'var(--accent)' : 'currentColor') + '" fill-opacity="' + (i === imax ? '.85' : '.45') + '"/>';
    }
    return '<svg viewBox="0 0 150 150" role="img" aria-label="' + T('وردة الرياح (من أين تهب)') + '">' + g + '<text x="75" y="9" text-anchor="middle" font-size="10" fill="currentColor" font-weight="700">N</text></svg>';
  }
  function renderRose() {
    const r = currentRose(), box = $('#env-rose'), note = $('#env-wnote');
    box.hidden = !r; box.innerHTML = r ? roseSvg(r) : '';
    $('#ws-pane-man').hidden = val('wsrc') !== 'manual'; $('#ws-pane-net').hidden = val('wsrc') !== 'net';
    if (val('wsrc') === 'net') {
      if (!r) note.textContent = st.env.raw ? T('لا بيانات كافية لهذا الموسم.') : T('اضغط «جلب» لتحميل وردة الرياح، أو اختر الاتجاه يدويًا.');
      else note.textContent = T('{0} قراءة ساعية · الاتجاه السائد {1} ({2}% من الساعات)', fmt(r.n), dir8(r.dominant), fmt(Math.max.apply(null, r.freq) * 100));
    } else note.textContent = T('اتجاه تقريبي بتشتت ±35°. الشكل: وردة رياح افتراضية حول الاتجاه المختار.');
    $('#env-attr').hidden = !(val('wsrc') === 'net' && st.env.raw);
  }
  async function fetchWind() {
    const lat = parseFloat($('#env-lat').value), lon = parseFloat($('#env-lon').value), note = $('#env-wnote');
    if (!isFinite(lat) || !isFinite(lon)) { note.textContent = T('أدخل خط العرض وخط الطول.'); return; }
    const key = lat.toFixed(2) + ',' + lon.toFixed(2);
    if (!(st.env.raw && st.env.rawKey === key)) {
      note.textContent = T('جارٍ جلب بيانات الرياح…');
      const y = new Date().getUTCFullYear(), ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30000);
      try {
        const url = 'https://archive-api.open-meteo.com/v1/archive?latitude=' + lat.toFixed(3) + '&longitude=' + lon.toFixed(3) + '&start_date=' + (y - 3) + '-01-01&end_date=' + (y - 1) + '-12-31&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=GMT';
        const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error('http');
        const j = await r.json(), h = j.hourly;
        if (!h || !h.time || !h.wind_speed_10m || !h.wind_direction_10m) throw new Error('shape');
        st.env.raw = { time: h.time, spd: h.wind_speed_10m, dir: h.wind_direction_10m }; st.env.rawKey = key;
      } catch (e) { st.env.raw = null; note.textContent = T('تعذّر جلب بيانات الرياح (قد تكون الشبكة محجوبة في هذه الصفحة). اختر الاتجاه السائد يدويًا.'); return; }
      finally { clearTimeout(t); }
    }
    buildRoseFromRaw(); renderRose(); runEnv();
  }
  function envChart(sc, curTheta) {
    const w = 320, h = 130, L = 26, R = 8, Tp = 8, B = 22, X = th => L + (w - L - R) * th / 180, Y = v => Tp + (h - Tp - B) * (1 - v);
    const line = (k, col, dash, wd) => '<polyline fill="none" stroke="' + col + '" stroke-width="' + wd + '"' + (dash ? ' stroke-dasharray="4 3"' : '') + ' stroke-linejoin="round" points="' + sc.rows.map(r => X(r.theta).toFixed(1) + ',' + Y(r[k]).toFixed(1)).join(' ') + '"/>';
    let g = '';
    for (const v of [0, 0.5, 1]) g += '<line x1="' + L + '" x2="' + (w - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="currentColor" stroke-opacity=".2"/><text x="' + (L - 4) + '" y="' + (Y(v) + 3) + '" text-anchor="end" font-size="9" fill="currentColor">' + v + '</text>';
    for (const th of [0, 45, 90, 135, 180]) g += '<text x="' + X(th) + '" y="' + (h - 6) + '" text-anchor="middle" font-size="9" fill="currentColor">' + th + '°</text>';
    g += line('solar', 'var(--warn)', true, 1.6); if (sc.hasWind) g += line('wind', 'var(--ok)', true, 1.6); g += line('total', 'var(--accent)', false, 2.4);
    g += '<line x1="' + X(curTheta) + '" x2="' + X(curTheta) + '" y1="' + Tp + '" y2="' + (h - B) + '" stroke="currentColor" stroke-width="1.4" stroke-dasharray="1 3"/>';
    g += '<circle cx="' + X(sc.best.theta) + '" cy="' + Y(sc.best.total) + '" r="4.5" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.5"/>';
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">' + g + '</svg>';
  }
  function runEnv() {
    const out = $('#env-out');
    if (!st.res) { out.hidden = true; $('#env-wnote').textContent = T('ارسم أرضًا أولًا ثم حلّل.'); return; }
    const lat = parseFloat($('#env-lat').value);
    if (!isFinite(lat) || Math.abs(lat) > 66) { out.hidden = true; $('#env-loc').textContent = T('خط العرض خارج النطاق المدعوم (±66°).'); return; }
    const rose = currentRose(), prof = E.envProfile(st.res);
    const sc = Env.scan(prof, { lat, rose, mode: val('wmode'), wSun: +$('#env-w').value / 100, step: 5 });
    st.env.scan = sc; out.hidden = false;
    const cur = ((st.res.angle % 180) + 180) % 180, now = sc.at(cur), b = sc.best, d = Env.describe(b.theta);
    const sc2 = x => fmt(x, 2);
    $('#env-sum').innerHTML =
      '<b>' + T('الزاوية الأفضل: {0}°', num(fmt(b.theta))) + '</b> ' + T('(درجتها {0})', num(sc2(b.total))) + '<br>' +
      T('محور الصفوف يتجه {0}° عن الشمال، والواجهات الرئيسية تواجه {1} و{2}.', num(fmt(d.rowBearing)), dir8(d.facadeA), dir8(d.facadeB)) + '<br>' +
      T('الزاوية الحالية: {0}° (درجتها {1}).', num(fmt(cur)), num(sc2(now.total))) +
      (sc.hasWind ? '' : '<br>' + T('بلا بيانات رياح: الدرجة شمسية فقط.'));
    $('#env-chart').innerHTML = envChart(sc, cur);
    $('#env-leg').innerHTML = '<li style="color:var(--accent)"><i></i><span style="color:var(--ink)">' + T('الدرجة الكلية') + '</span></li><li style="color:var(--warn)"><i style="border-top-style:dashed"></i><span style="color:var(--ink)">' + T('الشمس') + '</span></li>' + (sc.hasWind ? '<li style="color:var(--ok)"><i style="border-top-style:dashed"></i><span style="color:var(--ink)">' + T('الرياح') + '</span></li>' : '');
    const top = $('#env-top'); top.textContent = '';
    sc.top.forEach(r => {
      const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'btn';
      bt.innerHTML = num(fmt(r.theta) + '°') + '<small>' + sc2(r.total) + '</small>';
      bt.setAttribute('aria-label', T('طبّق الزاوية {0}°', fmt(r.theta)));
      bt.addEventListener('click', () => applyEnvAngle(r.theta)); top.append(bt);
    });
    $('#env-apply').textContent = T('طبّق الزاوية الأفضل ({0}°)', fmt(b.theta));
    renderEnvDelta(); draw();
  }
  function renderEnvDelta() {
    const a = st.env.applied, n = $('#env-delta');
    if (!a) { n.textContent = ''; return; }
    n.textContent = T('بعد تطبيق {0}°: السكان {1} ← {2} ({3}%).', fmt(a.ang1), fmt(a.pop0), fmt(a.pop1), (a.d > 0 ? '+' : '') + fmt(a.d, 1));
  }
  function applyEnvAngle(th) {
    if (!st.res) return;
    const pop0 = st.res.stats.population;
    $('#angle-auto').checked = false; $('#f-angle').value = th; renderStatic();
    replan();
    const pop1 = st.res ? st.res.stats.population : 0;
    st.env.applied = { ang1: th, pop0, pop1, d: pop0 ? (pop1 - pop0) / pop0 * 100 : 0 };
    renderEnvDelta();
  }
  function envRefresh() {
    syncEnvLoc();
    if (!$('#env-out').hidden || st.env.scan) { if (st.res) runEnv(); else $('#env-out').hidden = true; }
  }
  $('#env-run').addEventListener('click', () => { if (val('wsrc') === 'net' && !st.env.rose) { fetchWind(); return; } runEnv(); });
  $('#env-fetch').addEventListener('click', fetchWind);
  $('#env-apply').addEventListener('click', () => { if (st.env.scan) applyEnvAngle(st.env.scan.best.theta); });
  $$('input[name="wsrc"]').forEach(i => i.addEventListener('change', () => { renderRose(); if (!$('#env-out').hidden) runEnv(); }));
  $$('input[name="wmode"]').forEach(i => i.addEventListener('change', () => { if (!$('#env-out').hidden) runEnv(); }));
  $('#env-wdir').addEventListener('change', () => { renderRose(); if (!$('#env-out').hidden) runEnv(); });
  $('#env-season').addEventListener('change', () => { buildRoseFromRaw(); renderRose(); if (!$('#env-out').hidden) runEnv(); });
  $('#env-w').addEventListener('input', e => { $('#env-w-v').textContent = e.target.value + '%'; if (!$('#env-out').hidden) runEnv(); });
  for (const id of ['#env-lat', '#env-lon']) $(id).addEventListener('input', () => { st.env.manualLoc = true; syncEnvLoc(); if (!$('#env-out').hidden) runEnv(); });

  /* ---------- مشاركة الصورة (الجوال) ---------- */
  if (navigator.share && navigator.canShare) $('#btn-share').hidden = false;
  $('#btn-share').addEventListener('click', async () => {
    if (!st.res) return;
    flash(T('جارٍ تجهيز الصورة…'));
    const blob = await makePng(); if (!blob) { flash(T('تعذّر إنشاء الصورة.')); return; }
    const file = new File([blob], 'land-subdivision.png', { type: 'image/png' });
    try { if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: T('تقسيم الأراضي واختبار أثر الكود العمراني') }); else flash(T('المشاركة غير مدعومة هنا. استخدم زر الصورة PNG.')); }
    catch (e) { if (e && e.name !== 'AbortError') flash(T('تعذّرت المشاركة.')); else flash(T('تم الإلغاء.')); }
  });

  /* ---------- التشغيل ---------- */
  I18N.scan();
  readColors();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { readColors(); renderLegend(); draw(); });
  new MutationObserver(() => { readColors(); renderLegend(); draw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  new ResizeObserver(() => { const first = W === 100; resize(); if (first) homeView(); }).observe(stage);
  applyDefaults();
  {   // اللغة: رابط ?lang=en ثم آخر اختيار محفوظ، وإلا العربية
    let l = new URLSearchParams(location.search).get('lang');
    if (l !== 'en' && l !== 'ar') { try { l = localStorage.getItem('lang'); } catch (e) { l = null; } }
    if (l !== 'en' && l !== 'ar') l = /^ar/i.test(navigator.language || 'ar') ? 'ar' : 'en';   // أول زيارة: لغة المتصفح
    try { const u = localStorage.getItem('unit'); if (u === 'ha' || u === 'fed') { st.unit = u; st.unitUser = true; } } catch (e) { /* التخزين غير متاح */ }
    if (l === 'en') applyLang('en');
  }
  updateUnitUI(); renderRose(); setSheet('half');
  renderStatic(); setDrawButtons(); replan(); resize(); homeView(); renderGeoMsg();
  if (window.innerWidth < 820 || window.innerHeight < 520) { $('#legendbox').open = false; $('#consts').open = false; }

  // البداية بصورة فضائية حيّة والرسم مفتوح (حيث يسمح المتصفح بتحميل الصور من الإنترنت)
  function bootOnline() {
    if (!st.sample || st.drawing || st.bg) return;   // بدأ المستخدم عمله قبل وصول نتيجة الاختبار
    st.tilesOn = true; $('#bg-tiles').checked = true;
    startDraw();
    const p = pads(); setView(0, 0, Math.min(W - p.x, H - p.top - p.bot) / 25000);   // منطقة القاهرة الكبرى نحو 25 كم، ومربع «اذهب إلى مكان» للانتقال
    setBgNote('الصورة الحيّة تبدأ كاملة الوضوح لتحدد الأرض، ثم تخفّ تلقائيًا بعد الرسم أو رفع KMZ. يمكنك ضبط التخفيف بالشريط على الخريطة.');
  }
  $('#sb-kmz').addEventListener('click', () => { setSrc('kmz'); $('#file-kmz').click(); });
  $('#sb-sample').addEventListener('click', () => { cancelDraw(); homeView(); });
  setTimeout(() => stage.classList.remove('boot'), 1500);
  BM.probe().then(ok => {
    $('#geo-wrap').hidden = !ok; $('#place-wrap').hidden = !ok; $('input[name="wsrc"]').closest('.seg').hidden = !ok;
    if (ok) { setBgNote('يمكنك رفع صورة فضائية خاصة، أو تفعيل الصور الحيّة وتحديد مكان الأرض.'); bootOnline(); }
    stage.classList.remove('boot'); renderBg();
  });

  // ميزة التصدير: داخل المنصة عبر قدرة downloads، وخارجها بتنزيل مباشر
  (async () => {
    try {
      const d = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
      if (d) { st.dl = d; $('#export').hidden = false; }
      else if (!window.claude) {
        st.dl = { save: async ({ filename, data }) => { const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; document.body.append(a); a.click(); a.remove(); } };
        $('#export').hidden = false;
      }
    } catch (e) { /* غير متاح */ }
  })();
})();
