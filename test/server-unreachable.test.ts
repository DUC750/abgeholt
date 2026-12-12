/**
 * Server nicht erreichbar (#131): Scheitert `fetch` mit einem Netzwerkfehler, wirft api.ts einen
 * `ServerUnreachableError`, und die Oberfläche zeigt einen Satz in ihrer Sprache statt der rohen Browsermeldung
 * („Failed to fetch“, „NetworkError when attempting to fetch resource.“, „Load failed“). Alle Browser werfen dabei
 * einen `TypeError`; erkannt wird er daran, nicht am Text. Ein anderer `TypeError` (Fehler im Oberflächencode)
 * bleibt sichtbar.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/ui/api.ts";
import { errorText, ServerUnreachableError } from "../src/ui/errors.ts";

afterEach(() => vi.unstubAllGlobals());

const failWith = (error: unknown) => vi.stubGlobal("fetch", () => Promise.reject(error));

describe("errorText bei nicht erreichbarem Server", () => {
  it("zeigt auf Deutsch den Satz", () => {
    expect(errorText(new ServerUnreachableError(new TypeError("x")), "de")).toBe(
      "Abgeholt ist nicht erreichbar. Läuft das Programm noch?",
    );
  });

  it("zeigt auf Englisch den englischen Satz", () => {
    expect(errorText(new ServerUnreachableError(new TypeError("x")), "en")).toBe(
      "Abgeholt cannot be reached. Is it still running?",
    );
  });

  it("lässt andere Fehler unverändert, auch einen TypeError aus dem Oberflächencode", () => {
    expect(errorText(new TypeError("x is not a function"), "de")).toBe("x is not a function");
    expect(errorText(new Error("Failed to fetch"), "de")).toBe("Failed to fetch");
    expect(errorText(new Error("HTTP 500"), "en")).toBe("HTTP 500");
    expect(errorText("roh", "de")).toBe("roh");
  });
});

describe("api bei Netzwerkfehler von fetch", () => {
  it.each([
    "Failed to fetch", // Chromium
    "NetworkError when attempting to fetch resource.", // Firefox
    "Load failed", // Safari
  ])("wirft ServerUnreachableError mit der Ursache, statt „%s“ durchzureichen", async (raw) => {
    const cause = new TypeError(raw);
    failWith(cause);
    const error = await api.recipes().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerUnreachableError);
    expect((error as Error).cause).toBe(cause);
    expect(errorText(error, "de")).not.toContain(raw);
  });

  it("reicht einen abgebrochenen Aufruf (AbortError) unverändert durch", async () => {
    const abort = new DOMException("The operation was aborted.", "AbortError");
    failWith(abort);
    expect(await api.recipes().catch((e: unknown) => e)).toBe(abort);
  });
});
