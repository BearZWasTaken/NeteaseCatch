/* 轻量 ID3v2.3 标签写入（无依赖）
 * 支持：TIT2 标题 / TPE1 艺术家 / TPE2 专辑艺术家 / TALB 专辑 / TRCK 音轨 /
 *       TYER 年份 / TLEN 时长 / APIC 封面
 * 用法：
 *   const tag = NCM.id3.buildTag({title, artists:[..], album, track, year, durationMs}, {buf, mime});
 *   const out = NCM.id3.compose(audioUint8, meta, cover);
 */
(function (root) {
  const G = (root.NCM = root.NCM || {});
  const ID3 = (G.id3 = G.id3 || {});

  function frame(id, body) {
    const out = new Uint8Array(10 + body.length);
    for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
    const n = body.length;
    out[4] = (n >>> 24) & 0xff;
    out[5] = (n >>> 16) & 0xff;
    out[6] = (n >>> 8) & 0xff;
    out[7] = n & 0xff;
    out[8] = 0;
    out[9] = 0;
    out.set(body, 10);
    return out;
  }

  /** UTF-16LE + BOM 的文本帧（v2.3 对中文最稳） */
  function textFrame(id, text) {
    const t = String(text == null ? '' : text);
    if (!t) return null;
    const body = new Uint8Array(3 + t.length * 2);
    body[0] = 0x01; // ISO-8859-1 之外的编码标记：1 = UTF-16 with BOM
    body[1] = 0xff;
    body[2] = 0xfe;
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      body[3 + i * 2] = c & 0xff;
      body[4 + i * 2] = (c >> 8) & 0xff;
    }
    return frame(id, body);
  }

  function apicFrame(coverBytes, mime) {
    const data = coverBytes instanceof Uint8Array ? coverBytes : new Uint8Array(coverBytes);
    const mimeBytes = new TextEncoder().encode(mime || 'image/jpeg');
    const body = new Uint8Array(1 + mimeBytes.length + 1 + 1 + 1 + data.length);
    let p = 0;
    body[p++] = 0x00; // 描述用 latin-1
    body.set(mimeBytes, p);
    p += mimeBytes.length;
    body[p++] = 0x00; // MIME 结束
    body[p++] = 0x03; // 图片类型：封面（正面）
    body[p++] = 0x00; // 描述为空
    body.set(data, p);
    return frame('APIC', body);
  }

  /** 生成完整 ID3v2.3 标签（含 10 字节头） */
  ID3.buildTag = function (meta, cover) {
    meta = meta || {};
    const frames = [];
    const add = (f) => {
      if (f) frames.push(f);
    };

    const artists = Array.isArray(meta.artists) ? meta.artists.filter(Boolean) : meta.artists ? [meta.artists] : [];
    add(textFrame('TIT2', meta.title));
    add(textFrame('TPE1', artists.join('/')));
    add(textFrame('TPE2', artists[0] || ''));
    add(textFrame('TALB', meta.album));
    if (meta.track) add(textFrame('TRCK', String(meta.track)));
    if (meta.year) add(textFrame('TYER', String(meta.year)));
    if (meta.durationMs) add(textFrame('TLEN', String(Math.round(meta.durationMs))));
    if (cover && cover.bytes && cover.bytes.length) add(apicFrame(cover.bytes, cover.mime));

    const bodyLen = frames.reduce((acc, f) => acc + f.length, 0);
    const out = new Uint8Array(10 + bodyLen);
    out[0] = 0x49; // I
    out[1] = 0x44; // D
    out[2] = 0x33; // 3
    out[3] = 0x03; // v2.3
    out[4] = 0x00;
    out[5] = 0x00;
    out[6] = (bodyLen >>> 21) & 0x7f;
    out[7] = (bodyLen >>> 14) & 0x7f;
    out[8] = (bodyLen >>> 7) & 0x7f;
    out[9] = bodyLen & 0x7f;
    let p = 10;
    for (const f of frames) {
      out.set(f, p);
      p += f.length;
    }
    return out;
  };

  /** 去掉文件开头已有的 ID3v2 标签，返回纯音频数据 */
  ID3.stripTag = function (bytes) {
    let offset = 0;
    while (
      offset + 10 <= bytes.length &&
      bytes[offset] === 0x49 &&
      bytes[offset + 1] === 0x44 &&
      bytes[offset + 2] === 0x33
    ) {
      const flags = bytes[offset + 5];
      const size =
        ((bytes[offset + 6] & 0x7f) << 21) |
        ((bytes[offset + 7] & 0x7f) << 14) |
        ((bytes[offset + 8] & 0x7f) << 7) |
        (bytes[offset + 9] & 0x7f);
      offset += 10 + size + (flags & 0x10 ? 10 : 0);
    }
    return bytes.subarray(offset);
  };

  /** 用新标签包裹音频数据 */
  ID3.compose = function (audio, meta, cover) {
    const pure = ID3.stripTag(audio);
    const tag = ID3.buildTag(meta, cover);
    const out = new Uint8Array(tag.length + pure.length);
    out.set(tag, 0);
    out.set(pure, tag.length);
    return out;
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
