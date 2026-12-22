/**
 * template-registry.ts — WikiOS Template Registry: the TemplateData types and the pure helpers that sort
 * templates (noise filter, domain tier).
 *
 * Nothing here talks to MediaWiki or the database, so client code may import it. The calls that do live
 * in `template-engine.server.ts` (the render engine and the admin refresh) and `template-data-reader.ts`
 * (Postgres); neither can reach a browser bundle.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TemplateParam {
  name?: string; // palette presets use this; registry lookups key by map key
  label?: string;
  description?: string;
  type?: string; // string, number, boolean, date, wiki-page-name, etc.
  default?: string;
  required?: boolean;
  suggested?: boolean;
  example?: string;
  autovalue?: string;
  aliases?: string[];
  variantOnly?: string[]; // palette presets filter by variant
}

export interface TemplateDataInfo {
  title: string;
  description?: string;
  params: Record<string, TemplateParam>;
  paramOrder?: string[];
  format?: string; // inline, block
  sets?: Array<{ label: string; params: string[] }>;
}

// ---------------------------------------------------------------------------
// TemplateData text
// ---------------------------------------------------------------------------

/** A TemplateData text that is a string or an object of strings by language: the English one, else the first. */
export function normalizeString(val: unknown): string | undefined {
  if (!val) return undefined;
  if (typeof val === "string") return val;
  if (typeof val === "object") {
    const obj = val as Record<string, string>;
    return obj.en || Object.values(obj)[0] || undefined;
  }
  return undefined;
}

/**
 * Noise filter predicate to exclude internal MediaWiki macros, doc subpages, and stubs.
 */
export function isNoiseTemplate(name: string): boolean {
  const clean = name.replace(/^Template:/i, "").trim();
  // Exclude subpages (/doc, /sandbox, /testcases, /styles.css, etc.)
  if (clean.includes("/")) return true;
  // Exclude punctuation, symbols, and single-character macros
  if (/^[^a-zA-Z0-9]+$/.test(clean) || /^[0-9]+[a-z]?$/i.test(clean)) return true;
  // Exclude internal string/parser function macros
  if (
    /^(str|trim|pad|void|null|nowrap|nobr|clear|bullet|hash|anchor|nbsp|sp|break|line|br|space|mdash|ndash|bull|middot|dot|para|section|tag|tl|tlx|mxt|xt|mono|code|samp|kbd|var|syntaxhighlight)/i.test(
      clean
    )
  ) {
    return true;
  }
  // Exclude maintenance, stub, and dispute templates
  if (
    /^(stub|expand|cleanup|merge|delete|disambig|refimprove|citation needed|dead link|unref|wip|under construction|orphan|neutrality|dispute|coi|hoax|copy edit|advert|notability|prose|update|expert|verify|original research|tone|lead|sources|blp|wikify|talk|userbox|tracking|notice)/i.test(
      clean
    )
  ) {
    return true;
  }
  // Exclude internal backend Lua/style wrappers
  if (/^(ambox|citation|navbox|infobox)\/(core|doc|sandbox)/i.test(clean)) {
    return true;
  }
  return false;
}

/** The category of a template whose name or description contains one of the words; the first match wins. */
const CATEGORY_WORDS: ReadonlyArray<readonly [category: string, words: readonly string[]]> = [
  ["engine", ["countrydata", "businessdata", "defensedata", "vitalitydata", "stabilitydata"]],
  [
    "sovereign",
    [
      "country",
      "settlement",
      "city",
      "subdivision",
      "province",
      "state",
      "territory",
      "caphirian province",
      "kirstate",
      "cartadania",
      "former country",
    ],
  ],
  [
    "biography",
    [
      "person",
      "monarch",
      "imperator",
      "officeholder",
      "noble",
      "royalty",
      "scientist",
      "academic",
      "philosopher",
      "saint",
      "religious biography",
      "bishop",
      "military person",
      "military personnel",
      "biography",
    ],
  ],
  [
    "defense",
    [
      "conflict",
      "war",
      "battle",
      "military unit",
      "national military",
      "ship",
      "naval",
      "vessel",
      "submarine",
      "aircraft",
      "weapon",
      "missile",
      "military installation",
      "fort",
      "defense",
    ],
  ],
  [
    "economy",
    [
      "company",
      "enterprise",
      "corporation",
      "central bank",
      "currency",
      "bank",
      "airport",
      "port",
      "rail",
      "power station",
      "mine",
      "pipeline",
      "bridge",
      "road",
      "infrastructure",
    ],
  ],
  [
    "lore",
    [
      "spacecraft",
      "rocket",
      "invention",
      "software",
      "language",
      "conlang",
      "religion",
      "church",
      "heritage",
      "historical era",
      "historical event",
      "bilateral relations",
      "book",
      "film",
      "sports team",
    ],
  ],
  ["citation", ["citation", "cite", "ref"]],
  ["navigation", ["navbox", "navigation", "sidebar"]],
  ["formatting", ["quote", "hatnote", "timeline", "gallery"]],
  ["geographic", ["map", "coord", "location", "weather", "climate"]],
  ["icon", ["flag", "coat of arms", "icon", "heraldry"]],
  ["sovereign", ["infobox"]],
];

/**
 * Categorize a template into a canonical domain tier based on its name/description.
 */
export function categorizeTemplate(name: string, description?: string): string {
  const lower = (name + " " + (description ?? "")).toLowerCase();
  const match = CATEGORY_WORDS.find(([, words]) => words.some((word) => lower.includes(word)));
  return match?.[0] ?? "general";
}
