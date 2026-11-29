// Engine sentences (build reasons, shop tips, augment reasons, intel lines, scout tags…) in the UI
// language. The engine keeps building English text: its tests assert it byte for byte, some logic
// reads it back (e.g. reason.startsWith("Default")), and derived state / the intel log are cached
// across language switches. So the text is translated where it is shown: te(s) looks the sentence
// up as a plain key first (DICT + DICT_ENGINE), then against the {placeholder} templates of
// DICT_ENGINE ("Heavy healing: {names}"). A `{*name}` placeholder is translated itself as well
// ("Also answers: {*reason}"); a plain `{name}` (champion / item names, numbers) is kept as is.
import { getLanguage, t } from "./i18n";
import { DICT_ENGINE } from "./i18nEngine";

interface Template {
  re: RegExp;
  names: string[];
  nested: boolean[];
  es: string;
  pt: string;
  /** Literal characters: the more literal text a template has, the more specific it is. */
  weight: number;
}

let templates: Template[] | undefined;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function compile(): Template[] {
  const out: Template[] = [];
  for (const [key, [es, pt]] of Object.entries(DICT_ENGINE)) {
    if (!/\{\*?\w+\}/.test(key)) continue;
    const names: string[] = [];
    const nested: boolean[] = [];
    let weight = 0;
    const src = key
      .split(/(\{\*?\w+\})/)
      .map((part, i) => {
        if (i % 2 === 0) {
          weight += part.length;
          return escape(part);
        }
        const deep = part[1] === "*";
        nested.push(deep);
        names.push(part.replace(/[{}*]/g, ""));
        // A plain value (a name, a number) never spans a " · " separator: "Zed completed Infinity
        // Edge · <reason>" is the separator template around two sentences, not one long item name.
        return deep ? "(.+?)" : "((?:(?! · ).)+?)";
      })
      .join("");
    out.push({ re: new RegExp(`^${src}$`, "s"), names, nested, es, pt, weight });
  }
  return out.sort((a, b) => b.weight - a.weight);
}

function translate(s: string, lang: "es" | "pt"): string {
  const exact = t(s);
  if (exact !== s) return exact;
  templates ??= compile();
  for (const tp of templates) {
    const m = tp.re.exec(s);
    if (!m) continue;
    const vals: Record<string, string> = {};
    tp.names.forEach((n, i) => {
      vals[n] = tp.nested[i] ? translate(m[i + 1]!, lang) : m[i + 1]!;
    });
    return (lang === "es" ? tp.es : tp.pt).replace(/\{\*?(\w+)\}/g, (x, n: string) => vals[n] ?? x);
  }
  return s;
}

const cache = new Map<string, string>();

/** An English sentence built by the engine, in the UI language (unchanged when there's no entry). */
export function te(s: string): string;
export function te(s: string | undefined): string | undefined;
export function te(s: string | undefined): string | undefined {
  const lang = getLanguage();
  if (!s || lang === "en") return s;
  const key = `${lang}\u0000${s}`;
  let out = cache.get(key);
  if (out === undefined) {
    out = translate(s, lang);
    if (cache.size > 5000) cache.clear();
    cache.set(key, out);
  }
  return out;
}
