/* 轻量 MP3 时长解析（无依赖）
 * 支持：ID3v2 跳过 / Xing|Info 帧计数 / 逐帧累加
 * 用法： NCM.mp3.duration(arrayBuffer) -> 秒（失败返回 0）
 */
(function (root) {
  const G = (root.NCM = root.NCM || {});
  const MP3 = (G.mp3 = G.mp3 || {});

  const SAMPLE_RATES = {
    3: [44100, 48000, 32000], // MPEG 1
    2: [22050, 24000, 16000], // MPEG 2
    0: [11025, 12000, 8000] // MPEG 2.5
  };

  const BITRATES = {
    '3-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    '3-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    '3-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
  };

  function readU32(b, i) {
    return ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  }

  function indexOfAscii(b, from, to, str) {
    const codes = Array.from(str).map((c) => c.charCodeAt(0));
    const end = to - codes.length;
    outer: for (let i = from; i <= end; i++) {
      for (let j = 0; j < codes.length; j++) {
        if (b[i + j] !== codes[j]) continue outer;
      }
      return i;
    }
    return -1;
  }

  /** 解析单个帧头 */
  function parseHeader(b, i) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
    const verBits = (b[i + 1] >> 3) & 0x03; // 0=2.5 2=2 3=1
    const layerBits = (b[i + 1] >> 1) & 0x03; // 1=III 2=II 3=I
    if (verBits === 1 || layerBits === 0) return null;

    const bitrateIdx = (b[i + 2] >> 4) & 0x0f;
    const srIdx = (b[i + 2] >> 2) & 0x03;
    const padding = (b[i + 2] >> 1) & 0x01;
    if (bitrateIdx === 0 || bitrateIdx === 15 || srIdx === 3) return null;

    const verGroup = verBits === 3 ? 3 : 2; // 3 => MPEG1, 2 => MPEG2 / 2.5
    const layer = 4 - layerBits; // 1,2,3
    const table = BITRATES[verGroup + '-' + layer];
    if (!table) return null;
    const sampleTableKey = verBits === 3 ? 3 : verBits === 2 ? 2 : 0;
    const bitrate = table[bitrateIdx] * 1000;
    const sampleRate = SAMPLE_RATES[sampleTableKey][srIdx];
    const samplesPerFrame = layer === 1 ? 384 : layer === 3 ? (verBits === 3 ? 1152 : 576) : 1152;
    const frameLen = Math.floor((samplesPerFrame / 8) * (bitrate / sampleRate)) + padding;
    if (!isFinite(frameLen) || frameLen < 24) return null;

    return { verBits, layer, bitrate, sampleRate, padding, frameLen, samplesPerFrame };
  }

  /**
   * 计算 MP3 时长（秒）
   * @param {ArrayBuffer|Uint8Array} input
   */
  MP3.duration = function (input) {
    try {
      const b = input instanceof Uint8Array ? input : new Uint8Array(input);
      const len = b.length;
      if (len < 128) return 0;

      let pos = 0;
      // 跳过 ID3v2（可能连续多个）
      while (pos + 10 < len && b[pos] === 0x49 && b[pos + 1] === 0x44 && b[pos + 2] === 0x33) {
        const flag = b[pos + 5];
        const size =
          ((b[pos + 6] & 0x7f) << 21) | ((b[pos + 7] & 0x7f) << 14) | ((b[pos + 8] & 0x7f) << 7) | (b[pos + 9] & 0x7f);
        pos += 10 + size + (flag & 0x10 ? 10 : 0); // footer
      }

      // 找到第一个合法帧头（最多向后找 64KB，容错垃圾数据）
      const scanLimit = Math.min(len - 4, pos + 65536);
      let h = null;
      for (; pos <= scanLimit; pos++) {
        h = parseHeader(b, pos);
        if (h && h.frameLen > 0 && pos + h.frameLen <= len) {
          const n = parseHeader(b, pos + h.frameLen);
          if (!n || n.frameLen > 0) break;
        }
        h = null;
      }
      if (!h) return 0;

      const firstFrame = pos;

      // Xing / Info 头（VBR 或 CBR 的信息帧）
      const frameEnd = Math.min(len, firstFrame + h.frameLen);
      let xingAt = indexOfAscii(b, firstFrame, frameEnd, 'Xing');
      if (xingAt < 0) xingAt = indexOfAscii(b, firstFrame, frameEnd, 'Info');
      if (xingAt > 0 && xingAt + 12 < len) {
        const flags = readU32(b, xingAt + 4);
        if (flags & 0x01) {
          const frames = readU32(b, xingAt + 8);
          if (frames > 0 && frames < 2000000) {
            return (frames * h.samplesPerFrame) / h.sampleRate;
          }
        }
      }

      // 逐帧累加
      let totalSamples = 0;
      let frames = 0;
      let p = firstFrame;
      let lastSampleRate = h.sampleRate;
      while (p + 4 <= len) {
        const fh = parseHeader(b, p);
        if (!fh) {
          p++;
          continue;
        }
        totalSamples += fh.samplesPerFrame;
        lastSampleRate = fh.sampleRate;
        frames++;
        p += fh.frameLen;
      }
      if (!frames) return 0;
      return totalSamples / lastSampleRate;
    } catch (e) {
      return 0;
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
