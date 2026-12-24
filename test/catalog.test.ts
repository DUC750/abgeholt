/** Rezept-Katalog: Suche über Name, Kennung und README; Kurzbeschreibung aus dem ersten Absatz; Name des Landes. */
import { describe, expect, it } from "vitest";
import { countryName, hue, lastChecked, matches, shortDescription } from "../src/ui/catalog.ts";

const tesla = {
  id: "tesla",
  name: "Tesla",
  readme:
    "# Tesla\n\nHolt aus dem **Tesla-Konto** die Rechnungen für Premium-Konnektivität.\n\n- **Anmelden:** im Fenster",
};

describe("passt", () => {
  it("findet über Name, Kennung und README, ohne Groß- und Kleinschreibung und Akzente", () => {
    expect(matches(tesla, "TESLA")).toBe(true);
    expect(matches(tesla, "konnektivitat")).toBe(true);
    expect(matches(tesla, "tesla premium")).toBe(true);
    expect(matches(tesla, "tesla strom")).toBe(false);
    expect(matches(tesla, "  ")).toBe(true);
  });
});

describe("kurzbeschreibung", () => {
  it("nimmt den ersten Absatz ohne Überschrift und Markdown", () => {
    expect(shortDescription(tesla.readme)).toBe(
      "Holt aus dem Tesla-Konto die Rechnungen für Premium-Konnektivität.",
    );
    expect(shortDescription("Siehe [Doku](https://example.com) und `code`")).toBe(
      "Siehe Doku und code",
    );
    expect(shortDescription(null)).toBe("");
  });

  it("nimmt nie die Zeile „Zuletzt geprüft“ als Beschreibung", () => {
    expect(shortDescription("# X\n\nZuletzt geprüft: 2026-12-01\n")).toBe("");
    expect(shortDescription("# X\n\nLast checked: 2026-12-01\n")).toBe("");
  });

  it("behält den Absatz, unter dem die Zeile ohne Leerzeile steht (eigene Rezepte)", () => {
    expect(shortDescription("# X\n\nHolt Rechnungen.\nZuletzt geprüft: 2026-12-01\n")).toBe(
      "Holt Rechnungen.",
    );
  });
});

describe("zuletzt geprüft", () => {
  it("liest das Datum aus der deutschen und der englischen Zeile der README", () => {
    expect(lastChecked("# X\n\nText\n\nZuletzt geprüft: 2026-12-19\n")).toBe("2026-12-19");
    expect(lastChecked("# X\r\n\r\nLast checked: 2026-12-01\r\n")).toBe("2026-12-01");
  });

  it("liefert ohne Zeile oder README nichts, auch nicht mitten im Satz", () => {
    expect(lastChecked("# X\n\nZuletzt geprüft wurde 2026-12-19")).toBeNull();
    expect(lastChecked("Das Feld heißt Last checked: 2026-12-19")).toBeNull();
    expect(lastChecked(null)).toBeNull();
  });
});

it("farbton bleibt je Rezept gleich und liegt im Farbkreis", () => {
  expect(hue("tesla")).toBe(hue("tesla"));
  expect(hue("tesla")).toBeGreaterThanOrEqual(0);
  expect(hue("tesla")).toBeLessThan(360);
});

describe("ländername", () => {
  it("nennt das Land in der Sprache der Oberfläche, uk als Vereinigtes Königreich", () => {
    expect(countryName("de", "de")).toBe("Deutschland");
    expect(countryName("de", "en")).toBe("Germany");
    expect(countryName("uk", "en")).toBe("United Kingdom");
    expect(countryName("uk", "de")).toBe("Vereinigtes Königreich");
    expect(countryName("at", "de")).toBe("Österreich");
  });
});
