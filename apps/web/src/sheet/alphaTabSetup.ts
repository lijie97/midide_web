import type { AlphaTabApi, model } from "@coderline/alphatab";
import bravuraWoff2 from "@coderline/alphatab/font/Bravura.woff2?url";
import bravuraWoff from "@coderline/alphatab/font/Bravura.woff?url";
import bravuraOtf from "@coderline/alphatab/font/Bravura.otf?url";

export type AlphaTabModule = typeof import("@coderline/alphatab");

let alphaTabModule: Promise<AlphaTabModule> | null = null;
export function loadAlphaTab(): Promise<AlphaTabModule> {
  alphaTabModule ??= import("@coderline/alphatab");
  return alphaTabModule;
}

/** 纯排版:不用 Worker、不带播放器、一次排完(打印需要完整 DOM) */
export function createSheetApi(
  at: AlphaTabModule,
  el: HTMLElement,
  display: { barsPerRow: number; scale: number },
): AlphaTabApi {
  return new at.AlphaTabApi(el, {
    core: {
      useWorkers: false,
      enableLazyLoading: false,
      smuflFontSources: new Map([
        [at.FontFileFormat.Woff2, bravuraWoff2],
        [at.FontFileFormat.Woff, bravuraWoff],
        [at.FontFileFormat.OpenType, bravuraOtf],
      ]),
    },
    player: { enablePlayer: false },
    display: { layoutMode: at.LayoutMode.Page, ...display },
    notation: { elements: new Map([[at.NotationElement.EffectDynamics, false]]) },
  });
}

/** 排版宽度(CSS px);打印时整体缩放到 A4 可打印宽度 */
const PRINT_RENDER_WIDTH = 1000;
const PRINT_ZOOM = 0.7;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/**
 * 在页面外按固定纸张宽度重新排一份,放进隐藏 iframe 调用打印。
 * 不用 alphaTab 自带的弹窗打印:弹窗容易被浏览器拦截。
 * 各排版块原本是绝对定位,这里改为按纵向顺序排列,并禁止块内分页,避免一行谱被切到两页。
 */
export async function printScore(
  at: AlphaTabModule,
  score: model.Score,
  trackIndexes: number[],
  options: { barsPerRow: number; title: string },
): Promise<void> {
  const holder = document.createElement("div");
  holder.style.cssText = `position:fixed;left:-${PRINT_RENDER_WIDTH * 3}px;top:0;width:${PRINT_RENDER_WIDTH}px;visibility:hidden;`;
  const el = document.createElement("div");
  holder.appendChild(el);
  document.body.appendChild(holder);

  const printer = createSheetApi(at, el, { barsPerRow: options.barsPerRow, scale: 1 });
  try {
    await new Promise<void>((resolve, reject) => {
      printer.postRenderFinished.on(() => resolve());
      printer.error.on((e) => reject(e));
      printer.renderScore(score, trackIndexes);
    });
    await new Promise((r) => requestAnimationFrame(() => r(null)));

    const surface = el.querySelector<HTMLElement>(".at-surface");
    if (!surface) throw new Error("alphaTab produced no output");
    const blocks = [...surface.children]
      .filter((c): c is HTMLElement => c instanceof HTMLElement && c.querySelector("svg") !== null)
      .map((c) => ({ el: c, top: c.offsetTop, height: c.offsetHeight }))
      .sort((a, b) => a.top - b.top);
    let bottom = 0;
    const rows = blocks
      .map((b) => {
        const gap = Math.max(0, b.top - bottom);
        bottom = b.top + b.height;
        const clone = b.el.cloneNode(true) as HTMLElement;
        clone.style.position = "relative";
        clone.style.left = "0";
        clone.style.top = "0";
        clone.style.display = "block";
        clone.style.marginTop = `${gap}px`;
        clone.className = "print-block";
        return clone.outerHTML;
      })
      .join("");

    const styles = [...document.querySelectorAll("style#alphaTabStyleShared, style#alphaTabStyle")]
      .map((s) => s.outerHTML)
      .join("");

    const iframe = document.createElement("iframe");
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument!;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(options.title)}</title>${styles}
<style>
@page { size: A4; margin: 10mm; }
html, body { margin: 0; background: #fff; }
.print-root { width: ${PRINT_RENDER_WIDTH}px; zoom: ${PRINT_ZOOM}; }
.print-block { break-inside: avoid; page-break-inside: avoid; }
</style></head><body><div class="print-root at-surface at">${rows}</div></body></html>`);
    doc.close();

    const win = iframe.contentWindow!;
    await doc.fonts.load("16px alphaTab").catch(() => undefined);
    await doc.fonts.ready;
    const cleanup = () => setTimeout(() => iframe.remove(), 500);
    win.addEventListener("afterprint", cleanup, { once: true });
    win.focus();
    win.print();
  } finally {
    printer.destroy();
    holder.remove();
  }
}
