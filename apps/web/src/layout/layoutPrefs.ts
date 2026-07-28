const KEY = "midide.layout";

export interface LayoutPrefs {
  /** 乐谱区占(乐谱+右栏)的比例 0.2–0.8 */
  editorRatio: number;
  sidebarCollapsed: boolean;
  editorCollapsed: boolean;
  panelCollapsed: boolean;
}

const DEFAULTS: LayoutPrefs = {
  editorRatio: 0.46,
  sidebarCollapsed: false,
  editorCollapsed: false,
  panelCollapsed: false,
};

export function loadLayoutPrefs(): LayoutPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<LayoutPrefs>;
    return {
      editorRatio: clampRatio(parsed.editorRatio ?? DEFAULTS.editorRatio),
      sidebarCollapsed: !!parsed.sidebarCollapsed,
      editorCollapsed: !!parsed.editorCollapsed,
      panelCollapsed: !!parsed.panelCollapsed,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveLayoutPrefs(prefs: LayoutPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

export function clampRatio(r: number): number {
  return Math.min(0.8, Math.max(0.2, r));
}
