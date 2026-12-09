/* env.js — دراسة بيئية سريعة لتوجيه الشبكة: الشمس (حساب فلكي) والرياح (وردة رياح)
   فرز أولي لمقارنة زوايا الشبكة، وليس محاكاة تفصيلية: لا يحسب ظلال المباني على بعضها ولا تسارع الهواء في الأزقة.
   الاصطلاحات: السمت (azimuth) بالدرجات من الشمال مع عقارب الساعة. زاوية الشبكة θ عكس عقارب الساعة من الشرق،
   فمحور الصفوف يكون على سمت (90 − θ) والواجهات الرئيسية تواجه (−θ) و(180 − θ). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Env = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const D2R = Math.PI / 180, mod = (a, n) => ((a % n) + n) % n, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const HOT_DAYS = [172, 203, 234, 265];                  // 21 يونيو، 22 يوليو، 22 أغسطس، 22 سبتمبر
  const NAMES16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

  // موضع الشمس: خط العرض (°)، رقم اليوم في السنة، الساعة الشمسية (12 = الظهر الشمسي)
  function sunPosition(lat, doy, hour) {
    const dec = 23.44 * Math.sin(2 * Math.PI * (284 + doy) / 365) * D2R, phi = lat * D2R, H = (hour - 12) * 15 * D2R;
    const alt = Math.asin(clamp(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H), -1, 1));
    const az = Math.atan2(-Math.sin(H) * Math.cos(dec), Math.cos(phi) * Math.sin(dec) - Math.sin(phi) * Math.cos(dec) * Math.cos(H));
    return { alt: alt / D2R, az: mod(az / D2R, 360) };
  }
  // إشعاع مباشر عمودي لسماء صافية (نموذج Meinel) بالواط/م²
  const dniClear = alt => alt < 3 ? 0 : 1353 * Math.pow(0.7, Math.pow(1 / Math.sin(alt * D2R), 0.678));

  function sunSamples(lat, days) {
    const out = [];
    for (const d of days || HOT_DAYS) for (let h = 5; h <= 19; h += 0.5) {
      const p = sunPosition(lat, d, h);
      if (p.alt >= 3) out.push({ alt: p.alt, az: p.az, hour: h, dni: dniClear(p.alt) });
    }
    return out;
  }

  // الحمل الشمسي المباشر على الجدران (واط·ساعة/م² جدار/يوم، متوسط لأيام العينة)
  function wallLoad(walls, theta, samples, nDays) {
    let load = 0, area = 0;
    for (let b = 0; b < walls.length; b++) {
      const a = walls[b]; if (!a) continue;
      area += a;
      const g = mod(90 - (theta + b * 10 + 5), 360);
      let sum = 0;
      for (const s of samples) { const c = Math.cos(s.alt * D2R) * Math.cos((s.az - g) * D2R); if (c > 0) sum += s.dni * c; }
      load += a * sum * 0.5;
    }
    return area ? load / area / nDays : 0;
  }
  // نسبة ظل الشوارع (0–1) أثناء ساعات النهار 8–17: ظل المبنى المقابل عبر الشارع ÷ عرضه
  function streetShade(streets, theta, samples) {
    const axes = [mod(90 - theta, 180), mod(-theta, 180)], day = samples.filter(s => s.hour >= 8 && s.hour <= 17 && s.alt >= 10);
    let num = 0, den = 0;
    if (!day.length) return 0;
    for (const st of streets) for (const ax of axes) {
      let f = 0;
      for (const s of day) f += Math.min(1, st.H * Math.abs(Math.sin((s.az - ax) * D2R)) / Math.tan(s.alt * D2R) / st.W);
      num += st.len * f / day.length; den += st.len;
    }
    return den ? num / den : 0;
  }

  /* ---------- الرياح ---------- */
  function emptyRose() { return { w: new Array(16).fill(0), freq: new Array(16).fill(0), speed: new Array(16).fill(0), n: 0, source: 'none' }; }
  // وردة رياح يدوية: اتجاه سائد (من أين تهب) بتشتت غاوسي
  function roseDominant(deg, spread) {
    const r = emptyRose(), sg = spread || 35; let tot = 0;
    for (let i = 0; i < 16; i++) {
      const d = Math.abs(mod(i * 22.5 - deg + 180, 360) - 180);
      r.w[i] = 0.8 * Math.exp(-0.5 * (d / sg) * (d / sg)) + 0.2 / 16 * 6; tot += r.w[i];
    }
    r.w = r.w.map(x => x / tot); r.freq = r.w.slice(); r.speed = r.w.map(() => 4); r.source = 'manual'; r.dominant = deg;
    return r;
  }
  // من عينات ساعية (اتجاه °، سرعة م/ث). months: قائمة أشهر (1–12) أو null للسنة كلها. dates: مصفوفة نصوص ISO بالتوازي
  function roseFromSamples(dirs, speeds, dates, months) {
    const r = emptyRose(), sum = new Array(16).fill(0), cnt = new Array(16).fill(0);
    let n = 0;
    for (let i = 0; i < dirs.length; i++) {
      const d = dirs[i], v = speeds[i];
      if (d === null || v === null || d === undefined || v === undefined || !isFinite(d) || !isFinite(v)) continue;
      if (months && dates) { const m = +String(dates[i]).slice(5, 7); if (months.indexOf(m) < 0) continue; }
      const b = Math.floor(mod(d + 11.25, 360) / 22.5) % 16;
      cnt[b]++; sum[b] += v; n++;
    }
    if (!n) return r;
    let tot = 0;
    for (let i = 0; i < 16; i++) { r.freq[i] = cnt[i] / n; r.speed[i] = cnt[i] ? sum[i] / cnt[i] : 0; r.w[i] = r.freq[i] * r.speed[i]; tot += r.w[i]; }
    if (tot > 0) r.w = r.w.map(x => x / tot);
    let k = 0; for (let i = 1; i < 16; i++) if (r.w[i] > r.w[k]) k = i;
    r.n = n; r.source = 'data'; r.dominant = k * 22.5;
    return r;
  }
  // فعالية زاوية δ (0–90°) بين خط الرياح ومحور الشارع
  const gVent = d => d <= 30 ? 1 : 1 - 0.7 * (d - 30) / 60;       // تهوية: محور الشارع بزاوية ≤ 30° مع الرياح
  const gShelter = d => d >= 60 ? 1 : 0.3 + 0.7 * d / 60;         // حماية (أتربة/برد): الشارع بزاوية ≥ 60° مع الرياح
  const acute = (w, ax) => { const d = mod(w - ax, 180); return d > 90 ? 180 - d : d; };
  function windRaw(rose, theta, mode) {
    const g = mode === 'shelter' ? gShelter : gVent, axes = [mod(90 - theta, 180), mod(-theta, 180)], wt = [0.6, 0.4];
    let s = 0;
    for (let i = 0; i < 16; i++) { const w = rose.w[i]; if (!w) continue; for (let k = 0; k < 2; k++) s += w * wt[k] * g(acute(i * 22.5, axes[k])); }
    return s;
  }

  /* ---------- مسح الزوايا ---------- */
  function scan(profile, o) {
    o = o || {};
    const lat = isFinite(o.lat) ? o.lat : 30, step = o.step || 5, mode = o.mode === 'shelter' ? 'shelter' : 'vent';
    const rose = o.rose && o.rose.source !== 'none' ? o.rose : null;
    const wSun = rose ? clamp(o.wSun === undefined ? 0.6 : o.wSun, 0, 1) : 1;
    const samples = sunSamples(lat), nDays = HOT_DAYS.length;
    const raw = th => ({ load: wallLoad(profile.walls, th, samples, nDays), shade: streetShade(profile.streets, th, samples), wind: rose ? windRaw(rose, th, mode) : 0 });
    const angles = [], R = [];
    for (let th = 0; th < 180; th += step) { angles.push(th); R.push(raw(th)); }
    const rng = k => { const v = R.map(r => r[k]); return [Math.min.apply(null, v), Math.max.apply(null, v)]; };
    const [l0, l1] = rng('load'), [s0, s1] = rng('shade'), [w0, w1] = rng('wind');
    const norm = r => {
      const ls = 1 - (r.load - l0) / Math.max(l1 - l0, 1e-9), sh = (r.shade - s0) / Math.max(s1 - s0, 0.25);
      const solar = clamp(0.65 * ls + 0.35 * sh, 0, 1), wind = rose ? clamp((r.wind - w0) / Math.max(w1 - w0, 0.35), 0, 1) : 0;
      return { solar, wind, total: wSun * solar + (1 - wSun) * wind };
    };
    const rows = R.map((r, i) => Object.assign({ theta: angles[i] }, r, norm(r)));
    const order = rows.slice().sort((a, b) => b.total - a.total), top = [];
    for (const r of order) { if (top.every(t => Math.abs(mod(t.theta - r.theta + 90, 180) - 90) >= 30)) top.push(r); if (top.length === 3) break; }
    return { rows, best: top[0], top, mode, wSun, hasWind: !!rose, lat, at: th => Object.assign({ theta: th }, raw(th), norm(raw(th))) };
  }

  // وصف الاتجاه: سمت محور الصفوف وسمتا الواجهتين الرئيسيتين
  const dirName = az => NAMES16[Math.round(mod(az, 360) / 22.5) % 16];
  function describe(theta) {
    return { rowBearing: mod(90 - theta, 180), facadeA: mod(-theta, 360), facadeB: mod(180 - theta, 360), facadeNames: [dirName(-theta), dirName(180 - theta)] };
  }
  return { sunPosition, dniClear, sunSamples, wallLoad, streetShade, roseDominant, roseFromSamples, emptyRose, windRaw, scan, describe, dirName, HOT_DAYS, NAMES16 };
});
