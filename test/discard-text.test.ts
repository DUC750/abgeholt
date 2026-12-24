/** Text der Rückfrage vor dem Verwerfen (#64, src/ui/discard-text.ts): Rechnungen ohne Konto mit eindeutigem Bezug */
import { describe, expect, it } from "vitest";
import { discardText } from "../src/ui/discard-text.ts";

describe("Rückfrage vor dem Verwerfen", () => {
  it("ohne Rechnungen ohne Konto nur die Frage, damit kein leerer Zusatz erscheint", () => {
    expect(discardText({ count: 2, withoutAccount: 0 }, "Ziel", "de")).toBe(
      "2 Zustellungen an „Ziel“ warten noch oder sind gescheitert. Sie werden verworfen, die Dokumente gehen nicht mehr an dieses Ziel; Zugestelltes bleibt.",
    );
  });

  it("gehören alle zu Rechnungen ohne Konto, spricht der Satz nicht von einer Menge, damit er bei einer Zustellung stimmt", () => {
    expect(discardText({ count: 1, withoutAccount: 1 }, "Ziel", "de")).toContain(
      "Zugestelltes bleibt. Es gehört zu einem Dokument ohne Konto (sein Konto wurde gelöscht).",
    );
    expect(discardText({ count: 3, withoutAccount: 3 }, "Ziel", "de")).toContain(
      "Alle gehören zu Dokumenten ohne Konto",
    );
    expect(discardText({ count: 1, withoutAccount: 1 }, "Ziel", "en")).toContain(
      "It belongs to a document without an account",
    );
  });

  it("gehören nur einige dazu, nennt er sie als Teil der Zustellungen, die verworfen würden, damit nichts nach schon Erledigtem klingt", () => {
    expect(discardText({ count: 3, withoutAccount: 1 }, "Ziel", "de")).toContain(
      "Eine der Zustellungen, die verworfen würden, gehört zu einem Dokument ohne Konto",
    );
    expect(discardText({ count: 3, withoutAccount: 2 }, "Ziel", "en")).toContain(
      "2 of the deliveries to be discarded belong to documents without an account",
    );
  });
});
