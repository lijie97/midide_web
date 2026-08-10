/** 录入工程的初始 .midide 源码(grid 直连文本,后续都是增量文本编辑) */

export type MidideProjectMeta = {
  title: string;
  key: string;
  tempo: number;
  beatsPerBar: number;
  beatUnit: number;
  barsPerRow: number;
};

/**
 * 新建录入工程:元数据头 + `rows` 行空小节。
 * 每拍一个 0(不预合并),让 grid 可以精确地按拍插入和弦记号。
 */
export function newChordProjectSource(meta: MidideProjectMeta, rows = 8): string {
  const lines: string[] = [
    `#TITLE=${meta.title}`,
    `#KEY=${meta.key}`,
    `#TEMPO=${meta.tempo}`,
    `#TIME=${meta.beatsPerBar}/${meta.beatUnit}`,
    "#UNIT=q",
    "#CHORD_PATTERN=rhythmic,guitar_arpeggio,folk_guitar,walking_bass",
    "",
  ];
  const bar = Array(meta.beatsPerBar).fill("0").join(" ");
  const row = Array(Math.max(1, meta.barsPerRow)).fill(bar).join(" | ") + " |";
  for (let r = 0; r < Math.max(1, rows); r++) lines.push(row);
  return lines.join("\n") + "\n";
}
