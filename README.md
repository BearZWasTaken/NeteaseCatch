<div align="center">

<img src="icons/icon128.png" width="100" alt="NeteaseCatch" />

<h1>NeteaseCatch · 网易云音乐下载器（浏览器插件）</h1>

<h3>
网易云 APP 无法下载 MP3？每月下载有限额？你已急哭！<br />
本插件装浏览器即用，一键下载歌曲 / 歌单到本地，使用方便，随心下载！
</h3>

<p>
  <img src="https://img.shields.io/badge/Manifest-V3-ec4141" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Chrome-116%2B-4285F4" alt="Chrome 116+" />
  <img src="https://img.shields.io/badge/Edge-116%2B-0078D7" alt="Edge 116+" />
  <img src="https://img.shields.io/badge/dependencies-0-33c46b" alt="0 dependencies" />
  <img src="https://img.shields.io/badge/license-MIT-lightgrey" alt="MIT" />
</p>

<p>
  <a href="#-三分钟装好">安装</a> ·
  <a href="#-怎么用">使用</a> ·
  <a href="#-它到底做了什么">原理</a> ·
  <a href="#-常见问题">FAQ</a>
</p>

<img src="docs/preview.png" width="880" alt="界面预览" />

</div>

---

## ✨ 它能干什么

在网页版网易云音乐（`music.163.com`）听歌时，页面右下角会浮出一个按钮：

```
[  下载  ] [ ∨ ]
```

- 点 **「下载」** —— 一键把当前歌曲（或当前歌单全部歌曲）抓下来，存成本地 MP3。
- 点 **「∨」** —— 展开歌曲面板，实时看每一首的下载状态：`下载中` / `已下载` / `已跳过`，以及总进度 `xx/xx`。
- **下载失败的曲目会自动沉到底部单独的红色区块**，标题直接写「下载失败 N 首」，鼠标悬停能看到具体原因（VIP 无权限 / 时长不符 / HTTP 错误…）。
- 下载时按钮背景会 **变成进度条**，跟着走。

两种页面情境都支持：

| 页面 | 地址 | 行为 |
| --- | --- | --- |
| 单曲页 | `https://music.163.com/#/song?id={songId}` | 下载这一首 |
| 歌单页 | `https://music.163.com/#/playlist?id={playlistId}` | 下载整个歌单（自动建子目录） |
| 其它页 | 只要底部播放条有歌 | 下载正在播放的那一首 |

## 🎯 六个关键点

**1. 文件名严格按歌手 + 歌名生成**

```
Alan Walker,K-391,Boy In Space - Paradise (PUBG MOBILE合作曲).mp3
```

命名规则对齐网易云官方客户端：

- 歌手之间用逗号，**最多保留前三位**（`BEAUZ,Luke Anders,Ducka Shan` 而不是把五个合作者全列上）；
- Windows 不允许的 `\ / : * ? " < > |` **直接去掉**，官方就是删掉而不是替换成下划线（`Is There Really No Happiness?` → `Is There Really No Happiness.mp3`）；
- 歌名里混进的零宽字符 / 双向控制字符（例如 `We're The Same` 末尾的两个 `U+202C`）一并剔除，否则浏览器会拒绝保存；
- 超长自动按 UTF-8 字节截断，不会因为名字太长写盘失败；`CON`、`NUL` 这类保留设备名自动加前缀。

**2. 可自定义保存目录**

- **浏览器模式（默认，零授权）**：存到「浏览器下载目录 / `NeteaseCatch` /」。子目录名可改，面板顶部会显示这个文件夹名。
- **自定义目录模式**：在面板顶部点「浏览…」，直接授权一个真实文件夹（比如 `D:\Music\云村`），之后：
  - 单曲 → `D:\Music\云村\歌手 - 歌名.mp3`
  - 歌单 → `D:\Music\云村\歌单名\歌手 - 歌名.mp3`

下载目录下面有一个 **「歌单下载到单独目录」** 开关（默认开启）。关掉后歌单不再建子文件夹，直接平铺进当前目录，和单曲混在一起；开关状态即时生效，下一首歌就按新规则落盘。

**3. 已有同名歌曲直接跳过**

写盘前先查目标文件是否存在（自定义目录模式直接查文件系统；浏览器模式查下载记录），存在就标记「已跳过」，不重复下载、不覆盖。

**4. 按时长校验，防止下到试听片段**

每首歌下载完都会用内置的 MP3 解析器（解析 Xing/Info 头或逐帧统计）算出 **真实时长**，和网易云返回的歌曲时长比对：

```
| 实际时长 - 目标时长 | ≤ 容差(默认 3 秒)
```

不匹配就判为失败并提示「可能为试听片段」，绝不给你塞一个 30 秒的假文件。

**5. 抓的是页面正在用的真实音频地址**

取流按四级优先级来：

1. **页面代发接口** —— 在页面上下文（同源、自动带登录 Cookie）批量调 `/api/song/enhance/player/url` 拿地址。VIP 曲目（`fee=1`）只有这条路能拿到；
2. **播放器实际请求过的地址** —— MAIN world hook 了 `player/url` 响应与 `HTMLMediaElement.src`；
3. 正在播放的那首的 `<audio>` 地址；
4. 官方外链接口 `song/media/outer/url`（免登录可用，VIP 会被 302 到 `/404`）。

为什么不在扩展里直接请求？扩展发出的 fetch 属于**跨站请求**，浏览器不会带上 `SameSite=Lax` 的 `MUSIC_U`，服务端当你是未登录 —— 这就是 VIP 曲目在旧版本里必然失败的原因。所以这类请求必须由页面自己发。

**6. 界面零侵入**

悬浮按钮用 Shadow DOM 隔离，不会跟网易云自己的样式打架；只在 `music.163.com` 生效，不读取任何其它网站的数据。

## 🚀 三分钟装好

1. 下载本仓库（`Code` → `Download ZIP`，或 `git clone`）。
2. 打开 Chrome / Edge，地址栏输入：
   - Chrome：`chrome://extensions`
   - Edge：`edge://extensions`
3. 右上角打开 **开发者模式**，点 **加载已解压的扩展程序**，选择本项目根目录（有 `manifest.json` 的那层）。
4. 打开 <https://music.163.com> ，登录（不登录也能下免费歌曲），刷新一次页面。

> 需要 Chrome / Edge **116 及以上**（用到了 Manifest V3 的 `world: MAIN` 内容脚本与 Offscreen API）。

## 🎧 怎么用

```
1. 打开任意单曲页 / 歌单页
2. 右下角 [ 下载 ] —— 点它
3. 按钮变进度条，点 [ ∨ ] 看每首歌的状态
4. 去文件夹里收歌
```

想换目录：

```
点 [ ∨ ] → 面板顶部「下载目录」→ 点「浏览…」→ 选一个文件夹 → 之后所有下载都进这里
```

想改并发数 / 关闭时长校验 / 文件名加序号：

```
点 [ ∨ ] → 偏好设置 → 改完保存（或右键扩展图标 → 选项）
```

## 🔧 它到底做了什么

```
                ┌───────────────────────── music.163.com 页面 ─────────────────────────┐
                │                                                                      │
  [页面主世界]   │  inject-main.js  hook  fetch / XHR / HTMLMediaElement.src            │
   MAIN world   │        ├── 捕获 player/url 响应里的 { songId → 真实音频URL }          │
                │        └── 代发 /api/song/enhance/player/url（带登录 Cookie · VIP 靠它）│
                │                          │ postMessage                               │
                │  [隔离世界] content.js   ▼                                           │
                │   ├─ 解析当前页面 → 歌曲 id 列表（歌单页读内嵌 JSON，失败退回 DOM）   │
                │   ├─ 批量要地址 → 逐首下载（查重 → 时长校验 → 写盘）                  │
                │   ├─ 渲染 [ 下载 ][∨] 悬浮 UI（Shadow DOM）                          │
                │   └─ File System Access API → 直接写用户选的本地目录                  │
                └──────────────────────────────┬───────────────────────────────────────┘
                                               │ runtime message
                ┌──────────────────────────────▼───────────────────────────────────────┐
                │  background.js (Service Worker)                                      │
                │   ├─ 路由消息 · 维护 offscreen 文档                                   │
                │   └─ 调 /api/song/detail 批量取歌名、歌手、时长                       │
                │                                                                      │
                │  offscreen.js（扩展源，拥有 host 权限）                                │
                │   ├─ fetch 音频（不受 CORS 限制，带登录 cookie）                       │
                │   ├─ 解析 MP3 帧 / Xing 头 → 真实时长                                 │
                │   └─ Blob → chrome.downloads 写盘                                    │
                └──────────────────────────────────────────────────────────────────────┘
```

要点：

- **为什么不直接在页面里 `fetch` 音频？** CDN 不返回 `Access-Control-Allow-Origin`，页面上下文读不到响应体；扩展在 offscreen 文档里带 host 权限请求才拿得到二进制。
- **为什么时长能算准？** `src/lib/mp3.js` 会跳过 ID3v2、定位第一个合法帧头、优先读 Xing/Info 的帧数字段，没有就逐帧累加——都不用把整个文件解码。
- **为什么能跳过已存在？** 自定义目录模式直接 `getFileHandle()` 探测；浏览器模式用 `chrome.downloads.search()` 查历史记录里的同名同路径文件。

## ⚙️ 设置项一览

| 设置 | 默认 | 说明 |
| --- | --- | --- |
| 保存模式 | 浏览器下载目录 | 可切换为自定义目录（需授权） |
| 下载子目录 | `NeteaseCatch` | 仅浏览器模式，可留空 |
| 并发数 | `2` | 1–4，太高容易被限速 |

## ❓ 常见问题

**Q：点了下载没反应 / 提示「没有识别到可下载的歌曲」？**
A：确认当前页面是单曲页或歌单页（URL 里带 `song?id=` 或 `playlist?id=`）。如果是从首页动态进去的，点开具体歌曲后再试。

**Q：某几首显示「下载失败」？**
A：鼠标悬停在那一条上能看到具体原因。常见三种：
- `时长不符…可能为试听片段` —— 该曲目你的账号无完整播放权限（VIP / 数字专辑）。
- `HTTP 403 / 404` —— CDN 链接过期或地区受限，重新点一次下载会重新签发。
- `非音频响应` —— 被风控拦截，稍等几分钟再试。

**Q：为什么下载的码率是 128k / 320k 不等？**
A：走的是你账号当前能拿到的最高可用音质，跟网页播放器保持一致。

**Q：换了台电脑 / 重开浏览器，自定义目录还要重新选吗？**
A：目录句柄存在浏览器的 IndexedDB 里，正常重启会保留；如果浏览器清过站点数据或授权过期（面板上会标「需授权」），点一下「更换」重新选一次即可。

**Q：会影响正常听歌吗？**
A：不会。插件只读取页面已有的播放信息，不注入播放器逻辑，不改动页面数据。

**Q：能下 VIP 歌曲吗？**
A：能——前提是你在网页上登录的账号本来就能完整播放这首。插件先用「页面代发接口」以你的登录态取流；接口返回 `-110`（无权限）时会退回公开外链（对 VIP 曲目通常是 404），并在失败项上写明原因。本来就只能试听的会被时长校验拦住。

**Q：歌单里某一首一直失败，提示 `-110` / VIP？**
A：那首在你的账号下没有完整播放权限。先在网页上点播放一次，让插件 hook 到真实地址后再点下载；还不行就是权限本身的问题（会员过期 / 地区限制 / 已下架）。

**Q：为什么同一张歌单，9 首能下、1 首不行？**
A：典型就是那 1 首是 VIP 曲目（`fee=1`），而其余是免费或已购曲目。旧版本所有请求都从扩展发出、不带登录态，VIP 曲目必然 404；现在改为页面代发后即可正常取流。

## 📁 目录结构

```
NeteaseCatch/
├── manifest.json               # MV3 清单
├── icons/                      # 16/32/48/128 图标
├── src/
│   ├── background.js           # Service Worker：消息路由 / 元数据 / 下载查询
│   ├── content/
│   │   ├── inject-main.js      # MAIN world：hook 取流请求与媒体地址
│   │   ├── content.js          # 主逻辑：识别、任务队列、写盘
│   │   ├── ui.js               # Shadow DOM 悬浮 UI
│   │   └── fs.js               # 本地目录授权与写文件
│   ├── lib/
│   │   ├── util.js             # 文件名清洗 / 配置读写
│   │   ├── mp3.js              # 纯 JS MP3 时长解析
│   │   └── pageinfo.js         # 页面上下文与歌曲列表抽取
│   ├── offscreen/
│   │   ├── offscreen.html
│   │   └── offscreen.js        # 跨域取流 / 时长解析 / Blob 落盘
│   └── options/
│       ├── options.html
│       └── options.js
└── README.md
```

## 🧪 已知限制

- 歌单超过 1000 首时，页面只渲染部分数据，插件按页面能读到的为准。
- 极少数曲目 CDN 只给 `m4a`，当前版本按 MP3 处理会判为非音频而失败。
- 不支持 Firefox / Safari（依赖 Manifest V3 的 offscreen 与 `world: MAIN`）。

## 🧑‍💻 开发与自检

仓库自带纯 Node 的自检脚本，改了文件名规则或 MP3 解析逻辑后跑一下：

```bash
npm test          # 全量自检：文件名 / URL 解析 / MP3 解析 / 主世界取流通道 / manifest 完整性
npm run check     # 只校验 manifest 与所有静态文件的引用
```

调试技巧：

- `chrome://extensions` → 本扩展 → **Service Worker** 打开控制台看后台日志。
- 页面里按 F12，Console 上方把上下文切到 **NeteaseCatch**（内容脚本的隔离世界）看 UI 逻辑日志。
- Offscreen 文档：`chrome://extensions` 里点「检查视图 · offscreen.html」。

## 📄 License

MIT，见 [LICENSE](LICENSE)。

本项目仅供个人学习与自用备份，请支持正版音乐。
