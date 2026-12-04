import fixture from "./__fixtures__/fiege-2026-w49.json";
import {
  isoWeekOf,
  mondayOfIsoWeek,
  parseDailyView,
  parseMeals,
} from "./fiege";

const local = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

describe("isoWeekOf", () => {
  it.each([
    ["2026-12-04", 49, 2026],
    ["2026-12-31", 53, 2026], // 2026 has 53 ISO weeks
    ["2027-01-01", 53, 2026], // belongs to the previous week-year
    ["2027-01-04", 1, 2027],
    ["2024-12-30", 1, 2025], // belongs to the next week-year
    ["2021-01-03", 53, 2020], // Sunday ends the week
  ])("%s → W%i/%i", (iso, week, year) => {
    expect(isoWeekOf(local(iso))).toEqual({ week, year });
  });
});

describe("mondayOfIsoWeek", () => {
  it.each([
    [49, 2026, "2026-11-30"],
    [53, 2026, "2026-12-28"],
    [1, 2025, "2024-12-30"],
  ])("W%i/%i → %s", (week, year, iso) => {
    expect(mondayOfIsoWeek(week, year)).toEqual(local(iso));
  });
});

// Real response for week 49/2026. If FIEGE redesigns the page, refresh this
// fixture and expect these assertions to tell you what broke.
describe("FIEGE fixture", () => {
  const days = parseDailyView(fixture.data.dailyView, mondayOfIsoWeek(49, 2026));
  const weekly = parseMeals(fixture.data.weeklyView, "weekly");

  it("finds every weekday Mon–Fri", () => {
    expect([...days.keys()]).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
    ]);
  });

  it("parses a day's dishes with categories and both price tiers", () => {
    const monday = days.get("2026-11-30")!;
    expect(monday.map((m) => m.category)).toEqual([
      "Cross-Dock Lunch",
      "Salads",
      "Topping`s",
    ]);
    expect(monday[0].name).toMatch(/^gebackener Blumenkohl/);
    expect(monday[0].prices).toEqual({
      students: 5.5,
      employees: 8.25,
      pupils: null,
      others: null,
    });
  });

  it("skips the bakery price list at the end of the daily view", () => {
    expect(days.get("2026-12-04")).toHaveLength(3);
  });

  it("parses the weekly dishes, allergens and additives", () => {
    expect(weekly.map((m) => m.category)).toEqual([
      "Soulsoup",
      "One-Pott",
      "Fresh-Kick - täglich wechselnd",
      "Handmade",
      "Dessert",
      "Dessert", // the second dessert inherits the previous heading
    ]);
    expect(weekly[1].notes).toEqual([
      "enthält Sellerie",
      "enthält Glutenhaltige Getreide",
      "enthält Milcheiweiß",
      "enthält Weizen",
      "Zusatzstoff: mit Antioxidationsmittel",
    ]);
    // "k.A." means no data, not an allergen called "k.A.".
    expect(weekly[5].notes).toEqual([]);
  });

  it("gives every meal of a day a unique id", () => {
    for (const meals of days.values()) {
      const ids = [...meals, ...weekly].map((m) => m.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});
