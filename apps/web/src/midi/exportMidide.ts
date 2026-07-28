/** Build .midide source from a chord beat grid (mirrors chord_recorder._export_midide). */

export type MidideProjectMeta = {
  title: string;
  key: string;
  tempo: number;
  beatsPerBar: number;
  beatUnit: number;
  barsPerRow: number;
};

function durationToken(beats: number): string {
  if (beats === 1) return "0";
  if (beats === 2) return "0h";
  if (beats === 3) return "0h.";
  if (beats === 4) return "0w";
  return "0w";
}

/** Merge consecutive same chords within a bar into chord + rest duration. */
function encodeBar(chords: string[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < chords.length) {
    const current = chords[i]?.trim() ?? "";
    if (!current) {
      parts.push("0");
      i += 1;
      continue;
    }
    let duration = 1;
    while (i + duration < chords.length && (chords[i + duration]?.trim() ?? "") === current) {
      duration += 1;
    }
    parts.push(`${current} ${durationToken(duration)}`);
    i += duration;
  }
  return parts.join(" ");
}

export function exportChordGridToMidide(meta: MidideProjectMeta, cells: string[]): string {
  const lines: string[] = [
    `#TITLE=${meta.title}`,
    `#KEY=${meta.key}`,
    `#TEMPO=${meta.tempo}`,
    `#TIME=${meta.beatsPerBar}/${meta.beatUnit}`,
    "#UNIT=q",
    "#CHORD_PATTERN=rhythmic,guitar_arpeggio,folk_guitar,walking_bass",
    "",
  ];

  const { beatsPerBar, barsPerRow } = meta;
  let lastNonEmpty = -1;
  for (let i = cells.length - 1; i >= 0; i--) {
    if (cells[i]?.trim()) {
      lastNonEmpty = i;
      break;
    }
  }

  if (lastNonEmpty < 0) {
    lines.push(`${Array(beatsPerBar).fill("0").join(" ")} |`);
    return lines.join("\n") + "\n";
  }

  const cellsPerRow = barsPerRow * beatsPerBar;
  const totalRows = Math.floor(lastNonEmpty / cellsPerRow) + 1;

  for (let rowIdx = 0; rowIdx < totalRows; rowIdx++) {
    const rowStart = rowIdx * cellsPerRow;
    const rowEnd = Math.min(rowStart + cellsPerRow, lastNonEmpty + 1);
    const barsInRow: string[] = [];

    for (let barIdx = 0; barIdx < barsPerRow; barIdx++) {
      const barStart = rowStart + barIdx * beatsPerBar;
      if (barStart >= rowEnd) break;

      const barChords: string[] = [];
      for (let beat = 0; beat < beatsPerBar; beat++) {
        const cellIdx = barStart + beat;
        if (cellIdx < cells.length && cellIdx < rowEnd) {
          barChords.push(cells[cellIdx]?.trim() ?? "");
        } else {
          barChords.push("");
        }
      }
      barsInRow.push(encodeBar(barChords));
    }

    if (barsInRow.length > 0) {
      const lineEnd = rowIdx === totalRows - 1 ? "||" : "|";
      lines.push(`${barsInRow.join(" | ")} ${lineEnd}`);
    }
  }

  return lines.join("\n") + "\n";
}
