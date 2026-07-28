/** Detect browser quirks around Web MIDI (esp. Firefox site-permission add-on). */

export type MidiBrowserKind = "chromium" | "firefox" | "safari" | "other";

export function detectMidiBrowser(): MidiBrowserKind {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent;
  if (/Firefox\//i.test(ua)) return "firefox";
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua) && !/Chromium\//i.test(ua) && !/Edg\//i.test(ua)) {
    return "safari";
  }
  if (/Chrome\//i.test(ua) || /Chromium\//i.test(ua) || /Edg\//i.test(ua)) return "chromium";
  return "other";
}

export function isSecureMidiContext(): boolean {
  if (typeof window === "undefined") return false;
  return window.isSecureContext;
}

/** Map requestMIDIAccess failures to a user-facing message. */
export function explainMidiError(err: unknown, locale: "zh" | "en" = "zh"): string {
  const msg = err instanceof Error ? err.message : String(err);
  const browser = detectMidiBrowser();
  const lower = msg.toLowerCase();

  const isAddonGate =
    lower.includes("site permission") ||
    lower.includes("sitepermission") ||
    lower.includes("addon") ||
    lower.includes("add-on");

  if (browser === "firefox" || isAddonGate) {
    return locale === "zh"
      ? "Firefox 需要安装站点 MIDI 权限扩展才能使用。请先连接 MIDI 设备，再点「刷新」——浏览器会弹出安装提示；安装并允许后刷新页面再试。更省事的做法：用 Chrome / Edge 打开本站。"
      : "Firefox needs a site-permission add-on for Web MIDI. Connect a MIDI device, click Refresh (Firefox will offer to install the add-on), allow it, then reload. Or use Chrome / Edge.";
  }

  if (browser === "safari") {
    return locale === "zh"
      ? "Safari 不支持 Web MIDI。请改用 Chrome 或 Edge。"
      : "Safari does not support Web MIDI. Please use Chrome or Edge.";
  }

  if (!isSecureMidiContext()) {
    return locale === "zh"
      ? "Web MIDI 需要安全上下文（https 或 localhost）。"
      : "Web MIDI requires a secure context (https or localhost).";
  }

  if (lower.includes("denied") || lower.includes("not allowed") || lower.includes("permission")) {
    return locale === "zh"
      ? "已拒绝 MIDI 权限。请在地址栏站点设置中允许 MIDI，或改用 Chrome / Edge。"
      : "MIDI permission was denied. Allow MIDI in site settings, or use Chrome / Edge.";
  }

  return msg || (locale === "zh" ? "无法访问 MIDI" : "Could not access MIDI");
}
