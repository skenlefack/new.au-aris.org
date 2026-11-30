import { normalize } from './text';

/* ── Master Data linking: diseases and species named in a signal, as animal_health ref codes ── */

/** One referential row: its code and its names per language (en, fr, pt, es…). */
export interface RefEntry {
  code: string;
  names: Record<string, string | null | undefined>;
}

/** Normalised phrase → code, per language; '*' holds aliases valid in every language. */
export interface Lexicon {
  phrases: Map<string, Map<string, string>>;
  maxWords: number;
}

/** Common names, abbreviations and plurals the referential does not carry. Only applied when the code exists. */
export const DISEASE_ALIASES: Record<string, string[]> = {
  HPAI: ['bird flu', 'avian flu', 'avian influenza', 'grippe aviaire', 'influenza aviaire', 'gripe aviar', 'gripe das aves', 'h5n1', 'h5n8', 'h5n6', 'h7n9', 'hpai'],
  FMD: ['fmd', 'foot and mouth', 'fievre aphteuse', 'febre aftosa', 'fiebre aftosa'],
  ASF: ['asf', 'peste porcine africaine', 'peste suina africana', 'peste porcina africana'],
  PPR: ['ppr', 'goat plague', 'peste des petits ruminants'],
  RVF: ['rvf', 'rift valley fever', 'fievre de la vallee du rift', 'febre do vale do rift', 'fiebre del valle del rift'],
  CBPP: ['cbpp', 'ppcb', 'contagious bovine pleuropneumonia'],
  LSD: ['lumpy skin', 'dermatose nodulaire contagieuse', 'dermatose nodular contagiosa'],
  ANTHRAX: ['anthrax', 'carbunculo', 'antraz'],
  BRUCELLA: ['brucellosis', 'brucellose', 'brucelose', 'brucelosis'],
  ND: ['newcastle'],
  TB: ['bovine tb', 'bovine tuberculosis', 'tuberculose bovine'],
  TRYP: ['trypanosomiasis', 'trypanosomiase', 'nagana'],
  RABIES: ['rabies'],
};

export const SPECIES_ALIASES: Record<string, string[]> = {
  CATTLE: ['cow', 'cows', 'bovine', 'bovines', 'bovins', 'vache', 'vaches', 'boeuf', 'boeufs', 'gado', 'bovinos', 'ganado'],
  GOAT: ['goats', 'chevre', 'chevres', 'caprins', 'cabra', 'cabras', 'caprinos'],
  SHEEP: ['mouton', 'moutons', 'brebis', 'ovins', 'ovelha', 'ovelhas', 'ovinos', 'oveja', 'ovejas'],
  PIG: ['pigs', 'swine', 'hog', 'hogs', 'porcs', 'cochon', 'cochons', 'porcins', 'suinos', 'porcos', 'cerdo', 'cerdos'],
  // the continental referential has no generic poultry or camel code: CHICKEN and DROMEDARY stand for them
  CHICKEN: ['chickens', 'hens', 'poulets', 'poules', 'galinhas', 'pollos', 'gallinas', 'poultry', 'volaille', 'volailles', 'aves de capoeira', 'aves de corral'],
  DROMEDARY: ['dromedaries', 'dromadaires', 'camel', 'camels', 'chameau', 'chameaux', 'camelo', 'camelos', 'camello', 'camellos'],
  HORSE: ['horses', 'chevaux', 'cavalos', 'caballos'],
  DONKEY: ['donkeys', 'anes', 'burros'],
  DOG: ['dogs', 'chiens', 'caes', 'perros'],
  HONEYBEE: ['bee', 'bees', 'honey bee', 'honey bees', 'abeilles', 'abelhas', 'abejas'],
  ELEPHANT: ['elephants', 'elefantes'],
  LION: ['lions'],
  ANTELOPE: ['antelopes', 'antilopes'],
};

const WORD_LANGS = new Set(['en', 'fr', 'pt', 'es']);
const MIN_PHRASE_LENGTH = 3;

function addPhrase(lex: Lexicon, lang: string, phrase: string | null | undefined, code: string): void {
  const p = normalize(phrase ?? '').trim();
  if (p.length < MIN_PHRASE_LENGTH) return;
  let m = lex.phrases.get(lang);
  if (!m) lex.phrases.set(lang, (m = new Map()));
  if (!m.has(p)) m.set(p, code);
  lex.maxWords = Math.max(lex.maxWords, p.split(' ').length);
}

/**
 * Build a lexicon from referential rows. Names are kept per language, so a French name that is
 * also an English word ("rage") only matches French articles; aliases match in every language.
 * Single-word names also get their plural (bovin → bovins).
 */
export function buildLexicon(entries: RefEntry[], aliases: Record<string, string[]> = {}): Lexicon {
  const lex: Lexicon = { phrases: new Map(), maxWords: 1 };
  const codes = new Set<string>();
  for (const e of entries) {
    codes.add(e.code);
    for (const [lang, name] of Object.entries(e.names)) {
      if (!WORD_LANGS.has(lang) || !name) continue;
      addPhrase(lex, lang, name, e.code);
      const n = normalize(name).trim();
      if (n && !n.includes(' ') && !n.endsWith('s') && !n.endsWith('x')) addPhrase(lex, lang, `${n}s`, e.code);
    }
  }
  for (const [code, list] of Object.entries(aliases)) {
    if (!codes.has(code)) continue;
    for (const a of list) addPhrase(lex, '*', a, code);
  }
  return lex;
}

/**
 * Codes named in a normalised text, in order of first mention. Longest phrase wins at each
 * position ("african buffalo" before "buffalo"). Language null = every language's names.
 */
export function matchLexicon(lex: Lexicon, normText: string, language: string | null = null): string[] {
  const lang = language ? language.slice(0, 2).toLowerCase() : null;
  const maps = [...lex.phrases.entries()].filter(([l]) => l === '*' || !lang || l === lang || !WORD_LANGS.has(lang)).map(([, m]) => m);
  if (maps.length === 0) return [];
  const words = normText.trim().split(' ').filter(Boolean);
  const found: string[] = [];
  for (let i = 0; i < words.length; ) {
    let hit: string | undefined;
    let len = 0;
    for (let n = Math.min(lex.maxWords, words.length - i); n >= 1 && !hit; n--) {
      const phrase = words.slice(i, i + n).join(' ');
      for (const m of maps) {
        hit = m.get(phrase);
        if (hit) { len = n; break; }
      }
    }
    if (hit) {
      if (!found.includes(hit)) found.push(hit);
      i += len;
    } else {
      i++;
    }
  }
  return found;
}

/** Normalise a manual code list (review form): upper case, known codes only, no duplicates. */
export function codeList(v: unknown, known: Set<string>): string[] {
  return Array.isArray(v) ? [...new Set(v.map((c) => String(c).trim().toUpperCase()).filter((c) => known.has(c)))].slice(0, 20) : [];
}
