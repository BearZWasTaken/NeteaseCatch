/* 静态一致性检查：manifest 与 HTML 引用的文件是否都存在
 * 运行： node tests/verify-manifest.js
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const problems = [];
const checked = new Set();

function check(rel, from) {
  if (!rel) return;
  rel = rel.replace(/^\//, '');
  if (checked.has(rel)) return;
  checked.add(rel);
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) problems.push(`缺少文件：${rel}（引用自 ${from}）`);
}

const manifestPath = path.join(root, 'manifest.json');
let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (e) {
  console.error('manifest.json 解析失败：' + e.message);
  process.exit(1);
}

if (manifest.manifest_version !== 3) problems.push('manifest_version 应为 3');
if (!manifest.background || !manifest.background.service_worker) problems.push('缺少 background.service_worker');
check(manifest.background && manifest.background.service_worker, 'manifest.background');

for (const p of Object.values(manifest.icons || {})) check(p, 'manifest.icons');
for (const p of Object.values((manifest.action && manifest.action.default_icon) || {})) {
  check(p, 'manifest.action.default_icon');
}

for (const cs of manifest.content_scripts || []) {
  for (const js of cs.js || []) check(js, 'manifest.content_scripts');
  for (const css of cs.css || []) check(css, 'manifest.content_scripts');
}

if (manifest.options_ui) check(manifest.options_ui.page, 'manifest.options_ui');
for (const war of manifest.web_accessible_resources || []) {
  for (const res of war.resources || []) {
    if (res.includes('*')) continue;
    check(res, 'manifest.web_accessible_resources');
  }
}

// HTML 内引用的脚本
for (const html of ['src/offscreen/offscreen.html', 'src/options/options.html']) {
  const abs = path.join(root, html);
  if (!fs.existsSync(abs)) {
    problems.push('缺少 HTML：' + html);
    continue;
  }
  const source = fs.readFileSync(abs, 'utf8');
  const re = /<script[^>]+src="([^"]+)"/g;
  let m;
  while ((m = re.exec(source))) {
    check(path.posix.join(path.posix.dirname(html), m[1]), html);
  }
}

// host_permissions 必须覆盖音频 CDN
const hosts = (manifest.host_permissions || []).join(' ');
for (const need of ['music.163.com', '126.net']) {
  if (!hosts.includes(need)) problems.push('host_permissions 缺少 ' + need);
}

if (problems.length) {
  console.error('\n发现问题：');
  for (const p of problems) console.error('  ✗ ' + p);
  process.exit(1);
}

console.log(`✓ 引用完整性检查通过（${checked.size} 个文件）`);
