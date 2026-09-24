const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, 'src', name), 'utf8');
const html = read('template.html').replace('/* STYLES */', () => read('style.css')).replace('/* CORE */', () => read('converter.js')).replace('/* UI */', () => read('ui.js'));
fs.mkdirSync(path.join(__dirname, 'public'), { recursive: true });
for (const name of ['index.html', 'venmo-xero-desktop.html']) fs.writeFileSync(path.join(__dirname, 'public', name), html);
console.log('Built identical standalone web and desktop HTML files.');
