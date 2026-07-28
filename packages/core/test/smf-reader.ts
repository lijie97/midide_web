/** 测试用极简 SMF 解析器:读回 encodeMidi 的输出做校验 */

export interface SmfNote {
  track: number;
  channel: number;
  note: number;
  velocity: number;
  onTick: number;
  offTick: number;
}

export interface SmfData {
  format: number;
  division: number;
  trackCount: number;
  trackNames: string[];
  tempoBpm?: number;
  timeSignature?: [number, number];
  notes: SmfNote[];
}

export function readSmf(bytes: Uint8Array): SmfData {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;

  const str4 = () => {
    const s = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    pos += 4;
    return s;
  };
  const u32 = () => {
    const v = dv.getUint32(pos);
    pos += 4;
    return v;
  };
  const u16 = () => {
    const v = dv.getUint16(pos);
    pos += 2;
    return v;
  };

  if (str4() !== "MThd") throw new Error("bad header");
  u32();
  const format = u16();
  const trackCount = u16();
  const division = u16();

  const result: SmfData = { format, division, trackCount, trackNames: [], notes: [] };

  for (let t = 0; t < trackCount; t++) {
    if (str4() !== "MTrk") throw new Error("bad track");
    const len = u32();
    const end = pos + len;
    let tick = 0;
    let runningStatus = 0;
    const pending = new Map<string, { onTick: number; velocity: number }>();

    while (pos < end) {
      // delta
      let delta = 0;
      for (;;) {
        const b = bytes[pos++];
        delta = (delta << 7) | (b & 0x7f);
        if (!(b & 0x80)) break;
      }
      tick += delta;

      let status = bytes[pos];
      if (status & 0x80) {
        pos++;
        runningStatus = status;
      } else {
        status = runningStatus;
      }

      if (status === 0xff) {
        const type = bytes[pos++];
        let mlen = 0;
        for (;;) {
          const b = bytes[pos++];
          mlen = (mlen << 7) | (b & 0x7f);
          if (!(b & 0x80)) break;
        }
        const payload = bytes.slice(pos, pos + mlen);
        pos += mlen;
        if (type === 0x03) result.trackNames.push(new TextDecoder().decode(payload));
        if (type === 0x51) {
          const us = (payload[0] << 16) | (payload[1] << 8) | payload[2];
          result.tempoBpm = Math.round(60_000_000 / us);
        }
        if (type === 0x58) result.timeSignature = [payload[0], 2 ** payload[1]];
        continue;
      }

      const kind = status & 0xf0;
      const channel = status & 0x0f;
      if (kind === 0x90 || kind === 0x80) {
        const note = bytes[pos++];
        const velocity = bytes[pos++];
        const key = `${channel}:${note}`;
        if (kind === 0x90 && velocity > 0) {
          pending.set(key, { onTick: tick, velocity });
        } else {
          const on = pending.get(key);
          if (on) {
            result.notes.push({ track: t, channel, note, velocity: on.velocity, onTick: on.onTick, offTick: tick });
            pending.delete(key);
          }
        }
      } else if (kind === 0xc0) {
        pos += 1;
      } else if (kind === 0xd0) {
        pos += 1;
      } else {
        pos += 2;
      }
    }
  }

  return result;
}
