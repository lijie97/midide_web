// TextEncoder 在 Node 11+ 与所有浏览器均为全局,核心包不引入 DOM lib,故自行声明
declare class TextEncoder {
  encode(input?: string): Uint8Array;
}
