/* io.js — قراءة KMZ/KML، الإسقاط إلى متر محلي، وتصدير KML / DXF / GeoJSON / ZIP */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlanIO = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- الإسقاط: خط الطول/العرض ⇄ متر محلي حول نقطة أصل ---------- */
  function scales(lat0) {
    const p = lat0 * Math.PI / 180;
    return {
      mLat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
      mLon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p)
    };
  }
  function makeProjection(lon0, lat0) {
    const sc = scales(lat0);
    return {
      lon0, lat0,
      fwd: (lon, lat) => [(lon - lon0) * sc.mLon, (lat - lat0) * sc.mLat],
      inv: (x, y) => [lon0 + x / sc.mLon, lat0 + y / sc.mLat]
    };
  }
  function ringAreaDeg(ring) {   // م² تقريبًا
    const lat0 = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const sc = scales(lat0);
    let a = 0;
    for (let i = 0, n = ring.length; i < n; i++) {
      const p = ring[i], q = ring[(i + 1) % n];
      a += (p[0] * sc.mLon) * (q[1] * sc.mLat) - (q[0] * sc.mLon) * (p[1] * sc.mLat);
    }
    return Math.abs(a) / 2;
  }

  /* ---------- قارئ ZIP (KMZ) ---------- */
  function readZipDirectory(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    }
    if (e < 0) throw new Error('not-zip');
    const n = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const td = new TextDecoder('utf-8');
    const files = [];
    for (let i = 0; i < n; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      files.push({
        method: dv.getUint16(p + 10, true), csize: dv.getUint32(p + 20, true),
        usize: dv.getUint32(p + 24, true), lho: dv.getUint32(p + 42, true),
        name: td.decode(u8.subarray(p + 46, p + 46 + nlen))
      });
      p += 46 + nlen + xlen + clen;
    }
    return { dv, files };
  }
  async function extractZipFile(u8, dir, f) {
    const nlen = dir.dv.getUint16(f.lho + 26, true), xlen = dir.dv.getUint16(f.lho + 28, true);
    const start = f.lho + 30 + nlen + xlen;
    const data = u8.subarray(start, start + f.csize);
    if (f.method === 0) return data;
    if (f.method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('no-inflate');
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    throw new Error('zip-method');
  }
  async function kmlTextFromFile(buf, fileName) {
    const u8 = new Uint8Array(buf);
    const isZip = u8.length > 3 && u8[0] === 0x50 && u8[1] === 0x4b;
    if (!isZip) return new TextDecoder('utf-8').decode(u8);
    const dir = readZipDirectory(u8);
    const kmls = dir.files.filter(f => /\.kml$/i.test(f.name) && !f.name.endsWith('/'));
    if (!kmls.length) throw new Error('no-kml');
    kmls.sort((a, b) => (/(^|\/)doc\.kml$/i.test(b.name) ? 1 : 0) - (/(^|\/)doc\.kml$/i.test(a.name) ? 1 : 0) || a.name.split('/').length - b.name.split('/').length);
    const bytes = await extractZipFile(u8, dir, kmls[0]);
    return new TextDecoder('utf-8').decode(bytes);
  }

  /* ---------- GroundOverlay: صورة فضائية داخل KMZ ---------- */
  function parseGroundOverlays(text) {
    const out = [], re = /<(?:\w+:)?GroundOverlay\b[\s\S]*?<\/(?:\w+:)?GroundOverlay>/gi;
    let m;
    const num = (b, tag) => { const r = new RegExp('<(?:\\w+:)?' + tag + '\\b[^>]*>\\s*([-+0-9.eE]+)\\s*<', 'i').exec(b); return r ? parseFloat(r[1]) : NaN; };
    while ((m = re.exec(text))) {
      const b = m[0], h = /<(?:\w+:)?href\b[^>]*>([\s\S]*?)<\/(?:\w+:)?href>/i.exec(b);
      const o = { href: h ? unCdata(h[1]) : '', north: num(b, 'north'), south: num(b, 'south'), east: num(b, 'east'), west: num(b, 'west'), rotation: num(b, 'rotation') };
      if (!isFinite(o.rotation)) o.rotation = 0;
      if (o.href && [o.north, o.south, o.east, o.west].every(isFinite)) out.push(o);
    }
    return out;
  }
  async function overlayBlob(buf, href) {   // يستخرج صورة الغطاء من الـ KMZ (أو null)
    const u8 = new Uint8Array(buf);
    if (!(u8.length > 3 && u8[0] === 0x50 && u8[1] === 0x4b) || /^https?:/i.test(href)) return null;
    const dir = readZipDirectory(u8), want = href.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
    const f = dir.files.find(x => x.name.toLowerCase() === want) || dir.files.find(x => x.name.toLowerCase().endsWith('/' + want.split('/').pop()));
    if (!f) return null;
    const bytes = await extractZipFile(u8, dir, f), ext = (f.name.split('.').pop() || '').toLowerCase();
    return new Blob([bytes], { type: ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/jpeg' });
  }

  /* ---------- قارئ KML (بدون DOM ليعمل في أي بيئة) ---------- */
  const unCdata = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();
  function parseCoords(txt) {
    const pts = [];
    for (const tok of txt.trim().split(/\s+/)) {
      const a = tok.split(',');
      const lon = parseFloat(a[0]), lat = parseFloat(a[1]);
      if (isFinite(lon) && isFinite(lat)) pts.push([lon, lat]);
    }
    return pts;
  }
  function closeAndClean(pts) {
    const out = [];
    for (const p of pts) { const l = out[out.length - 1]; if (!l || Math.abs(p[0] - l[0]) > 1e-9 || Math.abs(p[1] - l[1]) > 1e-9) out.push(p); }
    if (out.length > 1) { const a = out[0], b = out[out.length - 1]; if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) out.pop(); }
    return out;
  }
  function parseKML(text) {
    const feats = [];
    const re = /<(?:\w+:)?Placemark\b[\s\S]*?<\/(?:\w+:)?Placemark>/gi;
    let m, idx = 0;
    while ((m = re.exec(text))) {
      const block = m[0];
      const nm = /<(?:\w+:)?name\b[^>]*>([\s\S]*?)<\/(?:\w+:)?name>/i.exec(block);
      const name = nm ? unCdata(nm[1]) : '';
      const rings = [], hl = [];   // hl: عدد الفتحات (حدود داخلية) لكل حلقة
      const polyRe = /<(?:\w+:)?Polygon\b[\s\S]*?<\/(?:\w+:)?Polygon>/gi;
      let pm;
      while ((pm = polyRe.exec(block))) {
        const ob = /<(?:\w+:)?outerBoundaryIs\b[\s\S]*?<(?:\w+:)?coordinates\b[^>]*>([\s\S]*?)<\/(?:\w+:)?coordinates>/i.exec(pm[0]);
        if (ob) { rings.push(closeAndClean(parseCoords(ob[1]))); hl.push((pm[0].match(/<(?:\w+:)?innerBoundaryIs\b/gi) || []).length); }
      }
      const lineRe = /<(?:\w+:)?(?:LineString|LinearRing)\b[\s\S]*?<(?:\w+:)?coordinates\b[^>]*>([\s\S]*?)<\/(?:\w+:)?coordinates>/gi;
      let lm;
      const blockNoPoly = block.replace(/<(?:\w+:)?Polygon\b[\s\S]*?<\/(?:\w+:)?Polygon>/gi, '');
      while ((lm = lineRe.exec(blockNoPoly))) {
        const pts = parseCoords(lm[1]);
        if (pts.length >= 4) {
          const a = pts[0], b = pts[pts.length - 1];
          const lat0 = a[1], sc = scales(lat0);
          const gap = Math.hypot((a[0] - b[0]) * sc.mLon, (a[1] - b[1]) * sc.mLat);
          if (gap < 5) { rings.push(closeAndClean(pts)); hl.push(0); }
        }
      }
      rings.forEach((r, i) => {
        if (r.length >= 3) feats.push({ name: name || ('أرض ' + (++idx)), ring: r, area: ringAreaDeg(r), holes: hl[i] });
      });
    }
    feats.sort((a, b) => b.area - a.area);
    return feats;
  }

  /* ---------- أدوات التصدير ---------- */
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const ringSigned = r => { let a = 0; for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  const orient = (r, ccw) => ((ringSigned(r) > 0) === ccw ? r : r.slice().reverse());

  const LAYERS = [
    { key: 'site', dxf: 'SITE', color: 1, ar: 'حدود الأرض', en: 'Site boundary', kml: 'ff223bc2', fill: '00000000', line: 3 },
    { key: 'ring', dxf: 'RING_ROAD', color: 8, ar: 'الطريق المحيط', en: 'Perimeter road', kml: 'ff4a4a4a', fill: 'cc6b6b6b', line: 1 },
    { key: 'a', dxf: 'ROAD_A', color: 250, ar: 'الطريق A (رئيسي)', en: 'Road A (arterial)', kml: 'ff2a2a2a', fill: 'cc3e3e3e', line: 1 },
    { key: 'b', dxf: 'ROAD_B', color: 8, ar: 'الطريق B (ترام)', en: 'Road B (tram)', kml: 'ff444444', fill: 'cc58606a', line: 1 },
    { key: 'c', dxf: 'ROAD_C', color: 9, ar: 'الشارع C (سيارات)', en: 'Street C (vehicular)', kml: 'ff666666', fill: 'cc7c8993', line: 1 },
    { key: 'tram', dxf: 'TRAM', color: 4, ar: 'حرم الترام', en: 'Tram right-of-way', kml: 'ff7e8a1a', fill: 'cc7e8a1a', line: 1 },
    { key: 'ped', dxf: 'PEDESTRIAN', color: 41, ar: 'شوارع المشاة (فراغات داخلية)', en: 'Pedestrian streets (internal spaces)', kml: 'ffa3b6c2', fill: 'cccfdde5', line: 1 },
    { key: 'plots', dxf: 'PLOTS', color: 2, ar: 'قطع الأراضي', en: 'Plots', kml: 'ff3a3a3a', fill: '44ffffff', line: 1 },
    { key: 'buildings', dxf: 'BUILDINGS', color: 2, ar: 'مسقط المباني السكنية', en: 'Residential building footprints', kml: 'ff3e9ab5', fill: 'cc8ed5eb', line: 1 },
    { key: 'bld_mix', dxf: 'BUILDINGS_MIXED', color: 30, ar: 'مباني مختلطة الاستعمال (تجاري + سكني)', en: 'Mixed-use buildings (commercial + residential)', kml: 'ff3a65b2', fill: 'cc5f92e0', line: 1 },
    { key: 'bld_srv', dxf: 'BUILDINGS_SERVICES', color: 200, ar: 'مباني الخدمات', en: 'Service buildings', kml: 'ff90525f', fill: 'ccb57b8a', line: 1 },
    { key: 'court', dxf: 'COURTYARDS', color: 92, ar: 'أفنية مشتركة (حدائق السكان)', en: 'Shared courtyards (residents’ gardens)', kml: 'ff637f3f', fill: 'ccaac786', line: 1 },
    { key: 'green', dxf: 'GREEN', color: 3, ar: 'ساحات ومساحات خضراء', en: 'Plazas and green space', kml: 'ff4a7f4f', fill: 'cca0cba8', line: 1 }
  ];
  const lname = (l, lang) => (lang === 'en' ? l.en : l.ar);

  // كل الطبقات كمجموعات حلقات: {key: [{o, h[]}]}
  function collect(res, lang) {
    const en = lang === 'en';
    const lay = res.layers || {};
    const polys = {
      site: [{ o: res.ring, h: [] }],
      plots: res.plots.map(p => ({ o: p.o, h: [], name: (en ? 'Plot ' : 'قطعة ') + p.id, area: p.area })),
      buildings: [], bld_mix: [], bld_srv: []
    };
    const fl = p => (p.fl ? ' — ' + p.fl + (en ? ' floors' : ' أدوار') : '');
    for (const p of res.plots) {
      if (!p.fp) continue;
      const mixed = p.cat === 'a' || p.cat === 'b' || p.cat === 'c';
      const key = p.srv || p.cat === 's' ? 'bld_srv' : (mixed ? 'bld_mix' : 'buildings');
      polys[key].push({ o: p.fp, h: [], name: (key === 'bld_srv' ? (en ? 'Services ' : 'خدمات ') : key === 'bld_mix' ? (en ? 'Mixed-use building ' : 'مبنى مختلط ') : (en ? 'Building ' : 'مبنى ')) + p.id + fl(p), area: p.fpArea });
    }
    for (const l of LAYERS) if (!polys[l.key]) polys[l.key] = lay[l.key] || [];
    return polys;
  }

  function toKML(res, proj, title, lang) {
    const L = collect(res, lang);
    const g = (x, y) => { const q = proj.inv(x, y); return q[0].toFixed(8) + ',' + q[1].toFixed(8) + ',0'; };
    const ringXml = r => '<LinearRing><coordinates>' + r.concat([r[0]]).map(p => g(p[0], p[1])).join(' ') + '</coordinates></LinearRing>';
    let x = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + esc(title) + '</name>\n';
    for (const l of LAYERS) x += '<Style id="' + l.key + '"><LineStyle><color>' + l.kml + '</color><width>' + l.line + '</width></LineStyle><PolyStyle><color>' + l.fill + '</color></PolyStyle></Style>\n';
    for (const l of LAYERS) {
      const items = L[l.key]; if (!items || !items.length) continue;
      x += '<Folder><name>' + esc(lname(l, lang)) + '</name>\n';
      items.forEach((p, i) => {
        x += '<Placemark><name>' + esc(p.name || lname(l, lang) + ' ' + (i + 1)) + '</name>' + (p.area ? '<description>' + esc((lang === 'en' ? 'Area: ' + p.area.toFixed(1) + ' m²' : 'المساحة: ' + p.area.toFixed(1) + ' م²')) + '</description>' : '') + '<styleUrl>#' + l.key + '</styleUrl><Polygon><tessellate>1</tessellate><outerBoundaryIs>' + ringXml(orient(p.o, true)) + '</outerBoundaryIs>';
        for (const h of p.h) x += '<innerBoundaryIs>' + ringXml(orient(h, false)) + '</innerBoundaryIs>';
        x += '</Polygon></Placemark>\n';
      });
      x += '</Folder>\n';
    }
    return x + '</Document></kml>\n';
  }

  function toGeoJSON(res, proj, lang) {
    const L = collect(res, lang);
    const conv = r => { const c = r.map(p => proj.inv(p[0], p[1])); c.push(c[0]); return c; };
    const features = [];
    for (const l of LAYERS) for (const [i, p] of (L[l.key] || []).entries()) {
      features.push({
        type: 'Feature',
        properties: { layer: l.dxf, name: p.name || '', area_m2: p.area ? Math.round(p.area * 10) / 10 : undefined },
        geometry: { type: 'Polygon', coordinates: [conv(orient(p.o, true))].concat(p.h.map(h => conv(orient(h, false)))) }
      });
    }
    return JSON.stringify({ type: 'FeatureCollection', features });
  }

  // DXF بصيغة R12 (يفتحها AutoCAD وبرامج CAD/GIS كلها)، الوحدة متر
  function toDXF(res, lang) {
    const L = collect(res, lang);
    const f = v => (Math.round(v * 1000) / 1000).toString();
    let s = '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n0\nENDSEC\n';
    s += '0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLTYPE\n70\n1\n0\nLTYPE\n2\nCONTINUOUS\n70\n0\n3\nSolid line\n72\n65\n73\n0\n40\n0.0\n0\nENDTAB\n';
    s += '0\nTABLE\n2\nLAYER\n70\n' + LAYERS.length + '\n';
    for (const l of LAYERS) s += '0\nLAYER\n2\n' + l.dxf + '\n70\n0\n62\n' + l.color + '\n6\nCONTINUOUS\n';
    s += '0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n';
    for (const l of LAYERS) {
      for (const p of (L[l.key] || [])) for (const r of [p.o].concat(p.h)) {
        s += '0\nPOLYLINE\n8\n' + l.dxf + '\n66\n1\n70\n1\n';
        for (const q of r) s += '0\nVERTEX\n8\n' + l.dxf + '\n10\n' + f(q[0]) + '\n20\n' + f(q[1]) + '\n30\n0\n';
        s += '0\nSEQEND\n8\n' + l.dxf + '\n';
      }
    }
    return s + '0\nENDSEC\n0\nEOF\n';
  }

  /* ---------- ZIP (تخزين بدون ضغط) ---------- */
  let crcTable = null;
  function crc32(u8) {
    if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; } }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  async function deflateRaw(data) {
    if (typeof CompressionStream === 'undefined') return null;
    try {
      const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch (e) { return null; }
  }
  async function makeZip(files) {   // files: [{name, text}] — يضغط بـ deflate إن توفر وإلا يخزّن
    const te = new TextEncoder(), parts = [], central = [];
    let off = 0;
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = te.encode(f.name), raw = te.encode(f.text), crc = crc32(raw);
      const z = await deflateRaw(raw), data = z && z.length < raw.length ? z : raw, method = data === raw ? 0 : 8;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true);
      lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, raw.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true);
      ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true); ch.setUint32(24, raw.length, true); ch.setUint16(28, name.length, true);
      ch.setUint32(42, off, true);
      central.push(new Uint8Array(ch.buffer), name);
      off += 30 + name.length + data.length;
    }
    let csize = 0; for (const c of central) csize += c.length;
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, csize, true); end.setUint32(16, off, true);
    const all = parts.concat(central, [new Uint8Array(end.buffer)]);
    let total = 0; for (const a of all) total += a.length;
    const out = new Uint8Array(total); let p = 0;
    for (const a of all) { out.set(a, p); p += a.length; }
    return out;
  }

  return { parseGroundOverlays, overlayBlob, makeProjection, kmlTextFromFile, parseKML, toKML, toGeoJSON, toDXF, makeZip, ringAreaDeg, LAYERS, readZipDirectory, extractZipFile };
});
