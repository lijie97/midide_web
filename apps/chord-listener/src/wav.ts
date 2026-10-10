export interface AudioData {
  sampleRate: number;
  /** 单声道样本（多声道已取平均）。 */
  samples: Float32Array;
}

/** 读取 WAV（PCM 16/24/32 位整数或 32 位浮点），多声道取平均为单声道。 */
export function readWav(bytes: Uint8Array): AudioData {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("不是 WAV 文件");
  let offset = 12;
  let format = 0, channels = 0, sampleRate = 0, bits = 0;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      if (format === 0xfffe) format = view.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
    } else if (id === "data") {
      if (!channels) throw new Error("WAV 缺少 fmt 块");
      const bytesPerSample = bits / 8;
      const frames = Math.floor(Math.min(size, bytes.length - body) / (bytesPerSample * channels));
      const samples = new Float32Array(frames);
      for (let f = 0; f < frames; f++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          const p = body + (f * channels + c) * bytesPerSample;
          if (format === 3 && bits === 32) sum += view.getFloat32(p, true);
          else if (format === 1 && bits === 16) sum += view.getInt16(p, true) / 32768;
          else if (format === 1 && bits === 24) sum += ((view.getUint8(p) | (view.getUint8(p + 1) << 8) | (view.getInt8(p + 2) << 16))) / 8388608;
          else if (format === 1 && bits === 32) sum += view.getInt32(p, true) / 2147483648;
          else throw new Error(`不支持的 WAV 格式 format=${format} bits=${bits}`);
        }
        samples[f] = sum / channels;
      }
      return { sampleRate, samples };
    }
    offset = body + size + (size & 1);
  }
  throw new Error("WAV 缺少 data 块");
}

/** 生成单声道 32 位浮点 WAV。 */
export function writeWav(audio: AudioData): Uint8Array {
  const dataBytes = audio.samples.length * 4;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const put = (o: number, s: string) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
  put(0, "RIFF"); view.setUint32(4, 36 + dataBytes, true); put(8, "WAVE");
  put(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 3, true); view.setUint16(22, 1, true);
  view.setUint32(24, audio.sampleRate, true); view.setUint32(28, audio.sampleRate * 4, true);
  view.setUint16(32, 4, true); view.setUint16(34, 32, true);
  put(36, "data"); view.setUint32(40, dataBytes, true);
  for (let i = 0; i < audio.samples.length; i++) view.setFloat32(44 + i * 4, audio.samples[i], true);
  return out;
}
