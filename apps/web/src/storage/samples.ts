export const DEMO_SCORE = `#TITLE=旋律与伴奏演示
#KEY=C
#TEMPO=100
#TIME=4/4
#UNIT=q
#CHORD_PATTERN=rhythmic,bass,drum

; 用 <CHORD_PATTERN:...> 可以在乐曲中途切换伴奏模式
C 1 2 3 4 | G7 5. 6e 7h | <CHORD_PATTERN:block,drum> F 1' 7 6 5 | C 1h^ 1h ||
`;

export const QUEEN_SCORE = `#TITLE=某夜后台
#KEY=G
#TEMPO=97
#TIME=4/4
#UNIT=q
#CHORD_PATTERN=block

G6 0w | Dmaj7 0w | G6 0w | Dmaj7 0w |
G6 0w | Dmaj7 0w | G6 0w | Dmaj7 0w |
G 0w | D 0w | Em 0w | Bm7 0w |
C 0w | Bm7 0h Em 0h | Am7 0w | D 0w |
G 0w | D 0w | Em 0w | Bm7 0w |
C 0w | Bm7 0h Em 0h | Am7 0h D 0h | G 0h D 0h |
C 0w | Bm7 0h Em 0h | C 0h D 0h | Bm7 0h Em 0h |
C 0w | Bm7 0h Em 0h | Am7 0h D 0h | C 0w |
Bm7 0w | C 0w | D 0w | C 0w |
Bm7 0w | C 0w | D 0h. G 0 ||
`;

export const SAMPLES = [
  { name: "旋律与伴奏演示.midide", content: DEMO_SCORE },
  { name: "某夜后台.midide", content: QUEEN_SCORE },
];
