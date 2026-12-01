'use strict';
// Bundle index.html + logic.js + app.js into a single self-contained dist/index.html.
// Run: node build.js
// The CSP's script-src 'self' is replaced by sha256 hashes of the inlined scripts.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const dir = __dirname;
let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const hashes = [];

for (const file of ['logic.js', 'app.js']) {
  const tag = `<script src="${file}"></script>`;
  if (!html.includes(tag)) throw new Error(`Missing ${tag} in index.html`);
  const code = '\n' + fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n');
  if (/<\/script/i.test(code)) throw new Error(`${file} contains "</script" and cannot be inlined`);
  hashes.push(`'sha256-${crypto.createHash('sha256').update(code, 'utf8').digest('base64')}'`);
  html = html.replace(tag, () => `<script>${code}</script>`);
}

const before = html;
html = html.replace("script-src 'self'", () => `script-src ${hashes.join(' ')}`);
if (html === before) throw new Error("CSP script-src 'self' not found in index.html");

fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
fs.writeFileSync(path.join(dir, 'dist', 'index.html'), html, 'utf8');
console.log('Wrote dist/index.html (' + Buffer.byteLength(html) + ' bytes)');
