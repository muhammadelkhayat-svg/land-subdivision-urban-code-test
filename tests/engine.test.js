// اختبارات محرك التخطيط (Node 18+): npm install ثم npm test
const test = require('node:test');
const assert = require('node:assert');
const CL = require('clipper-lib');
const E = require('../engine.js');

const S = 1000;
const C = p => p.map(q => ({ X: Math.round(q[0] * S), Y: Math.round(q[1] * S) }));
const area = ps => ps.reduce((a, p) => a + Math.abs(CL.Clipper.Area(p)), 0) / S / S;
function op(type, a, b) { const c = new CL.Clipper(); c.AddPaths(a, CL.PolyType.ptSubject, true); c.AddPaths(b, CL.PolyType.ptClip, true); const o = new CL.Paths(); c.Execute(type, o, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero); return o; }
const SITE = [[-800, -600], [900, -650], [1000, 500], [100, 700], [-900, 400]];

test('لا ارتداد جانبي وفناء مشترك مغلق بين صفين متقابلين', () => {
  const r = E.plan(SITE);
  assert.ok(r.ok);
  assert.strictEqual(r.opts.side, 0);
  assert.ok(r.stats.nCourt > 100 && r.stats.pctCourt > 0.05);
  const cell = r.cells.find(c => c.full), f = cell.fab;
  const fps = f.plots.filter(p => p.fp).map(p => C(p.fp));
  for (let i = 0; i < fps.length; i++) for (let j = i + 1; j < fps.length; j++)
    assert.ok(area(op(CL.ClipType.ctIntersection, [fps[i]], [fps[j]])) < 0.01, 'مسقطان متداخلان');
  const un = op(CL.ClipType.ctUnion, fps, []);
  assert.ok(area(op(CL.ClipType.ctIntersection, f.court.map(p => C(p.o)), un)) < 0.01, 'الفناء يتقاطع مع مبنى');
  assert.ok(f.plots.some(p => p.fp && p.fp.length > 4), 'لا أجنحة إغلاق للفناء');
});

test('الشقق والسكان: السكان = الشقق × 4.2 وإعادة الحساب متسقة', () => {
  const r = E.plan(SITE);
  assert.strictEqual(r.stats.population, Math.round(r.stats.apartments * E.PERSONS_PER_UNIT));
  const before = r.stats.apartments;
  E.restat(r, { fB: 14 }); assert.ok(r.stats.apartments > before);
  E.restat(r, { fB: r.opts.fB === 14 ? 8 : r.opts.fB }); assert.strictEqual(r.stats.apartments, before);
});

test('الفراغات الداخلية شوارع مشاة بعرض واحد، بلا فئة «شوارع مشتركة»', () => {
  const d = E.defaultsFor();
  assert.ok(!('livW' in d) && !('system' in d) && !('building' in d));
  const r = E.plan(SITE);
  const wide = E.plan(SITE, { pedW: 16 });
  assert.ok(r.ok && wide.ok);
  assert.ok(wide.stats.pedArea > r.stats.pedArea, 'عرض شوارع المشاة يحكم كل الفراغات الداخلية');
  assert.ok(wide.stats.apartments < r.stats.apartments);
  const fl = E.flatten(r);
  assert.ok(!('living' in fl.layers) && fl.layers.ped.length > 0);
  assert.ok(!('livArea' in r.stats));
});

test('توازن المساحات: كل المساحة محسوبة', () => {
  const s = E.plan(SITE).stats;
  const sum = s.pctRoads + s.pctWalk + s.pctPlots + s.pctGreen;
  assert.ok(Math.abs(sum - 1) < 0.02, 'مجموع النسب ' + sum);
});

test('التصدير المسطّح يحمل طبقة الأفنية', () => {
  const fl = E.flatten(E.plan(SITE));
  assert.ok(fl.layers.court.length > 100 && fl.plots.length > 1000);
});
