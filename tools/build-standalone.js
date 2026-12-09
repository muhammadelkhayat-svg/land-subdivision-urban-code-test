// يبني ملفًا واحدًا (standalone/urban-planner.html) يدمج CSS وJS داخل index.html. التشغيل: npm run build
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let html = read('index.html');
html = html.replace(/<link rel="stylesheet" href="app\.css">/, () => '<style>\n' + read('app.css') + '\n</style>');
html = html.replace(/<script src="([\w.-]+\.js)"><\/script>/g, (m, f) => '<script>\n' + read(f).replace(/<\/script/gi, '<\\/script') + '\n</script>');
html = html.replace(/<link rel="(manifest|icon)"[^>]*>\n?/g, '');   // الملف المستقل لا يحتاج أيقونة ولا manifest
if (/(href|src)="(app\.css|[\w.-]+\.js)"/.test(html)) throw new Error('بقي مرجع غير مدمج');
fs.mkdirSync(path.join(root, 'standalone'), { recursive: true });
fs.writeFileSync(path.join(root, 'standalone', 'urban-planner.html'), html);
console.log('standalone/urban-planner.html', (html.length / 1024).toFixed(0) + ' KB');
