# تقسيم الأراضي واختبار أثر الكود العمراني
### Land Subdivision & Urban Code Impact Test

أداة تعمل بالكامل داخل المتصفح (عربي RTL مع تبديل إلى الإنجليزية بزر **EN / ع**). تبدأ من صورة فضائية حيّة، فترسم حدود الأرض أو ترفع ملف KML/KMZ، فتُنتج الأداة شبكة طرق وقطعًا ومبانيَ ومراكز خدمات وأفنية مشتركة، وتقيس أثر اشتراطات الكود العمراني (الأدوار، الارتدادات، أبعاد القطعة، رتب الطرق) على عدد السكان والمساحات المفتوحة.

A browser-only tool, Arabic (RTL) with a one-click switch to English (**EN / ع**). Start from live satellite imagery, draw the site boundary or upload KML/KMZ, and the tool generates roads, plots, buildings, service centres and shared courtyards, then measures how the urban-code requirements (floors, setbacks, plot size, road hierarchy) affect population and open space. No server, no build step.

![الواجهة العربية](docs/screenshot-ar.png)
![English interface](docs/screenshot-en.png)

<img src="docs/screenshot-mobile.png" alt="واجهة الجوال / Mobile layout" width="280">

## ما تفعله الأداة

- **شبكة عمرانية**: طريق A كل 4 كم (60 م) · طريق B كل 1 كم (36 م + ترام) · شارع C كل 500 م (24 م) · شوارع مشاة (فراغات داخلية) بعرض موحّد 10 م · ساحة 40 م في قلب كل مديول.
- **مبانٍ**: عمارات سكنية فقط، استعمال مختلط (أدوار تجارية ثم سكنية) على واجهات A وB وC، وسكني في الداخل، ومراكز خدمات (تعليمية، صحية، دينية، تجارية، إدارية) في قلب المديول.
- **الارتدادات**: بلا ارتداد جانبي (مبانٍ متلاصقة)، وارتداد خلفي يتحد مع الصف المقابل فيصنع **فناءً مشتركًا مغلقًا (حديقة للسكان)**.
- **اختبار الأثر**: غيّر الأدوار أو الارتدادات أو عرض القطعة أو تباعد الطرق وراقب فورًا عدد السكان والشقق ونسبة البناء والكثافة ونصيب الفرد من المساحة المفتوحة.
- **حدود الأرض**: رسم على الخريطة، أو ملف KML/KMZ، أو أرض تجريبية؛ وتخفّ الصورة الفضائية تلقائيًا بعد تحديد الأرض (شريط «الخلفية» لضبطها).
- **الثوابت**: شريط في أعلى الإعدادات لتعديل **حجم الأسرة** (الافتراضي 4.2) و**مساحة الشقة**، فتُعاد الأرقام فورًا دون إعادة التخطيط.
- **مواقف السيارات (اختيارية)**: فعّل «احسب مواقف السيارات» وحدّد سيارات كل شقة ومساحة الموقف الإجمالية، فتظهر عدد المواقف ومساحتها وعدد طوابق القبو تحت المباني، وما كانت ستشغله لو كانت مكشوفة. للشقق فقط، ولا تغيّر الشقق ولا السكان.
- **التصدير**: ZIP يضم DXF بالمتر (وKML وGeoJSON إن كانت الأرض بإحداثيات حقيقية) وصورة PNG.
- **دراسة بيئية سريعة (الشمس والرياح)**: تقارن زوايا شبكة الصفوف (0–180°) بحسب إشعاع الشمس الصيفي على الواجهات وظلال الشوارع واتجاه الرياح، وتقترح أفضل زاوية وثلاثة بدائل، ثم تطبّق الزاوية وتعرض أثرها على عدد السكان. اتجاه الرياح يدوي أو وردة رياح تُجلب من Open-Meteo لآخر 3 سنوات (من الملف المستقل أو GitHub Pages). هي **فرز أولي** وليست محاكاة CFD: لا تحسب ظلال المباني على بعضها ولا تسارع الهواء في الأزقة.
- **وحدات**: المساحة بالفدان أو الهكتار (زر في الترويسة؛ الافتراضي فدان بالعربية وهكتار بالإنجليزية). يُعرض أيضًا معامل الكثافة البنائية (FAR).
- **الجوال**: لوحة إعدادات سفلية تُسحب (مصغّرة/نصفية/كاملة) فتبقى الخريطة والمؤشرات ظاهرة، وشريط رسم عائم (تراجع / إنهاء / إلغاء)، وزر «موقعي»، ومشاركة صورة المخطط، ويمكن إضافة الصفحة إلى الشاشة الرئيسية. اللغة الافتراضية من لغة المتصفح عند أول زيارة.
- وضع داكن.

Environmental quick study: scans grid orientations against summer solar load on façades, street shading and prevailing wind (manual direction, or a wind rose fetched from Open-Meteo), suggests the best angle, and shows its effect on population. Screening only, not CFD. Area units: feddan or hectare, plus FAR. Mobile: draggable bottom sheet, floating draw toolbar, "my location", share image.

Highlights: urban network (A/B/C roads, tram corridor, pedestrian streets / internal spaces, module plazas), mixed-use frontage, service centres, shared courtyards, live population/apartments/density/open-space-per-person metrics, editable constants (household size, apartment area), optional car parking driven by cars per apartment, KML/KMZ in and DXF/KML/GeoJSON/PNG out, dark mode, mobile layout.

## التشغيل

**أسهل طريقة:** افتح `standalone/urban-planner.html` بالنقر المزدوج، فهو ملف واحد لا يحتاج شيئًا.

**من المصدر:** افتح `index.html` عبر أي خادم ساكن:

```bash
python3 -m http.server 8000   # ثم افتح http://localhost:8000   (أضف ?lang=en للإنجليزية)
```

**على GitHub Pages:** Settings ▸ Pages ▸ Deploy from a branch ▸ `main` / `(root)`.

## الصورة الفضائية

- من ملف مستقل أو GitHub Pages تُحمَّل بلاطات Esri World Imagery مباشرة، ويعمل البحث بالاسم عبر Nominatim (OpenStreetMap). كلاهما يحتاج إنترنت.
- في البيئات التي تمنع الصور الخارجية (صفحات المنصات المعزولة) تبدأ الأداة بالأرض التجريبية، ويمكن رفع لقطة فضائية أو KMZ فيه GroundOverlay وضبطها يدويًا.
- راجع شروط استخدام Esri وNominatim قبل أي استخدام تجاري أو كثيف.

## بيانات الرياح

وردة الرياح تأتي من [Open-Meteo.com](https://open-meteo.com/) (Historical Weather API، ترخيص CC BY 4.0، للاستخدام غير التجاري). تُجلب مباشرة من المتصفح عند الضغط على «جلب»، ولا تُرسل إلا الإحداثيات. راجع شروط الخدمة قبل أي استخدام تجاري.

Wind data: [Open-Meteo.com](https://open-meteo.com/) Historical Weather API (CC BY 4.0, non-commercial use). Fetched in the browser on demand; only the coordinates are sent.

## الاختبارات

```bash
npm install
npm test        # محرك التخطيط + تغطية الترجمة + نموذج الدراسة البيئية
npm run build   # يكتب standalone/urban-planner.html
```

## البنية

| الملف | الدور |
|---|---|
| `engine.js` | محرك التخطيط (Clipper): الشبكة، القطع، الأفنية، الإحصاءات |
| `app.js` | الواجهة والرسم على Canvas والتصدير |
| `env.js` | نموذج الدراسة البيئية: موضع الشمس، الإشعاع على الواجهات، وردة الرياح، وفحص الزوايا |
| `i18n.js` | القاموس الإنجليزي وتبديل اللغة (المفتاح هو النص العربي) |
| `io.js` | قراءة KML/KMZ وتصدير DXF/KML/GeoJSON/ZIP |
| `basemap.js` | الخلفية الفضائية والصور المرفوعة |
| `clipper.js` | مكتبة [clipper-lib](https://www.npmjs.com/package/clipper-lib) 6.4.2 |
| `tools/build-standalone.js` | يدمج CSS وJS في ملف HTML واحد |
| `icon.svg`, `manifest.webmanifest` | أيقونة وبيان التثبيت على الشاشة الرئيسية |
| `docs/` | أرض تجريبية بصورة خلفية اصطناعية (`demo-site.kmz`، ليست صورة فضائية حقيقية) ولقطات الشاشة |

## ملاحظات

- الأرقام تقديرية للدراسة الأولية (متوسط حجم الأسرة 4.2 فرد بالافتراض، ويمكن تعديله من شريط الثوابت)، وليست بديلًا عن التصميم التفصيلي أو اشتراطات الجهة المختصة.
- ملفات KML/KMZ التي بها فتحات (حدود داخلية) تُقرأ حدودها الخارجية فقط، وتظهر رسالة تنبيه؛ اطرح مساحة الفتحات يدويًا من النتائج.
- لم يُضَف ملف ترخيص؛ اختر الترخيص قبل أن يعيد الآخرون استخدام الكود.

---

**تطوير / Developed by:** محمد محسن الخياط (Muhammad Mohsen Elkhayat) · مخطط حضري وإقليمي / Urban & Regional Planner · [muhammad.elkhayat@gmail.com](mailto:muhammad.elkhayat@gmail.com)
