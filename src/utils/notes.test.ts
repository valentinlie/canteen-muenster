import { parseNotes } from "./notes";

describe("parseNotes", () => {
  it("turns OpenMensa notes into tags and allergens", () => {
    expect(
      parseNotes([
        "mit Geflügel",
        "",
        "AWE) enthält Weizen*",
        "AU) enthält Milch",
        "CO2: 450 g",
        "vegetarisch", // tags come out in canonical order, not input order
        "AU) enthält Milch", // duplicates collapse
      ]),
    ).toEqual({
      tags: ["vegetarisch", "geflügel"],
      allergens: ["Weizen", "Milch"],
      additives: [],
    });
  });

  it("reads FIEGE additives without mistaking them for diet notes", () => {
    // "mit Rind" as an additive line must not produce a beef tag.
    expect(parseNotes(["Zusatzstoff: mit Rind*", "enthält Sellerie"])).toEqual({
      tags: [],
      allergens: ["Sellerie"],
      additives: ["mit Rind"],
    });
  });

  it("only tags fish from explicit wording", () => {
    expect(parseNotes(["enthält Fisch"]).tags).toEqual([]);
    expect(parseNotes(["mit Fisch"]).tags).toEqual(["fisch"]);
  });
});
