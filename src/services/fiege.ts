/**
 * Client for the FIEGE canteen menu on my.fiege.com.
 *
 * Unlike OpenMensa this is not an API: the endpoint returns JSON that wraps two
 * fully rendered HTML documents, so everything below is scraping. The markup is
 * an unversioned Razor template, so treat this parser as brittle by design —
 * a frontend redesign at FIEGE will break it, and the failure mode is a canteen
 * that reports no meals rather than a crash.
 *
 *   GET https://my.dxp.fiege.com/canteen/de-de/menuplans/loadcanteenplanforweek
 *       ?weekNumber={ISO week}&year={ignored, but required}
 *
 * The response holds:
 *   - `dailyView`  — Mon–Fri, per day the categories "Cross-Dock Lunch",
 *                    "Salads" and "Topping`s", plus a static bakery price list
 *                    we deliberately skip (see `parseDailyView`).
 *   - `weeklyView` — the same for the whole week: "Soulsoup", "One-Pott",
 *                    "Fresh-Kick", "Handmade", "Dessert".
 *
 * No auth, no cookies, no CORS restrictions. The `de-de` culture segment is
 * load-bearing: it fixes the weekday names, the "Brennwert:" anchor and the
 * comma decimal separator this parser relies on.
 */

import {
  MenuError,
  throwIfAborted,
  type Day,
  type Meal,
  type Prices,
} from "./types";

const BASE_URL =
  // Moved here from my.fiege.com/myfiege-service-canteen, which now 307-redirects.
  "https://my.dxp.fiege.com/canteen/de-de/menuplans";

/**
 * A week's plan is ~175 KB and never changes during the day, so keep parsed
 * weeks around for a while instead of re-downloading them for every date tap.
 */
const CACHE_TTL_MS = 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// ISO week helpers
// ---------------------------------------------------------------------------

/** ISO-8601 week number and week-year of a date. */
export function isoWeekOf(date: Date): { week: number; year: number } {
  // Shift to the Thursday of the same ISO week: its calendar year is the
  // ISO week-year, which is what makes the arithmetic below year-safe.
  const thursday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  thursday.setDate(thursday.getDate() + 3 - ((thursday.getDay() + 6) % 7));
  const firstThursday = new Date(thursday.getFullYear(), 0, 4);
  firstThursday.setDate(
    firstThursday.getDate() + 3 - ((firstThursday.getDay() + 6) % 7),
  );
  const week =
    1 +
    Math.round(
      (thursday.getTime() - firstThursday.getTime()) / (7 * 86_400_000),
    );
  return { week, year: thursday.getFullYear() };
}

/** Monday of a given ISO week, at local midnight. */
export function mondayOfIsoWeek(week: number, year: number): Date {
  const jan4 = new Date(year, 0, 4);
  const monday = new Date(year, 0, 4 - ((jan4.getDay() + 6) % 7));
  monday.setDate(monday.getDate() + (week - 1) * 7);
  return monday;
}

function isoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Offset from Monday, as used by the `dayAccordions…` element IDs. */
const WEEKDAY_OFFSET: Record<string, number> = {
  Montag: 0,
  Dienstag: 1,
  Mittwoch: 2,
  Donnerstag: 3,
  Freitag: 4,
  Samstag: 5,
  Sonntag: 6,
};

// ---------------------------------------------------------------------------
// HTML helpers
// ---------------------------------------------------------------------------

/** Decode the numeric and named entities the Razor template emits. */
function decodeEntities(html: string): string {
  return html
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number(dec)),
    )
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&"); // last, so "&amp;lt;" doesn't become "<"
}

/** Strip tags, decode entities and collapse whitespace. */
function toText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** "5,50" → 5.5. Returns null for anything unparseable. */
function parseGermanPrice(value: string): number | null {
  const parsed = Number(value.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Stable numeric ID for a meal (FNV-1a over its identifying text). The source
 * has no IDs of its own — the collapse GUIDs in the markup are regenerated on
 * every request — and the UI only needs a key that is unique within a day.
 */
function mealId(...parts: string[]): number {
  let hash = 2166136261;
  const input = parts.join("|");
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/**
 * Category headings and dish names share the `font-weight-bold` class; only
 * dishes carry `canteen-font-14`. Everything between one heading and the next
 * belongs to it.
 */
const HEADING_RE =
  /<p class="font-weight-bold( canteen-font-14)?">([\s\S]*?)<\/p>/g;

/** "Fiege 5,50 € / Friends 8,25 €" — the two price tiers of a dish. */
const PRICE_RE =
  /Fiege\s*([\d.,]+)\s*€\s*\/\s*Friends\s*([\d.,]+)\s*€/;

/** The desktop tooltip holding additives and allergens. */
const TOOLTIP_RE = /<span class="form-next-tooltip[^"]*">([\s\S]*?)<\/span>/;

const ALLERGEN_LABEL_RE = /<p class="m-0">\s*Allergene\s*<\/p>/;
const GRAY_VALUE_RE = /<p class="myf-color-gray">([\s\S]*?)<\/p>/;

/** "keine Angabe" — means unknown, not "none". Either way there is nothing to show. */
const NO_DATA = "k.A.";

/** Read the first comma-separated value list out of a tooltip fragment. */
function valueList(fragment: string): string[] {
  const match = GRAY_VALUE_RE.exec(fragment);
  if (!match) return [];
  const text = toText(match[1]);
  if (!text || text === NO_DATA) return [];
  return text
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Additives and allergens for one dish. Each dish renders them twice — once in
 * a desktop tooltip, once in a mobile modal — so we read the tooltip only.
 */
function parseAdditivesAndAllergens(block: string): {
  additives: string[];
  allergens: string[];
} {
  const tooltip = TOOLTIP_RE.exec(block);
  if (!tooltip) return { additives: [], allergens: [] };

  // Inside the tooltip the two lists appear as label/value pairs in a fixed
  // order; splitting at the "Allergene" label keeps them apart without relying
  // on that order holding for the value elements too.
  const inner = tooltip[1];
  const split = inner.search(ALLERGEN_LABEL_RE);
  const additivePart = split >= 0 ? inner.slice(0, split) : inner;
  const allergenPart = split >= 0 ? inner.slice(split) : "";

  return {
    additives: valueList(additivePart),
    allergens: valueList(allergenPart),
  };
}

/**
 * Turn one dish block into a `Meal`.
 *
 * Price mapping: FIEGE sells at a staff price ("Fiege") and a visitor price
 * ("Friends"). Those map positionally onto the two tiers the UI shows — the
 * cheaper insider tier onto `students`, the guest tier onto `employees` — and
 * the canteen overrides the tier labels so the card reads "Fiege"/"Friends"
 * instead of "Studierende"/"Gäste".
 */
function toMeal(category: string, name: string, block: string, key: string): Meal {
  const priceText = toText(block);
  const priceMatch = PRICE_RE.exec(priceText);
  const prices: Prices = {
    students: priceMatch ? parseGermanPrice(priceMatch[1]) : null,
    employees: priceMatch ? parseGermanPrice(priceMatch[2]) : null,
    pupils: null,
    others: null,
  };

  const { additives, allergens } = parseAdditivesAndAllergens(block);

  return {
    id: mealId(key, category, name),
    name,
    category,
    prices,
    // Phrased so the shared notes parser (`@/utils/notes`) picks them up: it
    // reads allergens from "enthält …" and additives from the explicit prefix.
    notes: [
      ...allergens.map((allergen) => `enthält ${allergen}`),
      ...additives.map((additive) => `Zusatzstoff: ${additive}`),
    ],
  };
}

/**
 * Walk a document fragment heading by heading, emitting a meal per dish and
 * carrying the most recent category forward (in `weeklyView` the second dessert
 * has no heading of its own and inherits the previous one).
 */
export function parseMeals(fragment: string, key: string): Meal[] {
  const meals: Meal[] = [];

  // Collect headings with their offsets first: a dish's details run from its
  // own heading up to the next heading of any kind.
  const headings: { isDish: boolean; text: string; start: number; end: number }[] =
    [];
  HEADING_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HEADING_RE.exec(fragment)) !== null) {
    headings.push({
      isDish: Boolean(match[1]),
      text: toText(match[2]),
      start: match.index,
      end: HEADING_RE.lastIndex,
    });
  }

  let category = "Sonstiges";
  for (let i = 0; i < headings.length; i++) {
    const heading = headings[i];
    if (!heading.isDish) {
      if (heading.text) category = heading.text;
      continue;
    }
    if (!heading.text) continue;
    const blockEnd = headings[i + 1]?.start ?? fragment.length;
    meals.push(
      toMeal(category, heading.text, fragment.slice(heading.end, blockEnd), key),
    );
  }

  return meals;
}

/** Start of each weekday section in `dailyView` (the attribute is unquoted). */
const DAY_ANCHOR_RE = /id=dayAccordions(\w+)/g;

/**
 * Split `dailyView` into weekdays and parse each one.
 *
 * The document ends with a static "Bäckerei" price list that sits outside the
 * weekday sections. Its items are marked up as category headings rather than
 * dishes, so they never turn into meals — they only ever reach the tail of the
 * last weekday, after its dishes have been read.
 */
export function parseDailyView(html: string, monday: Date): Map<string, Meal[]> {
  const byDate = new Map<string, Meal[]>();

  const anchors: { day: string; start: number }[] = [];
  DAY_ANCHOR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DAY_ANCHOR_RE.exec(html)) !== null) {
    anchors.push({ day: match[1], start: match.index });
  }

  for (let i = 0; i < anchors.length; i++) {
    const offset = WEEKDAY_OFFSET[anchors[i].day];
    if (offset === undefined) continue;

    const date = new Date(monday);
    date.setDate(date.getDate() + offset);
    const iso = isoDate(date);

    const section = html.slice(
      anchors[i].start,
      anchors[i + 1]?.start ?? html.length,
    );
    const meals = parseMeals(section, iso);
    if (meals.length > 0) byDate.set(iso, meals);
  }

  return byDate;
}

interface WeekPlan {
  /** ISO date → meals served only on that day. */
  byDate: Map<string, Meal[]>;
  /** Dishes offered all week; appended to every day's list. */
  weekly: Meal[];
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

interface CacheEntry {
  plan: Promise<WeekPlan>;
  fetchedAt: number;
}

const cache = new Map<string, CacheEntry>();

interface MenuPlanResponse {
  data?: { dailyView?: string; weeklyView?: string };
}

async function requestWeek(week: number, year: number): Promise<WeekPlan> {
  const monday = mondayOfIsoWeek(week, year);

  let response: Response;
  try {
    // Deliberately no AbortSignal: the download populates the cache for every
    // later caller, so letting an abandoned request finish is cheaper than
    // cancelling it. Callers drop the result via `throwIfAborted`.
    response = await fetch(
      `${BASE_URL}/loadcanteenplanforweek?weekNumber=${week}&year=${year}`,
      { headers: { Accept: "application/json" } },
    );
  } catch {
    throw new MenuError(
      "Keine Verbindung zur FIEGE Kantine. Bitte Internetverbindung prüfen.",
    );
  }

  // 400 is what the upstream apetito call returns for a week outside the
  // rolling ±12-week window. We only ever ask for nearby weeks, so treat it as
  // "no plan published" rather than an error.
  if (response.status === 400) return { byDate: new Map(), weekly: [] };

  if (!response.ok) {
    throw new MenuError(
      `Die FIEGE Kantine antwortete mit Status ${response.status}.`,
      response.status,
    );
  }

  let payload: MenuPlanResponse;
  try {
    payload = (await response.json()) as MenuPlanResponse;
  } catch {
    throw new MenuError("Der Speiseplan der FIEGE Kantine ist unlesbar.");
  }

  const daily = payload.data?.dailyView ?? "";
  const weekly = payload.data?.weeklyView ?? "";

  return {
    byDate: parseDailyView(daily, monday),
    weekly: parseMeals(weekly, `weekly-${year}-${week}`),
  };
}

function fetchWeek(week: number, year: number): Promise<WeekPlan> {
  const key = `${year}-${week}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached.plan;

  const plan = requestWeek(week, year);
  cache.set(key, { plan, fetchedAt: Date.now() });
  // Don't cache failures — the retry button must be able to try again.
  plan.catch(() => cache.delete(key));
  return plan;
}

/** All dates a plan covers, in order, oldest first. */
function datesOf(plan: WeekPlan): string[] {
  return [...plan.byDate.keys()].sort();
}

/**
 * The days the FIEGE canteen currently serves.
 *
 * The source is organised by week, not by day, so this fetches one week: the
 * current one, or — from Saturday on, when it is over — the next. If that week
 * has no plan yet, it looks one week ahead once.
 */
export async function fetchFiegeDays(signal?: AbortSignal): Promise<Day[]> {
  const now = new Date();
  const weekday = now.getDay(); // 0 = Sunday, 6 = Saturday
  if (weekday === 0 || weekday === 6) {
    now.setDate(now.getDate() + (weekday === 6 ? 2 : 1));
  }

  let { week, year } = isoWeekOf(now);
  let dates = datesOf(await fetchWeek(week, year));

  if (dates.length === 0) {
    const next = isoWeekOf(
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7),
    );
    week = next.week;
    year = next.year;
    dates = datesOf(await fetchWeek(week, year));
  }

  throwIfAborted(signal);
  return dates.map((date) => ({ date, closed: false }));
}

/**
 * The meals served on one date: that day's dishes followed by the week-long
 * ones, which is the order the portal itself uses.
 */
export async function fetchFiegeMeals(
  date: string,
  signal?: AbortSignal,
): Promise<Meal[]> {
  const { week, year } = isoWeekOf(parseIsoDate(date));
  const plan = await fetchWeek(week, year);
  throwIfAborted(signal);

  const daily = plan.byDate.get(date);
  if (!daily) return [];
  return [...daily, ...plan.weekly];
}
