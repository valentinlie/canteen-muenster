import {
  LECTURE_PERIODS,
  MUENSTER_CANTEENS,
  isSemesterBreak,
  servingInfoForDate,
} from "./canteens";

const byName = (shortName: string) =>
  MUENSTER_CANTEENS.find((c) => c.shortName === shortName)!;

describe("isSemesterBreak", () => {
  it("is false inside a lecture period, inclusive of both ends", () => {
    expect(isSemesterBreak("2026-04-13")).toBe(false);
    expect(isSemesterBreak("2026-07-24")).toBe(false);
  });

  it("is true between lecture periods", () => {
    expect(isSemesterBreak("2026-08-15")).toBe(true);
  });

  it("assumes lecture time past the data horizon", () => {
    expect(isSemesterBreak("2099-08-15")).toBe(false);
  });
});

describe("servingInfoForDate", () => {
  it("uses the break schedule during the semester break", () => {
    // 2026-08-17 is a Monday in the break.
    expect(servingInfoForDate(byName("Am Ring"), "2026-08-17")).toEqual({
      window: { days: [1, 2, 3, 4, 5], start: "11:30", end: "14:00" },
      isBreak: true,
    });
  });

  it("reports no service when a canteen closes for the break", () => {
    expect(servingInfoForDate(byName("Kath. Hochschule"), "2026-08-17")).toEqual(
      { window: null, isBreak: true },
    );
  });

  it("picks the window for the weekday", () => {
    // 2026-12-04 is a Friday in the winter semester.
    expect(
      servingInfoForDate(byName("Kath. Hochschule"), "2026-12-04")?.window?.end,
    ).toBe("13:45");
  });

  it("has no service on weekends", () => {
    expect(servingInfoForDate(byName("Aasee"), "2026-12-05")?.window).toBeNull();
  });

  it("never marks a non-semester canteen as on break", () => {
    expect(servingInfoForDate(byName("FIEGE"), "2026-08-17")?.isBreak).toBe(false);
  });
});

it("keeps lecture periods sorted (the horizon is the last entry)", () => {
  const starts = LECTURE_PERIODS.map((p) => p.start);
  expect(starts).toEqual([...starts].sort());
});
