import { commonTranslations } from "./modules/common";
import { filesTranslations } from "./modules/files";
import { transportTranslations } from "./modules/transport";
import { rollTranslations } from "./modules/roll";
import { irTranslations } from "./modules/ir";
import { editorTranslations } from "./modules/editor";
import { midiTranslations } from "./modules/midi";
import { settingsTranslations } from "./modules/settings";
import { earTranslations } from "./modules/ear";
import { sheetTranslations } from "./modules/sheet";

export type Locale = "zh" | "en";

type Leaf = { en: string; zh: string };
type Nested = { [key: string]: Leaf | Nested };

const structure: Nested = {
  ...commonTranslations,
  ...filesTranslations,
  ...transportTranslations,
  ...rollTranslations,
  ...irTranslations,
  ...editorTranslations,
  ...midiTranslations,
  ...settingsTranslations,
  ...earTranslations,
  ...sheetTranslations,
};

/** key-first → locale-first(与 viresume transformToLanguageFirst 同思路) */
function transformToLocaleFirst(node: Nested): Record<Locale, Record<string, unknown>> {
  const result: Record<Locale, Record<string, unknown>> = { en: {}, zh: {} };

  function walk(src: Nested, path: string[]) {
    for (const [key, value] of Object.entries(src)) {
      // Must be string leaves — objects like lang:{en:{…},zh:{…}} also have en/zh keys
      if (
        value &&
        typeof value === "object" &&
        typeof (value as Leaf).en === "string" &&
        typeof (value as Leaf).zh === "string"
      ) {
        const leaf = value as Leaf;
        let enNode: Record<string, unknown> = result.en;
        let zhNode: Record<string, unknown> = result.zh;
        for (const p of path) {
          enNode[p] ??= {};
          zhNode[p] ??= {};
          enNode = enNode[p] as Record<string, unknown>;
          zhNode = zhNode[p] as Record<string, unknown>;
        }
        enNode[key] = leaf.en;
        zhNode[key] = leaf.zh;
      } else {
        walk(value as Nested, [...path, key]);
      }
    }
  }

  walk(node, []);
  return result;
}

export const messages = transformToLocaleFirst(structure);

export function lookup(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  const parts = key.split(".");
  let cur: unknown = messages[locale];
  for (const p of parts) {
    if (cur && typeof cur === "object" && p in (cur as object)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      cur = undefined;
      break;
    }
  }
  let text = typeof cur === "string" ? cur : key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}
