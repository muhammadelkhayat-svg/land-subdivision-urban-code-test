// اختبارات الدراسة البيئية السريعة
const test = require('node:test');
const assert = require('node:assert');
const Env = require('../env.js');
const E = require('../engine.js');
const SITE = [[-800, -600], [900, -650], [1000, 500], [100, 700], [-900, 400]];
const angDiff = (a, b) => Math.abs(((a - b + 90) % 180 + 180) % 180 - 90);

test('موضع الشمس: ظهر الانقلاب الصيفي والاعتدال عند خط عرض 30°', () => {
  const s = Env.sunPosition(30, 172, 12);
  assert.ok(Math.abs(s.alt - 83.4) < 0.6 && Math.abs(s.az - 180) < 1, JSON.stringify(s));
  const q = Env.sunPosition(30, 80, 12);
  assert.ok(Math.abs(q.alt - 60) < 1, JSON.stringify(q));
  const am = Env.sunPosition(30, 172, 8), pm = Env.sunPosition(30, 172, 16);
  assert.ok(am.az < 120 && pm.az > 240, 'الشمس شرقًا صباحًا وغربًا مساءً');
});

test('جدران شمالية/جنوبية فقط: أفضل زاوية شمسية تجعل الصفوف شرق–غرب', () => {
  const walls = new Array(36).fill(0); walls[9] = 100; walls[27] = 100;   // أعمدة نحو 90° (شمال) و270° (جنوب) عند θ=0
  const streets = [{ id: 'c', W: 24, H: 16, len: 4 }, { id: 'ped', W: 10, H: 12.8, len: 30 }];
  const r = Env.scan({ walls, streets }, { lat: 30 });
  assert.ok(angDiff(r.best.theta, 0) <= 10, 'الأفضل ' + r.best.theta);
  const d0 = r.at(0).load, d90 = r.at(90).load;
  assert.ok(d90 > d0 * 1.5, `حمل الواجهات الشرقية/الغربية ${d90} أكبر من ${d0}`);
});

test('على مخطط حقيقي: الأفضل شمسيًا صفوف شرق–غرب تقريبًا في مصر', () => {
  const prof = E.envProfile(E.plan(SITE, { angle: 0 }));
  assert.ok(prof.wallTotal > 1e5 && prof.streets.length >= 2);
  const r = Env.scan(prof, { lat: 30 });
  const bearing = Env.describe(r.best.theta).rowBearing;
  assert.ok(angDiff(bearing, 90) <= 25, 'محور الصفوف ' + bearing);
});

test('الرياح: التهوية تقرّب محور الصفوف من اتجاه الرياح (≤35°)، والحماية تبعده (≥45°)', () => {
  const rose = Env.roseDominant(315, 25);               // شمالية غربية
  const walls = new Array(36).fill(0); walls[9] = 100; walls[27] = 100;
  const prof = { walls, streets: [{ id: 'ped', W: 10, H: 12.8, len: 30 }] };
  const vent = Env.scan(prof, { lat: 30, rose, mode: 'vent', wSun: 0 });
  assert.ok(angDiff(Env.describe(vent.best.theta).rowBearing, 135) <= 35, 'التهوية: ' + vent.best.theta);
  const shel = Env.scan(prof, { lat: 30, rose, mode: 'shelter', wSun: 0 });
  assert.ok(angDiff(Env.describe(shel.best.theta).rowBearing, 135) >= 45, 'الحماية: ' + shel.best.theta);
});

test('وردة الرياح من عينات ساعية وتصفية الأشهر', () => {
  const dirs = [], sp = [], dates = [];
  for (let i = 0; i < 100; i++) { dirs.push(i < 70 ? 350 : 90); sp.push(5); dates.push(i < 50 ? '2024-07-10T00:00' : '2024-01-10T00:00'); }
  const all = Env.roseFromSamples(dirs, sp, dates, null);
  assert.strictEqual(all.n, 100); assert.ok(Math.abs(all.dominant - 360 % 360) < 23 || all.dominant === 0);
  const summer = Env.roseFromSamples(dirs, sp, dates, [6, 7, 8]);
  assert.strictEqual(summer.n, 50);
  assert.ok(Math.abs(all.w.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.strictEqual(Env.roseFromSamples([null, NaN], [1, 2], null, null).source, 'none');
});

test('الدرجة الكلية بين 0 و1 وبلا رياح يساوي الدرجة الشمسية', () => {
  const prof = E.envProfile(E.plan(SITE, { angle: 0 }));
  const r = Env.scan(prof, { lat: 25 });
  for (const x of r.rows) assert.ok(x.total >= 0 && x.total <= 1);
  assert.strictEqual(r.rows[3].total, r.rows[3].solar);
  assert.strictEqual(r.hasWind, false);
});

test('الإحداثيات المحلية: زاوية الشبكة تدير محور الصفوف بالمقدار نفسه', () => {
  const d = Env.describe(0), e = Env.describe(30);
  assert.strictEqual(d.rowBearing, 90); assert.strictEqual(d.facadeNames[0], 'N'); assert.strictEqual(d.facadeNames[1], 'S');
  assert.strictEqual(e.rowBearing, 60);
});
