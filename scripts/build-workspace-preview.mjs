// Build a standalone, network-free copy of the standard renderer. The mock
// bridge and this entry are never imported by the desktop release build.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { esbuildPluginCatalog } from './plugin-catalog.mjs';

const destination = path.resolve(process.argv[2] ?? '_tmp_workspace-preview.html');
if (path.extname(destination).toLowerCase() !== '.html') throw new Error('Expected an HTML output file');
const bundle = await build({
  stdin: { contents: "import './tests/runtime/workspace-preview.ts'; import './src/ui/main.tsx';", resolveDir: process.cwd(), loader: 'ts' },
  plugins: [esbuildPluginCatalog('standard')], platform: 'browser', target: 'es2023', jsx: 'automatic', format: 'iife',
  bundle: true, minify: true, charset: 'utf8', write: false, metafile: true, outfile: 'workspace.js',
  define: { __KCL_EDITION__: '"standard"', 'process.env.NODE_ENV': '"production"',
    'window.localStorage': 'window.knitPreviewSelection', localStorage: 'window.knitPreviewSelection' },
});
const source = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text.replaceAll('\r\n', '\n');
const js = source('.js');
const css = source('.css') + `
body { min-width: 640px; }
#root .app-shell[data-workbench="oucl.workbench.default"] { height: calc(100dvh - 44px); min-height: 434px; }
#preview-bar { height:44px; display:flex; align-items:center; gap:12px; padding:4px 18px; background:var(--surface);
  color:var(--ink); font-size:12px; border-bottom:1px solid var(--outline); }
#preview-bar strong { font-size:13px; display:flex; align-items:center; gap:7px; }
#preview-bar strong::before { content:""; width:8px; height:8px; border-radius:50%; background:var(--link); }
#preview-bar #preview-note { color:var(--muted); }
#preview-bar label { margin-left:auto; display:flex; align-items:center; gap:8px; }
#preview-bar select, #preview-bar button { margin:0; padding:4px 10px; min-height:30px; width:auto; font-size:12px; }
#preview-help { color:var(--ink); background:var(--surface); border:1px solid var(--outline); border-radius:var(--radius);
 max-width:min(610px,93vw); padding:28px; }
#preview-help::backdrop { background:#0a13296e; }
#preview-help p, #preview-help details { margin-block:12px; }
#preview-help pre { font:12px/1.6 monospace; white-space:pre-wrap; overflow-wrap:anywhere; }
#preview-help button { float:right; }
.web-viewport::after { content:"离线预览 · 展开下载记录即可试用示例整合包"; display:block; padding:14px; color:var(--muted); }
@media (max-width:870px) { #preview-note { display:none; } }
`;
if (/<\/script/i.test(js) || /<\/style/i.test(css)) throw new Error('Unsafe inline output');
const digest = value => createHash('sha256').update(value).digest('base64');
const csp = `default-src 'none'; script-src 'sha256-${digest(js)}'; style-src 'sha256-${digest(css)}'; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const packages = new Set();
for (const filename of Object.keys(bundle.metafile.inputs)) {
  const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(filename);
  if (match) packages.add(match[1]);
}
const notices = [];
for (const dir of [...packages].sort()) {
  const metadata = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
  const license = (await readdir(dir)).find(item => /^licen[cs]e(?:\.(?:txt|md))?$/i.test(item));
  if (!license) throw new Error('Missing license text: ' + metadata.name);
  notices.push(metadata.name + ' ' + metadata.version + '\n' + await readFile(path.join(dir, license), 'utf8'));
}
const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>KnitCraftLauncher · 离线交互预览</title><style>${css}</style></head>
<body>
<div id="preview-bar">
  <strong>离线交互预览</strong><span id="preview-note">示例档案 · 模拟安装和游戏进程</span>
  <label>演示场景<select id="preview-scene">
    <option value="ready">已就绪</option><option value="empty">首次使用</option>
    <option value="progress">任务进行中</option><option value="retry">启动失败后重试</option>
  </select></label>
  <button type="button" class="secondary" id="preview-reset">重置演示</button>
  <button type="button" class="text-button" commandfor="preview-help" command="show-modal">说明</button>
</div>
<dialog id="preview-help" aria-labelledby="help-title"><h2 id="help-title">试用 KnitCraftLauncher</h2>
  <p>按 Ctrl + K 查找游戏和页面。点击右上角的调色板进入外观设置，选择主题后可预览、保存或取消。</p>
  <p>安装、下载、游戏目录、Java 和启动进程均为模拟。试用网站中心时，展开下载记录可导入本地示例。外部网站、真实登录和本地文件选择已停用。请仅使用虚构资料。</p>
  <p>切换场景会重建示例数据。浏览器允许时，保存的外观会在再次打开本文件时恢复。“重置演示”会清除这份预览的外观设置。</p>
  <details><summary>第三方组件与许可</summary><pre>${escape(notices.join('\n\n'))}</pre></details>
  <button type="button" commandfor="preview-help" command="close">返回预览</button>
</dialog>
<div id="root"></div>
<noscript>请在桌面浏览器中打开此文件并启用 JavaScript。</noscript>
<script>${js}</script></body></html>`;
await mkdir(path.dirname(destination), { recursive: true });
await writeFile(destination, html, { flag: 'wx' });
console.log('PREVIEW_BUILT', path.basename(destination), Buffer.byteLength(html), notices.length);
