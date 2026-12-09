// تغطية الترجمة: كل نص عربي في الواجهة له مقابل إنجليزي، وبالعناصر النائبة نفسها
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const I = require('../i18n.js');
const IO = require('../io.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const AR = /[؀-ۿ]/;

function htmlKeys() {
  const body = read('index.html').split('<body>')[1].replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
  const out = new Set();
  for (const m of body.matchAll(/\s(?:placeholder|aria-label|title|alt)="([^"]*)"/g)) if (AR.test(m[1])) out.add(I.norm(m[1]));
  for (const m of body.matchAll(/>([^<>]+)</g)) if (AR.test(m[1])) out.add(I.norm(m[1]));
  return [...out];
}
function jsKeys() {
  const js = read('app.js'), out = new Set();
  for (const re of [/\bT\('((?:[^'\\]|\\.)*)'/g, /\bgeoMsg\('((?:[^'\\]|\\.)*)'/g, /\bsetBgNote\('((?:[^'\\]|\\.)*)'/g, /bgNote = \['((?:[^'\\]|\\.)*)'/g, /\bsay\('((?:[^'\\]|\\.)*)'/g])
    for (const m of js.matchAll(re)) { const k = m[1].replace(/\\'/g, "'"); if (AR.test(k)) out.add(k); }
  return [...out];
}

test('كل نص ثابت في الصفحة له ترجمة', () => {
  const miss = htmlKeys().filter(k => !(k in I.EN));
  assert.deepStrictEqual(miss, []);
});

test('كل نص في الشيفرة له ترجمة', () => {
  const miss = jsKeys().filter(k => !(k in I.EN) && !(k.trim() in I.EN));
  assert.deepStrictEqual(miss, []);
});

test('العناصر النائبة {n} متطابقة بين العربية والإنجليزية', () => {
  const ph = s => (s.match(/\{\d+\}/g) || []).sort().join();
  for (const [ar, en] of Object.entries(I.EN)) assert.strictEqual(ph(en), ph(ar), ar);
});

test('لا مفاتيح مهجورة: كل مفتاح يظهر في الصفحة أو الشيفرة', () => {
  const used = new Set([...htmlKeys(), ...jsKeys()].flatMap(k => [k, k.trim()]));
  const dead = Object.keys(I.EN).filter(k => !used.has(k) && !used.has(k.trim()));
  assert.deepStrictEqual(dead, []);
});

test('أسماء طبقات التصدير بالعربية والإنجليزية وبلا طبقات محذوفة', () => {
  for (const l of IO.LAYERS) assert.ok(AR.test(l.ar) && /[A-Za-z]/.test(l.en), l.key);
  assert.ok(!IO.LAYERS.some(l => ['living', 'parking', 'streets'].includes(l.key)));
});

test('T تستبدل العناصر النائبة وتعود للعربية', () => {
  I.set('en'); assert.strictEqual(I.T('{0} كم', 5), '5 km');
  I.set('ar'); assert.strictEqual(I.T('{0} كم', 5), '5 كم');
});

test('تحذير الفتحات: parseKML يحصي الحدود الداخلية ولا يغيّر الحلقة الخارجية', () => {
  const ring = '<LinearRing><coordinates>31,30,0 31.01,30,0 31.01,30.01,0 31,30.01,0 31,30,0</coordinates></LinearRing>';
  const hole = '<LinearRing><coordinates>31.002,30.002,0 31.004,30.002,0 31.004,30.004,0 31.002,30.002,0</coordinates></LinearRing>';
  const kml = n => '<kml><Placemark><name>أ</name><Polygon><outerBoundaryIs>' + ring + '</outerBoundaryIs>' + ('<innerBoundaryIs>' + hole + '</innerBoundaryIs>').repeat(n) + '</Polygon></Placemark></kml>';
  assert.strictEqual(IO.parseKML(kml(0))[0].holes, 0);
  const f = IO.parseKML(kml(2))[0];
  assert.strictEqual(f.holes, 2);
  assert.strictEqual(f.ring.length, 4);
});
