/* 纯 Node 自检：不依赖浏览器，验证文件名规则、URL 解析、MP3 时长解析
 * 运行： node tests/selftest.js
 */
const path = require('path');
const assert = require('assert');

require(path.join(__dirname, '..', 'src', 'lib', 'util.js'));
require(path.join(__dirname, '..', 'src', 'lib', 'mp3.js'));
require(path.join(__dirname, '..', 'src', 'lib', 'pageinfo.js'));

const NCM = globalThis.NCM;
let passed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (e) {
    console.error('  ✗ ' + name + '\n    ' + e.message);
    process.exitCode = 1;
  }
}

/* ---------------- 1. 文件名规则 ---------------- */
console.log('\n[文件名]');

test('歌手 + 歌名严格符合约定格式', () => {
  const name = NCM.buildFileName({
    name: 'Paradise (PUBG MOBILE合作曲)',
    artists: ['Alan Walker', 'K-391', 'Boy In Space']
  });
  assert.strictEqual(name, 'Alan Walker,K-391,Boy In Space - Paradise (PUBG MOBILE合作曲).mp3');
});

test('无数组合唱时只用歌名', () => {
  assert.strictEqual(NCM.buildFileName({ name: '晴天', artists: [] }), '晴天.mp3');
});

test('歌手超过三位只保留前三位（对齐官方客户端）', () => {
  const n = NCM.buildFileName({
    name: 'Ceasefire (Feat. Becca Krueger, Eliason)',
    artists: ['BEAUZ', 'Luke Anders', 'Ducka Shan', 'Becca Krueger', 'Eliason']
  });
  assert.strictEqual(n, 'BEAUZ,Luke Anders,Ducka Shan - Ceasefire (Feat. Becca Krueger, Eliason).mp3');
});

test('Windows 不允许的符号直接删除（官方习惯）', () => {
  const n = NCM.buildFileName({ name: 'Is There Really No Happiness?', artists: ['Porter Robinson'] });
  assert.strictEqual(n, 'Porter Robinson - Is There Really No Happiness.mp3');
  assert.strictEqual(NCM.buildFileName({ name: 'a/b:c*d?e"f<g>h|i', artists: ['X'] }), 'X - abcdefghi.mp3');
});

test('剔除不可见的方向控制字符（U+202C）', () => {
  const n = NCM.buildFileName({ name: "We're The Same\u202C\u202C", artists: ['Vigiland', 'Alexander Tidebrink'] });
  assert.strictEqual(n, "Vigiland,Alexander Tidebrink - We're The Same.mp3");
  assert.ok(!/[\u202a-\u202e]/.test(n), '文件名不应残留方向控制字符');
});

test('剔除零宽字符与控制字符', () => {
  assert.strictEqual(NCM.buildFileName({ name: 'A\u200BB\uFEFFC\u0001D', artists: [] }), 'ABCD.mp3');
});

test('Windows 保留设备名自动加前缀', () => {
  assert.strictEqual(NCM.buildFileName({ name: 'CON', artists: [] }), '_CON.mp3');
});

test('超长文件名按字节截断且保留扩展名', () => {
  const long = '长'.repeat(300);
  const n = NCM.buildFileName({ name: long, artists: ['歌手'] });
  assert.ok(Buffer.byteLength(n, 'utf8') <= 210, '文件名应被截断: ' + Buffer.byteLength(n, 'utf8'));
  assert.ok(n.endsWith('.mp3'));
});

test('可选别名与序号', () => {
  const n = NCM.buildFileName(
    { name: 'Paradise', artists: ['Alan Walker'], alias: ['PUBG MOBILE合作曲'], no: 3 },
    { appendAlias: true, trackNumber: true }
  );
  assert.strictEqual(n, '03 Alan Walker - Paradise (PUBG MOBILE合作曲).mp3');
});

/* ---------------- 2. URL / 页面上下文 ---------------- */
console.log('\n[页面识别]');

const cases = [
  ['https://music.163.com/#/song?id=186016', 'song', '186016'],
  ['https://music.163.com/song?id=186016', 'song', '186016'],
  ['https://music.163.com/#/playlist?id=24381616', 'playlist', '24381616'],
  ['https://music.163.com/playlist?id=24381616&userid=1', 'playlist', '24381616'],
  ['https://music.163.com/#/discover/toplist?id=3778678', 'playlist', '3778678'],
  ['https://music.163.com/#/my/m/music/playlist?id=123456', 'playlist', '123456']
];

for (const [url, kind, id] of cases) {
  test('解析 ' + url, () => {
    const ctx = NCM.page.parseUrl(url);
    assert.strictEqual(ctx.kind, kind);
    assert.strictEqual(ctx.id, id);
  });
}

test('时间文本解析', () => {
  assert.strictEqual(NCM.parseClock('04:12'), 252);
  assert.strictEqual(NCM.parseClock('01:02:03'), 3723);
  assert.strictEqual(NCM.parseClock(''), 0);
});

/* ---------------- 3. MP3 时长解析 ---------------- */
console.log('\n[MP3 解析]');

/** 合成 CBR 128kbps / 44.1kHz / MPEG1 LayerIII 帧 */
function makeFrames(count, { id3 = true, xing = 0 } = {}) {
  const FRAME = 417; // floor(144 * 128000 / 44100)
  const frames = Buffer.alloc(FRAME * count, 0);
  for (let i = 0; i < count; i++) {
    const o = i * FRAME;
    frames[o] = 0xff;
    frames[o + 1] = 0xfb; // MPEG1 LayerIII, no CRC
    frames[o + 2] = 0x90; // 128kbps, 44100Hz, no padding
    frames[o + 3] = 0x00;
  }
  if (xing > 0) {
    const o = 36; // 第一帧 side info 之后
    frames.write('Xing', o, 'ascii');
    frames.writeUInt32BE(0x00000001, o + 4); // flags: 有帧数
    frames.writeUInt32BE(xing, o + 8);
  }
  if (!id3) return frames;
  const id3Body = Buffer.alloc(200, 0);
  const head = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01, 0x48]); // size = 200
  return Buffer.concat([head, id3Body, frames]);
}

test('逐帧统计时长（1000 帧 ≈ 26.12s）', () => {
  const buf = makeFrames(1000, { id3: true });
  const dur = NCM.mp3.duration(buf);
  const expect = (1000 * 1152) / 44100;
  assert.ok(Math.abs(dur - expect) < 0.2, `实际 ${dur.toFixed(3)} 期望 ${expect.toFixed(3)}`);
});

test('跳过 ID3v2 标签后仍能解析', () => {
  const withoutTag = NCM.mp3.duration(makeFrames(500, { id3: false }));
  const withTag = NCM.mp3.duration(makeFrames(500, { id3: true }));
  assert.ok(Math.abs(withoutTag - withTag) < 0.01, `${withoutTag} vs ${withTag}`);
  assert.ok(Math.abs(withTag - (500 * 1152) / 44100) < 0.2);
});

test('优先使用 Xing 帧数（不扫全文）', () => {
  // 文件里有 1000 帧，但 Xing 声明 500 帧 → 应返回 500 帧的时长
  const buf = makeFrames(1000, { id3: true, xing: 500 });
  const dur = NCM.mp3.duration(buf);
  const expect = (500 * 1152) / 44100;
  assert.ok(Math.abs(dur - expect) < 0.2, `实际 ${dur.toFixed(3)} 期望 ${expect.toFixed(3)}`);
});

test('非 MP3 数据返回 0', () => {
  assert.strictEqual(NCM.mp3.duration(Buffer.alloc(4096, 0x41)), 0);
  assert.strictEqual(NCM.mp3.duration(Buffer.alloc(10)), 0);
});

console.log(`\n通过 ${passed} 项自检${process.exitCode ? '，存在失败项' : '，全部通过'}\n`);
