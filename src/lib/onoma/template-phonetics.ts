// Dedicated Linguistic Profiles for Fantasy Species, Organizations, and Noble Conventions

import { pairs } from "./compact-tables";
import type { LinguisticProfile } from "./types";

const PROFILES: Record<string, Pick<LinguisticProfile, "name" | "description" | "rules">> = {
  // Fantasy species
  "species:elf": {
    name: "Elven (Sindarin / Eldarin)",
    description:
      "Flowing Tolkien-inspired phonology with dental fricatives (dh, th) and voiceless liquids (lh, rh)",
    rules: pairs(`
      dh>ð, th>θ, ch>x, lh>ɬ, rh>r\u0325, ph>f, ë>ɛ, y>y, oe>ɔɪ, ae>aɪ, ui>uɪ, au>aʊ, c>k, g>ɡ,
      r>r
    `),
  },
  "species:dwarf": {
    name: "Dwarven (Khuzdul / Nordic)",
    description: "Deep guttural consonants (kh, gh), glottalized stops, and resonant back vowels",
    rules: pairs("kh>x, gh>ɣ, th>tʰ, ph>pʰ, sh>ʃ, zz>tsː, z>z, u>ʊ, oo>uː, r>r, k>k, g>ɡ"),
  },
  "species:orc": {
    name: "Orcish (Black Speech / Harsh)",
    description: "Guttural velars, voiced sibilant clusters, and heavy consonant friction",
    rules: pairs("gh>ɣ, zg>zɡ, ur>ʊr, sh>ʃ, th>θ, kh>x, k>kʼ, g>ɡ, u>u, a>ɑ, o>ɔ"),
  },
  "species:goblin": {
    name: "Goblin (Troglodyte / Click Plosive)",
    description: "Sharp affricates, high vowel fronting, and click-like terminal stops",
    rules: pairs("x>ks, q>q, zz>ts, ik>ɪk, ak>æk, sh>ʃ, ch>tʃ, c>k, z>z"),
  },
  "species:dragon": {
    name: "Draconic (Ancient Wyrm)",
    description: "Prolonged sibilants, low vowel resonance, and aspirated velars",
    rules: pairs("ss>sː, zz>zː, th>θ, ch>x, yr>yːr, aa>ɑː, uu>uː, sh>ʃ, r>r"),
  },
  "species:faery": {
    name: "Faery / Sylvan",
    description: "Breathy voiced liquids, palatal glides, and open diphthongs",
    rules: pairs("ll>ɬ, ae>aɪ, oe>ɔɪ, th>θ, sh>ʃ, w>w, y>i, i>iː"),
  },
  "species:demon": {
    name: "Demon / Infernal",
    description: "Harsh uvular fricatives, elongated back vowels, and sharp sibilants",
    rules: pairs("x>χ, th>θ, ph>f, sh>ʃ, aa>aː, oo>uː, z>z, r>ʁ"),
  },
  "species:angel": {
    name: "Angel / Celestial",
    description: "Resonant sonorant onsets, high open vowels, and soft labiodentals",
    rules: pairs("el>ɛl, il>ɪl, ph>f, th>θ, ae>eɪ, ia>i.ɑ, iel>i.ɛl"),
  },
  // Organizations, taverns and civic templates
  "organization:tavern": {
    name: "Tavern & Inn Phrasing",
    description: "Traditional Anglo-Saxon compound phrasing and natural rhythmic stress",
    rules: pairs("the>ðə, and>ænd, sh>ʃ, ch>tʃ, th>θ, ph>f, oo>uː, ee>iː, ea>iː, ow>aʊ"),
  },
  "organization:mystic-order": {
    name: "Mystic Order & Brotherhood",
    description: "Hieratic Latinate ceremonial phrasing with formal vowel weights",
    rules: pairs(`
      order of>ˈɔː.də əv, brotherhood of>ˈbrʌ.ðə.hʊd əv, ph>f, th>θ, ch>k, ae>aɪ, oe>ɔɪ
    `),
  },
  "organization:military-unit": {
    name: "Military Regiments & Legions",
    description: "Crisp militaristic cadence with assertive plosives and ordinal phrasing",
    rules: pairs(`
      regiment>ˈrɛ.dʒɪ.mənt, legion>ˈliː.dʒən, corps>kɔːr, battalion>bəˈtæl.jən, guard>ɡɑːd, th>θ,
      sh>ʃ
    `),
  },
  // Noble dynastic and lineage conventions
  "noble:norman": {
    name: "Noble Norman / Anglo-French",
    description: "Anglo-Norman aristocratic prefixes (Fitz-, de la, le, d')",
    rules: pairs(`
      fitz>fɪts, de la>də lɑ, de>də, du>dy, le>lə, d'>d, ch>ʃ, eau>oʊ, ou>uː, gn>ɲ
    `),
  },
  "noble:norse": {
    name: "Noble Norse / Scandinavian",
    description: "Patronymic and matronymic suffixes (-son, -dottir, af)",
    rules: pairs(`
      dottir>dɔh.tɪr, dóttir>dɔh.tɪr, son>sɔn, sen>sən, af>aːv, th>θ, dh>ð, ö>ø, æ>aɪ, aa>ɔː, j>j
    `),
  },
  "noble:celtic": {
    name: "Noble Celtic (Gaelic / Welsh)",
    description: "Clannic lineage markers (Mac, Mc, O', ap, ab, Nic)",
    rules: pairs(`
      mac>mək, mc>mək, o'>oː, ap>ap, ab>ab, nic>nʲɪk, ll>ɬ, dd>ð, bh>v, mh>v, ch>x
    `),
  },
  "noble:germanic": {
    name: "Noble Germanic (Adel)",
    description: "High German nobility titles and territorial locatives (von, zu, auf, vom)",
    rules: pairs(`
      von>fɔn, zu>tsuː, auf>aʊf, vom>fɔm, und>ʊnt, sch>ʃ, ch>x, ei>aɪ, ie>iː, v>f, w>v, z>ts
    `),
  },
  "noble:arabic": {
    name: "Noble Arabic (Nasab)",
    description: "Genealogical lineage particles (ibn, bin, bint, al-)",
    rules: pairs(`
      ibn>ʔɪbn, bin>bɪn, bint>bɪnt, al>æl., abu>ʔa.buː, kh>x, gh>ɣ, dh>ð, th>θ, sh>ʃ, q>q
    `),
  },
  "noble:slavic": {
    name: "Noble Slavic (Boyar / Szlachta)",
    description: "Patronymic and aristocratic toponymic suffixes (-ski, -cki, -ov, -ev)",
    rules: pairs(`
      ski>ski, cki>tski, sky>skɪ, ov>ɔf, ev>ɛf, ova>ɔ.va, cz>tʃ, sz>ʃ, rz>ʐ, ch>x, kh>x, v>v, w>v
    `),
  },
  "noble:iberian": {
    name: "Noble Iberian (Hidalgo)",
    description: "Spanish and Portuguese patronymics and heraldic conjunctions (de, del, da, y)",
    rules: pairs(`
      de la>de lɑ, del>del, de>de, da>dɐ, dos>duʃ, y>i, ll>ʎ, ñ>ɲ, nh>ɲ, lh>ʎ, qu>k, gu>ɡ, rr>r
    `),
  },
};

export const TEMPLATE_PHONETIC_PROFILES: Record<string, LinguisticProfile> = Object.fromEntries(
  Object.entries(PROFILES).map(([id, { name, description, rules }]) => [
    id,
    { id, name, category: "template", description, rules },
  ])
);

/**
 * Returns all registered template linguistic profiles.
 */
export function getAllTemplateLinguisticProfiles(): LinguisticProfile[] {
  return Object.values(TEMPLATE_PHONETIC_PROFILES);
}
