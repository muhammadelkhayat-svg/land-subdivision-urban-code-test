/* engine.js — محرك تقسيم الأراضي بالشبكة العمرانية
   مضلع الأرض (بالمتر) → طريق محيط + رتب طرق A/B/C + مديولات + قطع + مبانٍ بفناء مشترك + مساحات خضراء.
   يعتمد على Clipper (clipper-lib 6.4.2) للعمليات الهندسية. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('clipper-lib'));
  else root.Planner = factory(root.ClipperLib);
})(typeof self !== 'undefined' ? self : this, function (CL) {
  'use strict';

  const S = 1000;            // 1 م = 1000 وحدة صحيحة داخل Clipper
  const FEDDAN = 4200.83;    // م² في الفدان
  const PERSONS_PER_UNIT = 4.2;

  /* ---------- القيم الافتراضية ---------- */
  // fA..fI: أدوار المباني حسب الواجهة (A/B/C/داخل المديول)، fS: أدوار الخدمات، comFloors: الأدوار التجارية في المبنى المختلط
  const NET_DEFAULTS = {
    aSp: 4000, bSp: 1000, cSp: 500, wA: 60, wB: 36, wC: 24, pedW: 10, plaza: 40, shiftX: 0, shiftY: 0,
    fA: 12, fB: 8, fC: 6, fI: 4, fS: 3, comFloors: 1, srvOn: 1, srvSz: 100, srvSp: 400, aptArea: 140,
    hh: PERSONS_PER_UNIT,                      // متوسط حجم الأسرة (فرد/شقة)
    parkOn: 0, cars: 1, parkM2: 25             // مواقف السيارات (اختيارية): سيارات لكل شقة، ومساحة الموقف الإجمالية بممراته
  };
  const CATS = ['a', 'b', 'c', 'i', 's'];
  // الاشتراطات الافتراضية: مبانٍ متلاصقة جانبيًا (بلا ارتداد جانبي)، وارتداد خلفي 9 م يصنع فناءً مشتركًا عرضه 18 م بين ظهري صفين
  function defaultsFor() {
    return Object.assign({ plotW: 22, plotD: 26, front: 4, rear: 9, ringW: 12 }, NET_DEFAULTS);
  }

  /* ---------- هندسة عادية (أعداد حقيقية) ---------- */
  function ringArea(r) {
    let a = 0;
    for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
    return a / 2;
  }
  function ringLength(r) {
    let L = 0;
    for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; L += Math.hypot(q[0] - p[0], q[1] - p[1]); }
    return L;
  }
  function cleanRing(r) {
    const out = [];
    for (const p of r) {
      const l = out[out.length - 1];
      if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) > 0.01) out.push([p[0], p[1]]);
    }
    while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 0.01) out.pop();
    return out;
  }
  function segCross(a, b, c, d) {
    const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
  }
  function selfIntersects(r) {
    const n = r.length;
    for (let i = 0; i < n; i++) {
      const a = r[i], b = r[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        if (segCross(a, b, r[j], r[(j + 1) % n])) return true;
      }
    }
    return false;
  }
  // الاتجاه السائد للحدود (بزيادات 90°) بترجيح أطوال الأضلاع
  function dominantAngle(r) {
    let sx = 0, sy = 0;
    for (let i = 0, n = r.length; i < n; i++) {
      const p = r[i], q = r[(i + 1) % n];
      const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      sx += L * Math.cos(4 * a); sy += L * Math.sin(4 * a);
    }
    return Math.hypot(sx, sy) < 1e-9 ? 0 : Math.atan2(sy, sx) / 4;
  }
  function rotRing(r, ang) {   // تدوير حول نقطة الأصل
    const c = Math.cos(ang), s = Math.sin(ang);
    return r.map(p => [p[0] * c - p[1] * s, p[0] * s + p[1] * c]);
  }

  /* ---------- Clipper ---------- */
  function cpath(ring) {
    const p = ring.map(q => ({ X: Math.round(q[0] * S), Y: Math.round(q[1] * S) }));
    if (CL.Clipper.Area(p) < 0) p.reverse();
    return p;
  }
  const cring = path => path.map(q => [q.X / S, q.Y / S]);
  const pathArea = p => Math.abs(CL.Clipper.Area(p)) / S / S;
  function pathsArea(ps) { let a = 0; for (const p of ps) a += CL.Clipper.Area(p); return Math.abs(a) / S / S; }
  function offsetPaths(paths, d) {
    const co = new CL.ClipperOffset(3, 0.02 * S);
    co.AddPaths(paths, CL.JoinType.jtMiter, CL.EndType.etClosedPolygon);
    const out = new CL.Paths();
    co.Execute(out, Math.round(d * S));
    return out;
  }
  function boolOp(type, subj, clp) {
    const c = new CL.Clipper();
    c.AddPaths(subj, CL.PolyType.ptSubject, true);
    if (clp && clp.length) c.AddPaths(clp, CL.PolyType.ptClip, true);
    const out = new CL.Paths();
    c.Execute(type, out, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero);
    return out;
  }
  const inter = (a, b) => boolOp(CL.ClipType.ctIntersection, a, b);
  const diff = (a, b) => boolOp(CL.ClipType.ctDifference, a, b);
  const union = a => boolOp(CL.ClipType.ctUnion, a, null);
  function largest(paths) {
    let best = null, ba = 0;
    for (const p of paths) { const a = pathArea(p); if (a > ba) { ba = a; best = p; } }
    return best;
  }
  function bboxOfPaths(paths) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of paths) for (const q of p) {
      if (q.X < x0) x0 = q.X; if (q.X > x1) x1 = q.X; if (q.Y < y0) y0 = q.Y; if (q.Y > y1) y1 = q.Y;
    }
    return { x0, y0, x1, y1 };
  }
  const rectPath = (x0, y0, x1, y1) => [{ X: x0, Y: y0 }, { X: x1, Y: y0 }, { X: x1, Y: y1 }, { X: x0, Y: y1 }];
  const mm = v => Math.round(v * S);

  // مناطق مع ثقوب: [{o:ring, h:[ring]}]
  function toPolys(paths, minArea, unrotAng) {
    const c = new CL.Clipper();
    c.AddPaths(paths, CL.PolyType.ptSubject, true);
    const tree = new CL.PolyTree();
    c.Execute(CL.ClipType.ctUnion, tree, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero);
    const out = [];
    const fix = ring => (unrotAng ? rotRing(ring, unrotAng) : ring);
    const walk = nodes => {
      for (const n of nodes) {
        const poly = { o: cring(n.Contour()), h: [] };
        for (const hole of n.Childs()) { poly.h.push(cring(hole.Contour())); walk(hole.Childs()); }
        let a = Math.abs(ringArea(poly.o)); for (const h of poly.h) a -= Math.abs(ringArea(h));
        if (a >= (minArea || 0)) { poly.area = a; poly.o = fix(poly.o); poly.h = poly.h.map(fix); out.push(poly); }
      }
    };
    walk(tree.Childs());
    return out;
  }

  /* ---------- ملاءمة محور الشبكة داخل العرض/الارتفاع ---------- */
  function fitAxis(L, unit, gap) {
    const raw = (L + gap) / (unit + gap);
    let best = null;
    for (const n of new Set([Math.max(1, Math.floor(raw)), Math.max(1, Math.ceil(raw))])) {
      const size = (L - (n - 1) * gap) / n, ratio = size / unit, score = Math.abs(Math.log(Math.max(ratio, 1e-6)));
      if (!best || score < best.score) best = { n, size, ratio, score, off: 0 };
    }
    if (best.ratio < 0.82 || best.ratio > 1.22) {
      const n = Math.max(1, Math.floor(raw));
      const used = n * unit + (n - 1) * gap;
      best = { n, size: unit, off: Math.max(0, (L - used) / 2), ratio: 1 };
    }
    return best;
  }

  /* ---------- مراكز الخدمات ---------- */
  const inPaths = (paths, x, y) => paths.some(p => CL.Clipper.PointInPolygon({ X: Math.round(x), Y: Math.round(y) }, p) !== 0);
  // تدمج القطع المتجاورة داخل نافذة المركز: صف واحد من الكتلة أو الصفين معًا إن تطابق امتدادهما
  function mergeServices(list, acc, centers, half, Ir, key) {
    for (const p of list) {
      const cx = (p.xa + p.xb) / 2, cy = (p.ya + p.yb) / 2;
      for (const c of centers) if (Math.abs(cx - c.x) <= half && Math.abs(cy - c.y) <= half) { p.srv = true; break; }
    }
    const groups = new Map();
    for (const p of list) if (p.srv) { const g = p.r + '_' + p.c + '_' + p.h; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(p); }
    const blocks = new Map();
    for (const [g, arr] of groups) {
      arr.sort((u, v) => u.k - v.k);
      const sp = g.split('_').map(Number), runs = []; let cur = [arr[0]];
      for (let i = 1; i < arr.length; i++) { if (arr[i].k === arr[i - 1].k + 1) cur.push(arr[i]); else { runs.push(cur); cur = [arr[i]]; } }
      runs.push(cur);
      const kk = sp[0] + '_' + sp[1]; if (!blocks.has(kk)) blocks.set(kk, { 0: [], 1: [] });
      blocks.get(kk)[sp[2]] = runs;
    }
    const drop = new Set(), made = [];
    const build = (parts, h) => {
      let xa = Infinity, xb = -Infinity, ya = Infinity, yb = -Infinity;
      for (const q of parts) { xa = Math.min(xa, q.xa); xb = Math.max(xb, q.xb); ya = Math.min(ya, q.ya); yb = Math.max(yb, q.yb); }
      const pl = largest(inter([rectPath(xa, ya, xb, yb)], Ir)); if (!pl) return;
      for (const q of parts) { drop.add(q); acc.delete(key(q.r, q.c, q.h, q.k)); }
      made.push({ r: parts[0].r, c: parts[0].c, h, k: parts[0].k, xa, xb, ya, yb, plot: pl, pa: pathArea(pl), srv: true, cat: 's' });
    };
    for (const b of blocks.values()) {
      const used = new Set();
      for (const r0 of b[0]) {
        const m = b[1].find(r1 => r1[0].k === r0[0].k && r1[r1.length - 1].k === r0[r0.length - 1].k);
        if (m) { used.add(m); build(r0.concat(m), 2); } else if (r0.length > 1) build(r0, 0);
      }
      for (const r1 of b[1]) if (!used.has(r1) && r1.length > 1) build(r1, 1);
    }
    return list.filter(p => !drop.has(p)).concat(made);
  }
  /* ---------- نسيج القطع: شبكة مضاعفة الصفوف داخل منطقة (Ir) ---------- */
  // cfg: {pedW, gapV, vType, targetBl, plazaRect, rect, cls, srvCenters}
  function fabric(Ir, o, cfg) {
    const bb = bboxOfPaths(Ir);
    const X0 = bb.x0 / S, Y0 = bb.y0 / S, W = (bb.x1 - bb.x0) / S, H = (bb.y1 - bb.y0) / S;
    const frontOff = offsetPaths(Ir, -o.front);
    let nx0 = Math.max(1, Math.round(cfg.targetBl / o.plotW));
    const colFit = fitAxis(W, nx0 * o.plotW, cfg.gapV);
    const nx = Math.max(1, Math.round(colFit.size / o.plotW));
    const pw = colFit.size / nx;

    let nr, pd, rowFit; const gapsH = [];
    {   // صفّان مزدوجان تفصل بينهما شارع مشاة، وشارع مشاة آخر بين كل زوجين (فراغات داخلية بعرض واحد)
      rowFit = fitAxis(H, 4 * o.plotD + cfg.pedW, cfg.pedW);
      nr = 2 * rowFit.n; pd = (rowFit.size - cfg.pedW) / 4;
      for (let r = 0; r < nr - 1; r++) gapsH.push({ w: cfg.pedW, t: 'ped' });
    }
    const nc = colFit.n;
    const cols = [], rows = [];
    let cx = mm(X0 + colFit.off);
    for (let c = 0; c < nc; c++) {
      const x0 = cx, x1 = x0 + mm(colFit.size);
      const px = []; for (let k = 0; k <= nx; k++) px.push(x0 + Math.round((x1 - x0) * k / nx));
      cols.push({ x0, x1, px }); cx = x1 + mm(cfg.gapV);
    }
    let cy = mm(Y0 + rowFit.off);
    for (let r = 0; r < nr; r++) {
      const y0 = cy, y1 = y0 + mm(2 * pd);
      rows.push({ y0, y1, ym: y0 + Math.round((y1 - y0) / 2) });
      cy = y1 + (r < nr - 1 ? mm(gapsH[r].w) : 0);
    }

    const cellArea = pw * pd;
    const nomFp = Math.max(1, (pw - 2 * o.side) * (pd - o.front - o.rear));
    const MIN_DIM = 6, pr = cfg.plazaRect;
    const key = (r, c, h, k) => r + '_' + c + '_' + h + '_' + k;
    const acc = new Map(); let list = [];
    for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) for (let h = 0; h < 2; h++) {
      const ya = h === 0 ? rows[r].y0 : rows[r].ym, yb = h === 0 ? rows[r].ym : rows[r].y1;
      for (let k = 0; k < nx; k++) {
        const xa = cols[c].px[k], xb = cols[c].px[k + 1];
        if (xb <= bb.x0 || xa >= bb.x1 || yb <= bb.y0 || ya >= bb.y1) continue;
        if (pr && xb > pr.x0 && xa < pr.x1 && yb > pr.y0 && ya < pr.y1) continue;
        const pp = largest(inter([rectPath(xa, ya, xb, yb)], Ir));
        if (!pp) continue;
        const pa = pathArea(pp);
        if (pa < 0.6 * cellArea) continue;
        const fy0 = h === 0 ? ya + mm(o.front) : ya + mm(o.rear), fy1 = h === 0 ? yb - mm(o.rear) : yb - mm(o.front);
        const fx0 = xa + mm(o.side), fx1 = xb - mm(o.side);
        if (fx1 <= fx0 || fy1 <= fy0) continue;
        const fpp = largest(inter([rectPath(fx0, fy0, fx1, fy1)], frontOff));
        if (!fpp) continue;
        const fb = bboxOfPaths([fpp]);
        if (pathArea(fpp) < 0.5 * nomFp || (fb.x1 - fb.x0) / S < MIN_DIM || (fb.y1 - fb.y0) / S < MIN_DIM) continue;
        const rec = { r, c, h, k, xa, xb, ya, yb, plot: pp, pa };
        acc.set(key(r, c, h, k), rec); list.push(rec);
      }
    }
    // فئة الواجهة: القطع الخارجية المطلة على شوارع المديول تأخذ رتبة الشارع (A/B/C) وما عداها داخلي
    if (cfg.rect) {
      const RK = { a: 3, b: 2, c: 1 }, thr = 0.62 * Math.max(pw, pd), cr = cfg.rect, cc = cfg.cls;
      for (const p of list) {
        let best = null;
        const cand = (d, k) => { if (d <= thr && k && (!best || RK[k] > RK[best])) best = k; };
        cand(p.xa / S - cr.x0, cc.w); cand(cr.x1 - p.xb / S, cc.e); cand(p.ya / S - cr.y0, cc.s); cand(cr.y1 - p.yb / S, cc.n);
        p.cat = best || 'i';
      }
    }
    // مراكز الخدمات: قطع نافذة حول المركز تُدمج في قطع خدمية كبيرة
    if (cfg.srvCenters && cfg.srvCenters.length && o.srvOn) list = mergeServices(list, acc, cfg.srvCenters, mm(o.srvSz / 2), Ir, key);
    // أدوات إغلاق الفناء: وجود نصفي الصف معًا في العمود k، أو مركز خدمات يشغل نصفي الصف
    const pairAt = (r, c, k) => acc.has(key(r, c, 0, k)) && acc.has(key(r, c, 1, k));
    const srvBoth = (r, c, k) => { if (k < 0 || k >= nx) return false; const x0 = cols[c].px[k], x1 = cols[c].px[k + 1]; return list.some(q => q.srv && q.h === 2 && q.r === r && q.c === c && q.xa <= x0 + 1 && q.xb >= x1 - 1); };
    const capW = Math.min(pw, Math.max(6, pd - o.front - o.rear));
    for (const p of list) {   // مساقط المباني: بلا ارتداد جانبي، والمباني متلاصقة
      const sl = o.side, sr = o.side, both = p.h === 2;
      const fy0 = (p.h === 0 || both) ? p.ya + mm(o.front) : p.ya + mm(o.rear), fy1 = p.h === 0 ? p.yb - mm(o.rear) : p.yb - mm(o.front);
      p.fp = largest(inter([rectPath(p.xa + mm(sl), fy0, p.xb - mm(sr), fy1)], frontOff));
      // الشبكة العمرانية: عند طرفي صف مزدوج يُغلق الفناء بجناح عرضي يصل نصفي الصف
      if (!p.srv && p.h === 0 && p.fp && pairAt(p.r, p.c, p.k)) {
        const y0 = p.yb - mm(o.rear), y1 = p.yb + mm(o.rear), caps = [];
        if (!pairAt(p.r, p.c, p.k - 1) && !srvBoth(p.r, p.c, p.k - 1)) caps.push(rectPath(p.xa, y0, p.xa + mm(capW), y1));
        if (!pairAt(p.r, p.c, p.k + 1) && !srvBoth(p.r, p.c, p.k + 1)) caps.push(rectPath(p.xb - mm(capW), y0, p.xb, y1));
        if (caps.length) { const u = largest(union([p.fp].concat(inter(caps, frontOff)))); if (u) p.fp = u; }
      }
    }
    // الفناء المشترك = شرائح الارتداد الخلفي لكل القطع ناقص المباني وأجنحة الإغلاق
    let court = [];
    {
      const strips = [];
      for (const p of list) if (p.h <= 1) strips.push(p.h === 0 ? rectPath(p.xa, p.yb - mm(o.rear), p.xb, p.yb) : rectPath(p.xa, p.ya, p.xb, p.ya + mm(o.rear)));
      const fps = list.filter(p => p.fp).map(p => p.fp);
      if (strips.length && o.rear > 0) { court = inter(union(strips), Ir); if (fps.length) court = diff(court, union(fps)); }
    }
    // الشوارع: تُحفظ القطع التي يجاورها مبانٍ فقط
    const has = Array.from({ length: nr }, () => Array(nc).fill(false));
    for (const p of list) has[p.r][p.c] = true;
    const R = { street: [], ped: [] };
    const Hk = Array.from({ length: Math.max(0, nr - 1) }, () => Array(nc).fill(false));
    const Vk = Array.from({ length: nr }, () => Array(Math.max(0, nc - 1)).fill(false));
    for (let r = 0; r < nr - 1; r++) for (let c = 0; c < nc; c++)
      if (has[r][c] || has[r + 1][c]) { Hk[r][c] = true; R[gapsH[r].t].push(rectPath(cols[c].x0, rows[r].y1, cols[c].x1, rows[r + 1].y0)); }
    for (let r = 0; r < nr; r++) for (let c = 0; c < nc - 1; c++)
      if (has[r][c] || has[r][c + 1]) { Vk[r][c] = true; R[cfg.vType].push(rectPath(cols[c].x1, rows[r].y0, cols[c + 1].x0, rows[r].y1)); }
    const xType = 'ped';
    for (let r = 0; r < nr - 1; r++) for (let c = 0; c < nc - 1; c++)
      if (Hk[r][c] || Hk[r][c + 1] || Vk[r][c] || Vk[r + 1][c]) R[xType].push(rectPath(cols[c].x1, rows[r].y1, cols[c + 1].x0, rows[r + 1].y0));
    return { list, R, court, grid: { nr, nc, nx, pw, pd, bl: colFit.size, bd: rowFit.size } };
  }
  function finishFabric(Ir, fab) {
    const all = [].concat(fab.R.street, fab.R.ped);
    const streetsAllR = all.length ? inter(union(all), Ir) : [];
    const plotsR = union(fab.list.map(p => p.plot));
    const greenR = diff(diff(Ir, streetsAllR), plotsR);
    const byType = {};
    for (const t of ['street', 'ped']) byType[t] = fab.R[t].length ? inter(union(fab.R[t]), Ir) : [];
    return { streetsAllR, greenR, byType };
  }
  const sumBy = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const aptsPerFloor = (fp, o) => fp > 0 ? Math.max(1, Math.round(fp / o.aptArea)) : 0;
  /* ---------- الدالة الرئيسية ---------- */
  function plan(site, userOpts) {
    const o = Object.assign({}, defaultsFor(), userOpts || {});
    const dflt = defaultsFor();
    const num = k => { o[k] = Number(o[k]); if (!isFinite(o[k])) o[k] = dflt[k]; };
    ['plotW', 'plotD', 'front', 'rear', 'ringW', 'aSp', 'bSp', 'cSp', 'wA', 'wB', 'wC', 'pedW', 'plaza', 'shiftX', 'shiftY',
      'fA', 'fB', 'fC', 'fI', 'fS', 'comFloors', 'srvSz', 'srvSp', 'aptArea', 'hh', 'cars', 'parkM2'].forEach(num);
    o.srvOn = (o.srvOn === undefined || o.srvOn === null || o.srvOn === '') ? dflt.srvOn : (Number(o.srvOn) ? 1 : 0);
    o.parkOn = Number(o.parkOn) ? 1 : 0;
    for (const k of ['fA', 'fB', 'fC', 'fI', 'fS']) o[k] = Math.max(1, Math.round(o[k]));
    o.comFloors = Math.max(0, Math.round(o.comFloors)); o.srvSz = Math.max(30, o.srvSz); o.srvSp = Math.max(150, o.srvSp); o.aptArea = Math.max(40, o.aptArea);
    o.hh = Math.min(10, Math.max(1, o.hh)); o.cars = Math.min(4, Math.max(0, o.cars)); o.parkM2 = Math.min(60, Math.max(12, o.parkM2));
    o.plotW = Math.max(6, o.plotW); o.plotD = Math.max(8, o.plotD);
    o.front = Math.max(0, o.front); o.rear = Math.min(16, Math.max(0, o.rear)); o.side = 0;   // لا ارتداد جانبي: الارتداد الخلفي يصنع الفناء المشترك
    o.ringW = Math.max(4, o.ringW);

    const ring = cleanRing(site || []);
    if (ring.length < 3) return { error: 'few' };
    if (selfIntersects(ring)) return { error: 'selfx' };
    if (ringArea(ring) < 0) ring.reverse();
    const siteArea = ringArea(ring);
    if (siteArea < 1500) return { error: 'small' };
    if (siteArea / (o.plotW * o.plotD) > 250000) return { error: 'big' };
    return planNet(ring, o, siteArea);
  }

  function pickAngle(o, ring, I) {
    const manual = o.angle !== null && o.angle !== undefined && o.angle !== '' && isFinite(Number(o.angle));
    if (manual) return Number(o.angle) * Math.PI / 180;
    let theta = dominantAngle(ring);
    const probe = bboxOfPaths(I.map(p => cpath(rotRing(cring(p), -theta))));
    if ((probe.y1 - probe.y0) > (probe.x1 - probe.x0)) theta += Math.PI / 2;
    return theta;
  }

  /* ---------- الشبكة العمرانية: A كل 4 كم، B كل 1 كم (ترام)، C كل 500 م ---------- */
  // مواضع خطوط الشبكة على محور واحد: تُختار إزاحة لا تترك شرائح ضيقة عند الأطراف
  function lineLayout(lo, hi, C, shift, margin) {
    const L = hi - lo, inside = x => x > lo + margin && x < hi - margin;
    let best = null;
    for (let p = 0; p < C; p += 5) {
      const ps = []; for (let x = lo + p; x < hi; x += C) if (inside(x)) ps.push(x);
      let score, asym;
      if (!ps.length) { score = L; asym = 0; }
      else { const f = ps[0] - lo, l = hi - ps[ps.length - 1]; score = Math.min(f, l, C); asym = Math.abs(f - l); }
      if (!best || score > best.score + 1e-6 || (Math.abs(score - best.score) < 1e-6 && asym < best.asym)) best = { p, score, asym };
    }
    const p = (((best.p + shift) % C) + C) % C, out = [];
    for (let k = 0, x = lo + p; x < hi; k++, x += C) if (inside(x)) out.push({ pos: x, k });
    return out;
  }
  function classify(lines, center, aMult, bMult, top) {
    if (!lines.length) return;
    let ref = lines[0];
    for (const l of lines) if (Math.abs(l.pos - center) < Math.abs(ref.pos - center)) ref = l;
    for (const l of lines) {
      const d = (((l.k - ref.k) % aMult) + aMult) % aMult, e = (((l.k - ref.k) % bMult) + bMult) % bMult;
      let cls = d === 0 ? 'a' : (e === 0 ? 'b' : 'c');
      if (cls === 'a' && top !== 'a') cls = top === 'b' ? 'b' : 'c';
      if (cls === 'b' && top === 'c') cls = 'c';
      l.cls = cls;
    }
  }
  function chords(paths, axis, pos) {   // مقاطع الخط داخل المنطقة (م)
    const ts = [];
    for (const p of paths) for (let i = 0, n = p.length; i < n; i++) {
      const a = p[i], b = p[(i + 1) % n];
      const a1 = (axis === 'x' ? a.X : a.Y) / S, b1 = (axis === 'x' ? b.X : b.Y) / S;
      if ((a1 <= pos) === (b1 <= pos)) continue;
      const a2 = (axis === 'x' ? a.Y : a.X) / S, b2 = (axis === 'x' ? b.Y : b.X) / S;
      ts.push(a2 + (pos - a1) / (b1 - a1) * (b2 - a2));
    }
    ts.sort((u, v) => u - v);
    const out = []; for (let i = 0; i + 1 < ts.length; i += 2) out.push([ts[i], ts[i + 1]]);
    return out;
  }
  const emptyCats = () => { const t = {}; for (const c of CATS) t[c] = { n: 0, area: 0, fp: 0, apf: 0 }; return t; };
  // يعيد حساب إحصاءات الفئات لقالب خلية (يُستدعى عند تغيير مساحة الشقة دون إعادة التقسيم)
  function recat(fab, o) {
    const t = emptyCats();
    for (const p of fab.plots) { p.apf = aptsPerFloor(p.fpArea, o); const s = t[p.cat]; s.n++; s.area += p.area; s.fp += p.fpArea; s.apf += p.apf; }
    fab.stats.cats = t;
  }
  function makeCellFab(Ir, o, cfg) {
    const fab = fabric(Ir, o, cfg);
    const fin = finishFabric(Ir, fab);
    const plots = fab.list.map(p => ({ o: cring(p.plot), area: p.pa, fp: p.fp ? cring(p.fp) : null, fpArea: p.fp ? pathArea(p.fp) : 0, party: p.party, cat: p.srv ? 's' : (p.cat || 'i'), apf: 0 }));
    const ped = toPolys(fin.byType.ped, 0.5), green = toPolys(fin.greenR, 5), court = toPolys(fab.court || [], 3);
    const out = {
      plots, ped, green, court, region: toPolys(Ir, 0), grid: fab.grid,
      stats: {
        nPlots: plots.length, plotsArea: sumBy(plots, p => p.area), fpArea: sumBy(plots, p => p.fpArea), courtArea: sumBy(court, p => p.area), nCourt: court.length,
        pedArea: sumBy(ped, p => p.area), greenArea: sumBy(green, p => p.area), regionArea: pathsArea(Ir), cats: null
      }
    };
    recat(out, o);
    return out;
  }
  function stubFab(path) {
    const region = toPolys([path], 0), a = pathsArea([path]);
    return { plots: [], ped: [], green: region, court: [], region, grid: null,
      stats: { nPlots: 0, plotsArea: 0, fpArea: 0, courtArea: 0, nCourt: 0, pedArea: 0, greenArea: a, regionArea: a, cats: emptyCats() } };
  }
  function pieceCenter(piece) {   // مركز قطعة غير منتظمة (م مليمتر) داخلها
    let A = 0, cx = 0, cy = 0;
    for (let i = 0, n = piece.length; i < n; i++) {
      const p = piece[i], q = piece[(i + 1) % n], f = p.X * q.Y - q.X * p.Y;
      A += f; cx += (p.X + q.X) * f; cy += (p.Y + q.Y) * f;
    }
    if (Math.abs(A) < 1) return null;
    cx /= 3 * A; cy /= 3 * A;
    if (inPaths([piece], cx, cy)) return { x: Math.round(cx), y: Math.round(cy) };
    const bb = bboxOfPaths([piece]); let best = null;
    for (let i = 0; i <= 16; i++) for (let j = 0; j <= 16; j++) {
      const x = bb.x0 + (bb.x1 - bb.x0) * i / 16, y = bb.y0 + (bb.y1 - bb.y0) * j / 16;
      if (inPaths([piece], x, y)) { const d = Math.hypot(x - cx, y - cy); if (!best || d < best.d) best = { x: Math.round(x), y: Math.round(y), d }; }
    }
    return best ? { x: best.x, y: best.y } : null;
  }
  // استعمالات الشبكة العمرانية: سكني (داخلي) + مختلط (على A/B/C) + خدمات
  function netUse(cells, o) {
    const T = emptyCats();
    for (const cell of cells) { const cs = cell.fab.stats.cats; for (const c of CATS) { const t = T[c], s = cs[c]; t.n += s.n; t.area += s.area; t.fp += s.fp; t.apf += s.apf; } }
    const byCat = {}; let apartments = 0, gfaRes = 0, gfaCom = 0, gfaSrv = 0, nMixed = 0, nRes = 0, nSrv = 0, resFp = 0, nResFl = 0;
    for (const c of CATS) {
      const f = o['f' + c.toUpperCase()], mixed = c !== 'i' && c !== 's';
      const com = mixed ? Math.min(o.comFloors, f) : 0, resFl = c === 's' ? 0 : f - com;
      const apts = resFl * T[c].apf, gR = resFl * T[c].fp, gC = com * T[c].fp, gS = c === 's' ? f * T[c].fp : 0;
      byCat[c] = { n: T[c].n, area: T[c].area, fp: T[c].fp, floors: f, apts, gfaRes: gR, gfaCom: gC, gfaSrv: gS, kind: c === 's' ? 'srv' : (mixed ? 'mix' : 'res') };
      apartments += apts; gfaRes += gR; gfaCom += gC; gfaSrv += gS;
      if (c === 's') nSrv += T[c].n; else if (mixed) nMixed += T[c].n; else nRes += T[c].n;
      if (c !== 's') { resFp += T[c].fp; nResFl += resFl * T[c].fp; }
    }
    return {
      byCat, apartments, units: apartments, gfaRes, gfaCom, gfaSrv, gfa: gfaRes + gfaCom + gfaSrv, nMixed, nRes, nSrv,
      avgApt: apartments ? gfaRes / apartments : 0, population: Math.round(apartments * o.hh), resFp
    };
  }
  // مواقف السيارات (اختيارية): للشقق فقط. المساحة الإجمالية للموقف تشمل الممرات والمنحدرات.
  // الأقبية: عدد الطوابق تحت بصمات المباني السكنية والمختلطة، وبديلها موقف مكشوف يأخذ نسبةً من مساحة الأرض.
  function parkStats(u, o, siteArea) {
    if (!o.parkOn) return { parkSpaces: 0, parkArea: 0, parkLevels: 0, parkPct: 0 };
    const spaces = Math.ceil(u.apartments * o.cars), area = spaces * o.parkM2;
    return { parkSpaces: spaces, parkArea: area, parkLevels: u.resFp > 0 ? Math.ceil(area / u.resFp) : 0, parkPct: siteArea > 0 ? area / siteArea : 0 };
  }
  function normOpts(o, dflt) {
    const num = k => { o[k] = Number(o[k]); if (!isFinite(o[k])) o[k] = dflt[k]; };
    ['fA', 'fB', 'fC', 'fI', 'fS', 'comFloors', 'srvSz', 'srvSp', 'aptArea', 'hh', 'cars', 'parkM2'].forEach(num);
    o.srvOn = (o.srvOn === undefined || o.srvOn === null || o.srvOn === '') ? dflt.srvOn : (Number(o.srvOn) ? 1 : 0);
    o.parkOn = Number(o.parkOn) ? 1 : 0;
    for (const k of ['fA', 'fB', 'fC', 'fI', 'fS']) o[k] = Math.max(1, Math.round(o[k]));
    o.comFloors = Math.max(0, Math.round(o.comFloors)); o.srvSz = Math.max(30, o.srvSz); o.srvSp = Math.max(150, o.srvSp); o.aptArea = Math.max(40, o.aptArea);
    o.hh = Math.min(10, Math.max(1, o.hh)); o.cars = Math.min(4, Math.max(0, o.cars)); o.parkM2 = Math.min(60, Math.max(12, o.parkM2));
  }
  // تغيير الأدوار/مساحة الشقة لا يغيّر الهندسة: تُعاد الإحصاءات فقط
  function restat(res, userOpts) {
    if (!res || res.mode !== 'net') return false;
    const o = Object.assign({}, res.opts);
    for (const k of ['fA', 'fB', 'fC', 'fI', 'fS', 'comFloors', 'aptArea', 'hh', 'parkOn', 'cars', 'parkM2']) if (userOpts[k] !== undefined) o[k] = userOpts[k];
    normOpts(o, defaultsFor());
    res.opts = o;
    const seen = new Set();
    for (const c of res.cells) if (!seen.has(c.fab)) { seen.add(c.fab); recat(c.fab, o); }
    const u = netUse(res.cells, o), s = res.stats;
    Object.assign(s, u, { gfa: u.gfa, population: u.population, density: u.population / (s.siteArea / FEDDAN), far: u.gfa / s.siteArea }, parkStats(u, o, s.siteArea));
    return true;
  }

  function planNet(ring, o, siteArea) {
    const P = [cpath(ring)];
    const I = offsetPaths(P, -o.ringW);
    if (!I.length || pathsArea(I) < 2000) return { error: 'narrow' };
    const theta = pickAngle(o, ring, I);
    const Ir = I.map(p => cpath(rotRing(cring(p), -theta)));
    const bb = bboxOfPaths(Ir);
    const bx0 = bb.x0 / S, bx1 = bb.x1 / S, by0 = bb.y0 / S, by1 = bb.y1 / S;

    const cSp = Math.max(150, o.cSp);
    const bMult = Math.max(1, Math.round(o.bSp / cSp));
    const aMult = bMult * Math.max(1, Math.round(o.aSp / (cSp * bMult)));
    const width = { a: Math.min(o.wA, cSp * 0.6), b: Math.min(o.wB, cSp * 0.6), c: Math.min(o.wC, cSp * 0.6) };
    const TRAM_W = 8;
    const xl = lineLayout(bx0, bx1, cSp, o.shiftX, 60), yl = lineLayout(by0, by1, cSp, o.shiftY, 60);
    // أعلى رتبة تظهر في الموقع تتناسب مع اتساعه: لا يُفرض شارع A بعرض 60 م على موقع صغير
    const spanMax = Math.max(bx1 - bx0, by1 - by0);
    const top = spanMax >= 0.9 * aMult * cSp ? 'a' : (spanMax >= 1.5 * bMult * cSp ? 'b' : 'c');
    classify(xl, (bx0 + bx1) / 2, aMult, bMult, top); classify(yl, (by0 + by1) / 2, aMult, bMult, top);

    // الشرائط والخطوط
    const bands = { a: [], b: [], c: [] }, tramR = [], lines = [];
    const Y0 = bb.y0 - mm(5), Y1 = bb.y1 + mm(5), X0 = bb.x0 - mm(5), X1 = bb.x1 + mm(5);
    for (const l of xl) {
      const hw = width[l.cls] / 2;
      bands[l.cls].push(rectPath(mm(l.pos - hw), Y0, mm(l.pos + hw), Y1));
      if (l.cls === 'b') tramR.push(rectPath(mm(l.pos - TRAM_W / 2), Y0, mm(l.pos + TRAM_W / 2), Y1));
      for (const [u, v] of chords(Ir, 'x', l.pos)) lines.push({ cls: l.cls, a: [l.pos, u], b: [l.pos, v] });
    }
    for (const l of yl) {
      const hw = width[l.cls] / 2;
      bands[l.cls].push(rectPath(X0, mm(l.pos - hw), X1, mm(l.pos + hw)));
      if (l.cls === 'b') tramR.push(rectPath(X0, mm(l.pos - TRAM_W / 2), X1, mm(l.pos + TRAM_W / 2)));
      for (const [u, v] of chords(Ir, 'y', l.pos)) lines.push({ cls: l.cls, a: [u, l.pos], b: [v, l.pos] });
    }
    const roadsA = bands.a.length ? inter(union(bands.a), Ir) : [];
    const roadsB = bands.b.length ? diff(inter(union(bands.b), Ir), roadsA) : [];
    const roadsC = bands.c.length ? diff(diff(inter(union(bands.c), Ir), roadsA), roadsB) : [];
    const tramP = tramR.length ? diff(inter(union(tramR), Ir), roadsA) : [];
    const lenKm = cls => sumBy(lines.filter(l => l.cls === cls), l => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1])) / 1000;

    // الخلايا (المديولات) بين الشوارع
    // كل خلية: [من، إلى، رتبة الشارع عند البداية، رتبة الشارع عند النهاية] (الطريق المحيط يُعامل كرتبة C)
    const edges = (lines_, lo, hi) => {
      const out = []; let left = lo, lc = 'c';
      for (const l of lines_) { out.push([left, l.pos - width[l.cls] / 2, lc, l.cls]); left = l.pos + width[l.cls] / 2; lc = l.cls; }
      out.push([left, hi, lc, 'c']);
      return out.filter(e => e[1] - e[0] >= 40);
    };
    const xe = edges(xl, bx0, bx1), ye = edges(yl, by0, by1);
    const cfgBase = { net: true, pedW: o.pedW, gapV: o.pedW, vType: 'ped', targetBl: 115 };
    const tpl = new Map(), cells = [];
    let nFull = 0, nPart = 0;
    for (const [x0, x1, cw, ce] of xe) for (const [y0, y1, cs, cn] of ye) {
      const L = mm(x0), R = mm(x1), B = mm(y0), T = mm(y1);
      const cls = { w: cw, e: ce, s: cs, n: cn }, rect = { x0, y0, x1, y1 };
      const pieces = inter([rectPath(L, B, R, T)], Ir);
      if (!pieces.length) continue;
      const rectA = (R - L) * (T - B) / S / S;
      if (pieces.length === 1 && pathArea(pieces[0]) >= rectA - 0.5) {
        const w = R - L, h = T - B, key = Math.round(w / 100) + '_' + Math.round(h / 100) + '_' + cw + ce + cs + cn;
        let fab = tpl.get(key);
        if (!fab) {
          const pz = o.plaza > 0 ? { x0: Math.round(w / 2) - mm(o.plaza / 2), x1: Math.round(w / 2) + mm(o.plaza / 2), y0: Math.round(h / 2) - mm(o.plaza / 2), y1: Math.round(h / 2) + mm(o.plaza / 2) } : null;
          fab = makeCellFab([rectPath(0, 0, w, h)], o, Object.assign({ plazaRect: pz, rect: { x0: 0, y0: 0, x1: w / S, y1: h / S }, cls, srvCenters: o.srvOn ? [{ x: Math.round(w / 2), y: Math.round(h / 2) }] : null }, cfgBase));
          tpl.set(key, fab);
        }
        cells.push({ fab, tx: L / S, ty: B / S, bb: [x0, y0, x1, y1], full: true }); nFull++;
      } else {
        for (const piece of pieces) {
          const pa = pathArea(piece);
          if (pa < 3000) { cells.push({ fab: stubFab(piece), tx: 0, ty: 0, bb: bboxArr(piece), full: false }); continue; }
          const cen = o.srvOn && pa >= 0.45 * rectA ? pieceCenter(piece) : null;
          const pz = cen && o.plaza > 0 ? { x0: cen.x - mm(o.plaza / 2), x1: cen.x + mm(o.plaza / 2), y0: cen.y - mm(o.plaza / 2), y1: cen.y + mm(o.plaza / 2) } : null;
          cells.push({ fab: makeCellFab([piece], o, Object.assign({ plazaRect: pz, rect, cls, srvCenters: cen ? [cen] : null }, cfgBase)), tx: 0, ty: 0, bb: bboxArr(piece), full: false }); nPart++;
        }
      }
    }

    // الإحصاءات
    const acc = { nPlots: 0, plotsArea: 0, fpArea: 0, courtArea: 0, nCourt: 0, pedArea: 0, livArea: 0, greenArea: 0 };
    let minPlot = Infinity, maxPlot = 0;
    for (const c of cells) {
      const s = c.fab.stats;
      for (const k in acc) acc[k] += s[k];
      for (const p of c.fab.plots) { if (p.area < minPlot) minPlot = p.area; if (p.area > maxPlot) maxPlot = p.area; }
    }
    const ringPolys = toPolys(diff(P, I), 0.5);
    const ringArea_ = sumBy(ringPolys, p => p.area);
    const aA = pathsArea(roadsA), aB = pathsArea(roadsB), aC = pathsArea(roadsC);
    const accounted = ringArea_ + aA + aB + aC + acc.pedArea + acc.plotsArea + acc.greenArea;
    const greenArea = acc.greenArea + Math.max(0, siteArea - accounted);   // الفتات غير المرسوم يُحسب خضراء
    const use = netUse(cells, o);
    const stats = Object.assign({
      siteArea, perimeter: ringLength(ring), feddan: siteArea / FEDDAN, km2: siteArea / 1e6,
      nModules: nFull + nPart, nFull, nPart,
      nPlots: acc.nPlots, plotsArea: acc.plotsArea, avgPlot: acc.nPlots ? acc.plotsArea / acc.nPlots : 0,
      minPlot: acc.nPlots ? minPlot : 0, maxPlot,
      coverage: acc.plotsArea ? acc.fpArea / acc.plotsArea : 0,
      density: use.population / (siteArea / FEDDAN), far: use.gfa / siteArea,
      ringArea: ringArea_, areaA: aA, areaB: aB, areaC: aC, pedArea: acc.pedArea, greenArea,
      lenA: lenKm('a'), lenB: lenKm('b'), lenC: lenKm('c'),
      pctRoads: (ringArea_ + aA + aB + aC) / siteArea, pctWalk: acc.pedArea / siteArea,
      pctPlots: acc.plotsArea / siteArea, pctGreen: greenArea / siteArea, courtArea: acc.courtArea, nCourt: acc.nCourt, pctCourt: acc.courtArea / siteArea,
      aMult, bMult, cSp, top, nxl: xl.length, nyl: yl.length
    }, use, parkStats(use, o, siteArea));
    const firstFull = cells.find(c => c.fab.grid);
    const worldLines = lines.map(l => ({ cls: l.cls, a: rotRing([l.a], theta)[0], b: rotRing([l.b], theta)[0] }));
    return {
      ok: true, mode: 'net', opts: o, angle: theta * 180 / Math.PI, theta, ring, stats,
      layers: {
        ring: ringPolys, a: toPolys(roadsA, 1, theta), b: toPolys(roadsB, 1, theta), c: toPolys(roadsC, 1, theta), tram: toPolys(tramP, 1, theta)
      },
      ringMid: offsetPaths(P, -o.ringW / 2).map(cring), lines: worldLines, cells, widths: width,
      grid: firstFull ? firstFull.fab.grid : { pw: o.plotW, pd: o.plotD }
    };
  }
  function bboxArr(path) { const b = bboxOfPaths([path]); return [b.x0 / S, b.y0 / S, b.x1 / S, b.y1 / S]; }

  // يحوّل نتيجة الشبكة إلى قوائم عالمية جاهزة للتصدير
  function flatten(res) {
    if (res.mode !== 'net') return res;
    const th = res.theta, c = Math.cos(th), s = Math.sin(th);
    const tf = (r, tx, ty) => r.map(p => { const x = p[0] + tx, y = p[1] + ty; return [x * c - y * s, x * s + y * c]; });
    const L = { ring: res.layers.ring, a: res.layers.a, b: res.layers.b, c: res.layers.c, tram: res.layers.tram, ped: [], green: [], court: [] };
    const plots = []; let id = 0;
    for (const cell of res.cells) {
      const f = cell.fab, tx = cell.tx, ty = cell.ty;
      const mp = pl => ({ o: tf(pl.o, tx, ty), h: pl.h.map(h => tf(h, tx, ty)), area: pl.area });
      for (const pl of f.ped) L.ped.push(mp(pl));
      for (const pl of f.green) L.green.push(mp(pl));
      for (const pl of f.court || []) L.court.push(mp(pl));
      for (const p of f.plots) plots.push({ id: ++id, o: tf(p.o, tx, ty), area: p.area, fp: p.fp ? tf(p.fp, tx, ty) : null, fpArea: p.fpArea, cat: p.cat, srv: p.cat === 's', fl: res.opts['f' + p.cat.toUpperCase()] });
    }
    return { mode: 'net', ring: res.ring, layers: L, plots, opts: res.opts, stats: res.stats };
  }

  /* ---------- مدخلات الدراسة البيئية ----------
     مساحة الجدران الخارجية للمباني موزعة على اتجاه العمود الخارج منها (بالإطار المحلي للشبكة، صناديق 10°)،
     مع استبعاد الجدران الملاصقة لمبنى آخر (بلا ارتداد جانبي). وعروض وارتفاعات وأطوال الشوارع لكل رتبة.
     الشبكة المحلية: محور x = اتجاه الصفوف، وتُدوَّر إلى العالم بزاوية θ عكس عقارب الساعة من الشرق. */
  const FLOOR_H = 3.2;
  const pip = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  function envProfile(res) {
    if (!res || res.mode !== 'net') return null;
    const o = res.opts, s = res.stats, bins = new Array(36).fill(0), mult = new Map();
    for (const c of res.cells) mult.set(c.fab, (mult.get(c.fab) || 0) + 1);
    let wallTotal = 0;
    for (const [fab, m] of mult) {
      const fps = fab.plots.filter(p => p.fp && p.fp.length >= 3);
      const bbs = fps.map(p => { let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18; for (const q of p.fp) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; } return [x0, y0, x1, y1]; });
      fps.forEach((p, k) => {
        const h = o['f' + p.cat.toUpperCase()] * FLOOR_H, r = p.fp;
        let A = 0; for (let i = 0, n = r.length; i < n; i++) { const a = r[i], b = r[(i + 1) % n]; A += a[0] * b[1] - b[0] * a[1]; }
        const sg = A >= 0 ? 1 : -1;
        for (let i = 0, n = r.length; i < n; i++) {
          const a = r[i], b = r[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
          if (L < 0.5) continue;
          const nx = sg * dy / L, ny = -sg * dx / L, tx = (a[0] + b[0]) / 2 + nx * 0.3, ty = (a[1] + b[1]) / 2 + ny * 0.3;
          let shared = false;
          for (let j = 0; j < fps.length && !shared; j++) {
            if (j === k) continue;
            const bb = bbs[j]; if (tx < bb[0] || tx > bb[2] || ty < bb[1] || ty > bb[3]) continue;
            if (pip(fps[j].fp, tx, ty)) shared = true;
          }
          if (shared) continue;
          const deg = (Math.atan2(ny, nx) * 180 / Math.PI + 360) % 360, bi = Math.floor(deg / 10) % 36;
          bins[bi] += L * h * m; wallTotal += L * h * m;
        }
      });
    }
    const wd = k => Math.min(o['w' + k.toUpperCase()], o.cSp * 0.6);
    const fl = { a: o.fA, b: o.fB, c: o.fC, i: o.fI };
    const streets = [
      { id: 'a', W: wd('a'), H: fl.a * FLOOR_H, len: s.lenA },
      { id: 'b', W: wd('b'), H: fl.b * FLOOR_H, len: s.lenB },
      { id: 'c', W: wd('c'), H: (fl.c + fl.i) / 2 * FLOOR_H, len: s.lenC },
      { id: 'ped', W: o.pedW, H: fl.i * FLOOR_H, len: o.pedW > 0 ? s.pedArea / o.pedW / 1000 : 0 }
    ].filter(x => x.len > 0 && x.W > 0);
    return { walls: bins, wallTotal, streets, floorH: FLOOR_H };
  }

  /* ---------- مضلع عشوائي (نجمي: لا يتقاطع مع نفسه) ---------- */
  function mulberry32(a) {
    return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function randomSite(areaM2, seed) {
    const rnd = mulberry32(seed || (Math.random() * 1e9) | 0);
    const n = 8 + Math.floor(rnd() * 5);
    const aspect = 0.62 + rnd() * 0.38, rot = rnd() * Math.PI;
    let pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i + (rnd() - 0.5) * 0.5) / n * Math.PI * 2;
      const r = 0.72 + rnd() * 0.42;
      pts.push([Math.cos(a) * r, Math.sin(a) * r * aspect]);
    }
    pts = rotRing(pts, rot);
    const k = Math.sqrt(areaM2 / Math.abs(ringArea(pts)));
    pts = pts.map(p => [Math.round(p[0] * k), Math.round(p[1] * k)]);
    const ax = pts.reduce((s, p) => s + p[0], 0) / n, ay = pts.reduce((s, p) => s + p[1], 0) / n;
    return pts.map(p => [p[0] - Math.round(ax), p[1] - Math.round(ay)]);
  }

  return { plan, restat, flatten, envProfile, defaultsFor, randomSite, CATS, selfIntersects, ringArea, ringLength, cleanRing, FEDDAN, PERSONS_PER_UNIT };
});
