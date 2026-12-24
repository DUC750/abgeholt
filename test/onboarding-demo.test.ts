/** Die Demo nimmt den angebotenen täglichen Abruf an (#204), sonst endete das Angebot dort mit einem Fehler. */
import { describe, expect, it } from "vitest";
import { demoResponse, resetDemo } from "../src/ui/demo/api.ts";

describe("Demo: täglicher Abruf", () => {
  it("merkt sich die Einstellung bis zum Zurücksetzen", async () => {
    await demoResponse("PUT", "/settings/schedule", { enabled: true, time: "07:00" });
    expect(await demoResponse("GET", "/settings/schedule")).toMatchObject({ enabled: true });
    resetDemo();
    expect(await demoResponse("GET", "/settings/schedule")).toMatchObject({ enabled: false });
  });
});
