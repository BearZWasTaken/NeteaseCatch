/* 主世界「页面代发请求」通道的自检：不需要浏览器，用 vm 模拟 window/DOM
 * 运行： node tests/cmd-channel.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'inject-main.js'), 'utf8');

function FakeMedia() {}
Object.defineProperty(FakeMedia.prototype, 'src', {
  configurable: true,
  get() {
    return '';
  },
  set() {}
});
function FakeElement() {}
FakeElement.prototype.setAttribute = function () {};
function FakeXHR() {}
FakeXHR.prototype.open = function () {};
FakeXHR.prototype.send = function () {};

const MOCK = {
  code: 200,
  data: [
    { id: 1944651767, url: 'http://m701.music.126.net/a.mp3?x=1', br: 320000, code: 200, type: 'mp3' },
    { id: 35505037, url: null, br: 0, code: -110, type: null }
  ]
};

const calls = [];
const listeners = [];
const posted = [];

const fakeWindow = {
  addEventListener(type, fn) {
    if (type === 'message') listeners.push(fn);
  },
  postMessage(msg) {
    posted.push(msg);
  },
  fetch: async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, json: async () => MOCK };
  }
};
fakeWindow.top = null; // 让 (window.top || window) 落到自身

const sandbox = {
  window: fakeWindow,
  XMLHttpRequest: FakeXHR,
  HTMLMediaElement: FakeMedia,
  Element: FakeElement,
  console,
  setTimeout,
  clearTimeout,
  Promise,
  URL,
  encodeURIComponent,
  Date,
  JSON
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'inject-main.js' });

function assert(cond, msg) {
  if (!cond) {
    console.error('  ✗ ' + msg);
    process.exitCode = 1;
  } else {
    console.log('  ✓ ' + msg);
  }
}

(async () => {
  console.log('\n[页面代发请求通道]');

  assert(listeners.length === 1, '注册了 message 监听');

  listeners[0]({
    data: { __ncm_cmd: true, cmd: 'playerUrl', ids: ['1944651767', '35505037'], reqId: 'req-1' }
  });

  // 等待异步 fetch 完成
  for (let i = 0; i < 50 && posted.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 20));
  }

  assert(calls.length === 1, '发起了 1 次接口请求');
  const u = calls[0] && calls[0].url;
  assert(!!u && u.startsWith('/api/song/enhance/player/url?'), '请求的是同源 player/url 接口');
  assert(u.includes('br=320000'), '请求最高码率');
  assert(!!calls[0].opts && calls[0].opts.credentials === 'include', '带 credentials:include（会携带页面登录 Cookie）');

  assert(posted.length === 1, '回传了 1 条消息');
  const reply = posted[0];
  assert(reply.__ncm_reply === 'req-1', '回复带正确的 reqId');
  assert(Array.isArray(reply.items) && reply.items.length === 2, '解析出 2 条结果');
  assert(reply.items[0].id === '1944651767' && /^http:\/\/m701/.test(reply.items[0].url), 'VIP 曲目拿到了 url');
  assert(reply.items[1].url === '' && reply.items[1].code === -110, '无权限曲目标记为 code=-110 且 url 为空');

  console.log('\n' + (process.exitCode ? '存在失败项' : '全部通过') + '\n');
})();
