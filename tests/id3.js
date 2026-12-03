/* ID3v2.3 标签写入自检：生成标签 -> 解析回读 -> 比对字段
 * 运行： node tests/id3.js
 */
const path = require('path');
require(path.join(__dirname, '..', 'src', 'lib', 'id3.js'));

const NCM = globalThis.NCM;
let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (e) {
    failed++;
    console.error('  ✗ ' + name + '\n    ' + e.message);
    process.exitCode = 1;
  }
}

const assert = require('assert');

/* 测试用的最小 ID3v2.3 解析器 */
function syncsafe(b, i) {
  return ((b[i] & 0x7f) << 21) | ((b[i + 1] & 0x7f) << 14) | ((b[i + 2] & 0x7f) << 7) | (b[i + 3] & 0x7f);
}

function decodeUtf16WithBom(bytes) {
  const le = bytes[0] === 0xff && bytes[1] === 0xfe;
  const be = bytes[0] === 0xfe && bytes[1] === 0xff;
  let start = 0;
  let out = '';
  if (le) start = 2;
  else if (be) start = 2;
  for (let i = start; i + 1 < bytes.length; i += 2) {
    const code = le ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1];
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function parseTag(tag) {
  const result = { frames: {} };
  assert.strictEqual(String.fromCharCode(tag[0], tag[1], tag[2]), 'ID3');
  assert.strictEqual(tag[3], 3, '应为 ID3v2.3');
  const size = syncsafe(tag, 6);
  let pos = 10;
  const end = 10 + size;
  while (pos + 10 <= end) {
    const id = String.fromCharCode(tag[pos], tag[pos + 1], tag[pos + 2], tag[pos + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const len = (tag[pos + 4] << 24) | (tag[pos + 5] << 16) | (tag[pos + 6] << 8) | tag[pos + 7];
    const body = tag.subarray(pos + 10, pos + 10 + len);
    if (id === 'APIC') {
      let p = 0;
      const enc = body[p++];
      let mime = '';
      while (p < body.length && body[p] !== 0) mime += String.fromCharCode(body[p++]);
      p++;
      const picType = body[p++];
      p++; // 空描述
      result.frames.APIC = { mime, picType, dataLength: body.length - p, enc };
    } else {
      result.frames[id] = body[0] === 1 ? decodeUtf16WithBom(body.subarray(1)) : Buffer.from(body).toString('latin1');
    }
    pos += 10 + len;
  }
  return result;
}

console.log('\n[ID3v2.3 写入]');

const coverBytes = new Uint8Array(2048);
for (let i = 0; i < coverBytes.length; i++) coverBytes[i] = i & 0xff;
const cover = { bytes: coverBytes, mime: 'image/jpeg' };

const meta = {
  title: 'Paradise (PUBG MOBILE合作曲)',
  artists: ['Alan Walker', 'K-391', 'Boy In Space'],
  album: 'World of Walker',
  track: 3,
  year: 2019,
  durationMs: 192000
};

test('生成合法 ID3v2.3 头与帧', () => {
  const tag = NCM.id3.buildTag(meta, cover);
  const parsed = parseTag(tag);
  assert.strictEqual(parsed.frames.TIT2, meta.title);
  assert.strictEqual(parsed.frames.TPE1, 'Alan Walker/K-391/Boy In Space');
  assert.strictEqual(parsed.frames.TPE2, 'Alan Walker');
  assert.strictEqual(parsed.frames.TALB, 'World of Walker');
  assert.strictEqual(parsed.frames.TRCK, '3');
  assert.strictEqual(parsed.frames.TYER, '2019');
  assert.strictEqual(parsed.frames.TLEN, '192000');
});

test('中文标题用 UTF-16 正确编码', () => {
  const tag = NCM.id3.buildTag({ title: '晴天', artists: ['周杰伦'], album: '叶惠美' }, null);
  const parsed = parseTag(tag);
  assert.strictEqual(parsed.frames.TIT2, '晴天');
  assert.strictEqual(parsed.frames.TPE1, '周杰伦');
  assert.strictEqual(parsed.frames.TALB, '叶惠美');
});

test('封面作为 APIC 内嵌（front cover / image/jpeg）', () => {
  const tag = NCM.id3.buildTag(meta, cover);
  const parsed = parseTag(tag);
  assert.ok(parsed.frames.APIC, '应有 APIC 帧');
  assert.strictEqual(parsed.frames.APIC.mime, 'image/jpeg');
  assert.strictEqual(parsed.frames.APIC.picType, 3, '图片类型应为 3（正面封面）');
  assert.strictEqual(parsed.frames.APIC.dataLength, coverBytes.length, '封面字节数应一致');
});

test('compose 会先剥离已有标签再写入新标签', () => {
  const oldTag = NCM.id3.buildTag({ title: '旧标题' }, null);
  const audio = new Uint8Array(1000);
  audio.fill(0x55);
  const withOld = new Uint8Array(oldTag.length + audio.length);
  withOld.set(oldTag, 0);
  withOld.set(audio, oldTag.length);

  const out = NCM.id3.compose(withOld, meta, null);
  const parsed = parseTag(out);
  assert.strictEqual(parsed.frames.TIT2, meta.title, '标题应被替换');
  // 去除标签后应还原为纯音频
  const pure = NCM.id3.stripTag(out);
  assert.strictEqual(pure.length, 1000);
  assert.strictEqual(pure[0], 0x55);
});

test('没有封面时也能写出纯文本标签', () => {
  const tag = NCM.id3.buildTag(meta, null);
  const parsed = parseTag(tag);
  assert.ok(!parsed.frames.APIC);
  assert.strictEqual(parsed.frames.TIT2, meta.title);
});

console.log(`\n通过 ${passed} 项${failed ? '，失败 ' + failed : ''}\n`);
