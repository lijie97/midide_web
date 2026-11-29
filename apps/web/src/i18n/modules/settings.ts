export const settingsTranslations = {
  settings: {
    title: { en: "Settings", zh: "设置" },
    temperament: { en: "Temperament", zh: "律制" },
    temperamentHint: {
      en: "Retunes browser SoundFont playback. Exported .mid stays 12-TET. Local helper is also 12-TET.",
      zh: "只改浏览器音色播放。导出的 .mid 仍是十二平均律；本地低延迟桥也不变。",
    },
    a4: { en: "A4 frequency", zh: "A4 频率" },
    a4Unit: { en: "Hz", zh: "Hz" },
    tonic: { en: "Just / meantone tonic", zh: "纯律 / 中庸律主音" },
    tonicScore: { en: "Follow score #KEY", zh: "跟随乐谱 #KEY" },
    tonicFixed: { en: "Fixed key", zh: "固定调" },
    tonicHint: {
      en: "Just, Pythagorean and meantone are keyed to a tonic. Well temperaments stay historically anchored on C.",
      zh: "纯律、五度相生、中庸律以主音为 1/1。韦克迈斯特等好律仍以 C 为历史锚点。",
    },
    offsets: { en: "Cents vs 12-TET", zh: "相对十二平均律(音分)" },
    preview: { en: "Preview", zh: "试听" },
    previewTriad: { en: "I triad", zh: "主和弦" },
    previewScale: { en: "Scale 1–1'", zh: "音阶 1–1'" },
    previewEqual: { en: "Compare 12-TET", zh: "对比平均律" },
    humanize: { en: "Natural playback", zh: "自然化演奏" },
    humanizeHint: {
      en: "Adds small timing drift, accents by beat position, varied strum speed and a breath before chord changes. Applies to playback and exported .mid; the score itself is unchanged. Same score → same result every time.",
      zh: "加入细微的时值偏移、按拍位分强弱、扫弦快慢变化、换和弦前稍早松开。作用于播放和导出的 .mid，乐谱本身不变；同一份乐谱每次结果相同。",
    },
    humanizeFileHint: {
      en: "Per file: #HUMANIZE=off|light|medium|strong|0–100 overrides this. #SWING=8 or 8:62 adds swing; #SEED=2 picks another variation.",
      zh: "单个文件可在文件头写 #HUMANIZE=off|light|medium|strong|0–100 覆盖此处；#SWING=8 或 8:62 加摇摆；#SEED=2 换一种随机变化。",
    },
    humanizeFileOverride: { en: "This file sets #HUMANIZE=", zh: "当前文件已设置 #HUMANIZE=" },
    drumVariation: { en: "Drum variation & fills", zh: "鼓的变化与过门" },
    drumVariationHint: {
      en: "Bars inside a phrase repeat the same groove; every 4th bar gets a small change, the end of a phrase or section gets a fill, and the next section opens with a crash. Higher values mean more ghost notes and longer fills. Sections start at comment lines naming a section (; Verse, ; Chorus, ; 主歌, ; B段); lyric comments are ignored.",
      zh: "同一乐句里各小节保持相同律动，每 4 小节做一次小变化，乐句或段落结尾加过门，新段落第一拍打吊镲。数值越大，装饰音越多、过门越长。段落从写段落名的注释行开始（; 主歌、; 副歌、; Verse、; B段），歌词注释不算分界。",
    },
    drumVariationFileHint: {
      en: "Per file: #DRUM_VARIATION=off|light|medium|strong|0–100 overrides this.",
      zh: "单个文件可在文件头写 #DRUM_VARIATION=off|light|medium|strong|0–100 覆盖此处。",
    },
    drumVariationFileOverride: { en: "This file sets #DRUM_VARIATION=", zh: "当前文件已设置 #DRUM_VARIATION=" },
    humanizeLevels: {
      off: { en: "Off", zh: "关" },
      light: { en: "Light", zh: "轻" },
      medium: { en: "Medium", zh: "中" },
      strong: { en: "Strong", zh: "强" },
    },
    names: {
      equal: { en: "12-TET", zh: "十二平均律" },
      just5: { en: "5-limit just", zh: "五限纯律" },
      just7: { en: "7-limit just", zh: "七限纯律" },
      pythagorean: { en: "Pythagorean", zh: "五度相生" },
      meantone: { en: "¼-comma meantone", zh: "四分之一逗号中庸律" },
      werckmeister3: { en: "Werckmeister III", zh: "韦克迈斯特 III" },
      kirnberger3: { en: "Kirnberger III", zh: "基恩伯格 III" },
      vallotti: { en: "Vallotti", zh: "瓦洛蒂" },
    },
    blurb: {
      equal: {
        en: "Equal semitones. Default modern tuning.",
        zh: "半音等距，现代默认。",
      },
      just5: {
        en: "5-limit ratios from the tonic (5/4 third, 3/2 fifth).",
        zh: "以主音为 1/1 的五限比率（大三度 5/4，五度 3/2）。",
      },
      just7: {
        en: "Like 5-limit, but m7 = 7/4 and tritone = 7/5.",
        zh: "五限为底，小七改 7/4，三全音改 7/5。",
      },
      pythagorean: {
        en: "Stack of pure fifths (3/2). Bright thirds.",
        zh: "纯五度（3/2）相生，大三度偏亮。",
      },
      meantone: {
        en: "Fifths flattened by ¼ syntonic comma so major thirds are 5/4.",
        zh: "五度各窄 1/4 同音逗号，换来纯大三度 5/4。",
      },
      werckmeister3: {
        en: "Baroque well temperament. Keys keep their color; C is the anchor.",
        zh: "巴洛克好律，各调性格不同，锚在 C。",
      },
      kirnberger3: {
        en: "Well temperament with three ¼-comma fifths.",
        zh: "三条 1/4 逗号五度的好律。",
      },
      vallotti: {
        en: "Six fifths narrowed by 1/6 comma (F–B).",
        zh: "F 到 B 的六条五度各窄 1/6 逗号。",
      },
    },
  },
};
