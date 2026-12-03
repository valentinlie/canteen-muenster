/**
 * Turns a meal's free-form `notes` array into structured, display-ready
 * information: a set of diet/ingredient tags (shown as icons), a list of
 * allergens and a list of additives. Empty and noisy notes (CO₂/water figures)
 * are dropped.
 *
 * The tag keywords below are exactly the ones that occur in the OpenMensa data
 * for Münster, e.g.: "vegan", "vegetarisch", "mit Geflügel", "mit Rind",
 * "mit Schwein", "mit Fisch". FIEGE publishes no diet information, so its
 * meals simply produce no tags — we don't guess them from dish names.
 */

export type FoodTag =
  | "vegan"
  | "vegetarisch"
  | "geflügel"
  | "rind"
  | "schwein"
  | "fisch";

export interface ParsedNotes {
  /** Ordered tags (diet first, then meat/fish) rendered as icon badges. */
  tags: FoodTag[];
  /** Human-readable allergen names, e.g. ["Weizen", "Milch", "Senf"]. */
  allergens: string[];
  /** Declared additives, e.g. ["mit Farbstoff", "mit Phosphat"]. */
  additives: string[];
}

/** Substrings that flag each tag. Order here defines display order. */
const TAG_KEYWORDS: { tag: FoodTag; keywords: string[] }[] = [
  { tag: "vegan", keywords: ["vegan"] },
  { tag: "vegetarisch", keywords: ["vegetarisch", "vegetarian"] },
  { tag: "geflügel", keywords: ["geflügel", "hähnchen", "huhn", "pute", "ente"] },
  { tag: "rind", keywords: ["rind"] },
  { tag: "schwein", keywords: ["schwein"] },
  { tag: "fisch", keywords: ["mit fisch", "fischfilet", "seelachs", "lachs"] },
];

/** "AWE) enthält Weizen*" → "Weizen" */
const ALLERGEN_RE = /enth(?:ä|ae)lt\s+(.+?)\*?$/i;

/**
 * "Zusatzstoff: mit Farbstoff" → "mit Farbstoff".
 *
 * The explicit prefix is set by `@/services/fiege`; matching on the bare "mit …"
 * wording would swallow OpenMensa's diet notes ("mit Rind", "mit Fisch").
 */
const ADDITIVE_RE = /^Zusatzstoff:\s*(.+?)\*?$/i;

export function parseNotes(notes: string[]): ParsedNotes {
  const found = new Set<FoodTag>();
  const allergens: string[] = [];
  const additives: string[] = [];

  for (const raw of notes) {
    const note = raw.trim();
    if (!note) continue; // drop empty notes

    const additiveMatch = note.match(ADDITIVE_RE);
    if (additiveMatch) {
      const name = additiveMatch[1].trim();
      if (name && !additives.includes(name)) additives.push(name);
      // An additive line carries no diet or allergen information.
      continue;
    }

    const lower = note.toLowerCase();

    for (const { tag, keywords } of TAG_KEYWORDS) {
      if (keywords.some((kw) => lower.includes(kw))) found.add(tag);
    }

    const allergenMatch = note.match(ALLERGEN_RE);
    if (allergenMatch) {
      const name = allergenMatch[1].trim().replace(/\*$/, "");
      if (name && !allergens.includes(name)) allergens.push(name);
    }
    // Everything else (CO₂/water figures, additive codes) is ignored.
  }

  // Emit tags in the canonical order defined by TAG_KEYWORDS.
  const tags = TAG_KEYWORDS.map((t) => t.tag).filter((t) => found.has(t));

  return { tags, allergens, additives };
}
