export const DEMO_SCORE = `#TITLE=旋律与伴奏演示
#KEY=C
#TEMPO=100
#TIME=4/4
#UNIT=q
#CHORD_PATTERN=rhythmic,bass,drum

; 用 <CHORD_PATTERN:...> 可以在乐曲中途切换伴奏模式
C 1 2 3 4 | G7 5. 6e 7h | <CHORD_PATTERN:block,drum> F 1' 7 6 5 | C 1h^ 1h ||
`;

/** Built-in scores shown on first launch (original demos only). */
export const SAMPLES = [{ name: "旋律与伴奏演示.midide", content: DEMO_SCORE }];
