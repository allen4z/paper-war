// 给网页里引用的样式和脚本盖上版本号（?v=...），浏览器就不会拿缓存里的旧文件凑合。
// 手机浏览器缓存很顽固：不盖版本号的话，推送新版以后手机上可能还是几个版本之前的样式。
// 用法：每次推送上线之前跑一下 `npm run stamp`（版本号取当前时间）。
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const v = new Date().toISOString().replace(/\D/g, '').slice(2, 12); // 年月日时分
const file = path.join(root, 'index.html');
// src 里的每个模块都在 importmap 里指到带版本号的地址：模块之间互相 import 时也会走这张表
const imports = { three: './vendor/three.module.js' };
for (const f of readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.js')).sort()) imports[`./src/${f}`] = `./src/${f}?v=${v}`;
const html = readFileSync(file, 'utf8')
  .replace(/<link rel="stylesheet" href="\.\/style\.css[^"]*" \/>/, `<link rel="stylesheet" href="./style.css?v=${v}" />`)
  .replace(/<script type="importmap">[\s\S]*?<\/script>/, `<script type="importmap">${JSON.stringify({ imports })}</script>`)
  .replace(/<script type="module" src="\.\/src\/main\.js[^"]*"><\/script>/, `<script type="module" src="./src/main.js?v=${v}"></script>`);
writeFileSync(file, html);
console.log('版本号', v);
