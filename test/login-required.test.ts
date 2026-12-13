/**
 * „Anmeldung nötig“ mitten im Abruf (#133): Ein Browser-Rezept wirft LoginRequiredError nach der Anmelde-Prüfung,
 * etwa weil die Sitzung beim Portal abgelaufen ist. Mit echtem Chromium, ohne Portal; die Rechnungen kommen aus dem
 * Speicher.
 */
import { describe, expect, it } from "vitest";
import {
  defineApiRecipe,
  defineBrowserRecipe,
  type InvoiceFile,
  LoginRequiredError,
} from "../src/recipe/contract.ts";
import { executeRecipe } from "../src/recipe/execute.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** R-0 ist schon abgeholt; geladen werden R-1, R-2 und R-3 */
const portal = [
  { id: "R-0", date: "2026-08-02" },
  { id: "R-1", date: "2026-09-02" },
  { id: "R-2", date: "2026-10-02" },
  { id: "R-3", date: "2026-11-02" },
];

function browserRecipe(options: {
  list?: () => never;
  /** Was der Download von R-2 wirft */
  failOn2?: () => never;
}) {
  const requested: string[] = [];
  const recipe = defineBrowserRecipe({
    id: "sitzung-de",
    name: "Sitzung",
    version: "1.0.0",
    loginUrl: "https://abgeholt.invalid/login",
    async isLoggedIn() {
      return true;
    },
    async listInvoices({ step }) {
      return step("Rechnungen lesen", () => {
        options.list?.();
        return portal;
      });
    },
    async download({ step }, invoice) {
      return step("PDF herunterladen", (): InvoiceFile => {
        requested.push(invoice.id);
        if (invoice.id === "R-2") options.failOn2?.();
        return { bytes: pdf(invoice.id) };
      });
    },
  });
  return { recipe, requested };
}

async function execute(recipe: Parameters<typeof executeRecipe>[0]["recipe"]) {
  const stored: string[] = [];
  let sessionsSaved = 0;
  const result = await executeRecipe({
    recipe,
    secrets: {},
    since: "2026-01-01",
    isKnown: (id) => id === "R-0",
    onInvoice: async (invoice) => {
      stored.push(invoice.id);
    },
    onSession: () => {
      sessionsSaved++;
    },
  });
  return { result, stored, sessionsSaved };
}

const expired = () => {
  throw new LoginRequiredError("Sitzung abgelaufen");
};

describe("Anmeldung nötig mitten im Abruf", () => {
  it("in listInvoices: Anmeldung nötig mit Schritt und Meldung, sonst steht ein abgelaufenes Konto auf fehlgeschlagen und niemand meldet sich an", async () => {
    const { recipe, requested } = browserRecipe({ list: expired });
    const { result, stored } = await execute(recipe);
    expect(result).toEqual({
      status: "login_required",
      found: 0,
      downloaded: 0,
      skipped: 0,
      errors: [{ step: "Rechnungen lesen", message: "Sitzung abgelaufen" }],
    });
    expect(requested).toEqual([]);
    expect(stored).toEqual([]);
  });

  it("beim Download der zweiten von drei Rechnungen: die erste bleibt gespeichert und zählt, die dritte wird nicht mehr angefragt, sonst läuft der Abruf mit abgelaufener Sitzung weiter", async () => {
    const { recipe, requested } = browserRecipe({ failOn2: expired });
    const { result, stored } = await execute(recipe);
    expect(result).toEqual({
      status: "login_required",
      found: 4,
      downloaded: 1,
      skipped: 1,
      errors: [{ step: "PDF herunterladen", message: "Sitzung abgelaufen", invoiceId: "R-2" }],
    });
    expect(stored).toEqual(["R-1"]);
    expect(requested).toEqual(["R-1", "R-2"]);
  });

  it("auch ohne ctx.step: Anmeldung nötig, sonst hinge es davon ab, wie das Rezept den Fehler wirft", async () => {
    const recipe = defineBrowserRecipe({
      ...browserRecipe({}).recipe,
      async download(_ctx, invoice) {
        if (invoice.id === "R-1") throw new LoginRequiredError("Sitzung abgelaufen");
        return { bytes: pdf(invoice.id) };
      },
    });
    const { result, stored } = await execute(recipe);
    expect(result).toMatchObject({
      status: "login_required",
      downloaded: 0,
      errors: [{ step: "unbekannt", message: "Sitzung abgelaufen", invoiceId: "R-1" }],
    });
    expect(stored).toEqual([]);
  });

  it("aus der Kopie des Vertrags, die eigene Rezepte importieren: Anmeldung nötig, sonst wirkt der Fehler nur in eingebauten Rezepten", async () => {
    // Eigene Rezepte laden src/recipe/contract.ts als Kopie aus dem Datenordner: gleicher Name, andere Klasse
    class CopiedLoginRequiredError extends Error {
      constructor(message: string) {
        super(message);
        this.name = "LoginRequiredError";
      }
    }
    const { recipe } = browserRecipe({
      failOn2: () => {
        throw new CopiedLoginRequiredError("Sitzung abgelaufen");
      },
    });
    const { result } = await execute(recipe);
    expect(result).toMatchObject({ status: "login_required", downloaded: 1 });
  });

  it("ein gewöhnlicher Fehler bleibt fehlgeschlagen und hält die übrigen Rechnungen nicht auf", async () => {
    const { recipe, requested } = browserRecipe({
      failOn2: () => {
        throw new Error("HTTP 500");
      },
    });
    const { result, stored } = await execute(recipe);
    expect(result).toEqual({
      status: "failed",
      found: 4,
      downloaded: 2,
      skipped: 1,
      errors: [{ step: "PDF herunterladen", message: "HTTP 500", invoiceId: "R-2" }],
    });
    expect(stored).toEqual(["R-1", "R-3"]);
    expect(requested).toEqual(["R-1", "R-2", "R-3"]);
  });

  it("speichert die abgelaufene Sitzung nicht, sonst bietet die Kontoseite „Erneut abrufen“ statt „Anmelden“", async () => {
    const { recipe } = browserRecipe({ failOn2: expired });
    const { result, sessionsSaved } = await execute(recipe);
    expect(result.status).toBe("login_required");
    expect(sessionsSaved).toBe(0);
  });

  it("speichert die Sitzung bei einem gewöhnlichen Fehler und bei Erfolg wie bisher", async () => {
    const failing = browserRecipe({
      failOn2: () => {
        throw new Error("HTTP 500");
      },
    });
    const afterError = await execute(failing.recipe);
    expect(afterError.result.status).toBe("failed");
    expect(afterError.sessionsSaved).toBe(1);
    const afterSuccess = await execute(browserRecipe({}).recipe);
    expect(afterSuccess.result.status).toBe("ok");
    expect(afterSuccess.sessionsSaved).toBe(1);
  });

  it("in einem API-Rezept bleibt LoginRequiredError fehlgeschlagen, weil es dort kein Login-Fenster gibt", async () => {
    const recipe = defineApiRecipe({
      id: "schnittstelle-de",
      name: "Schnittstelle",
      version: "1.0.0",
      async listInvoices({ step }) {
        return step("Rechnungen abfragen", expired);
      },
      async download() {
        throw new Error("nicht gebraucht");
      },
    });
    const { result } = await execute(recipe);
    expect(result).toEqual({
      status: "failed",
      found: 0,
      downloaded: 0,
      skipped: 0,
      errors: [{ step: "Rechnungen abfragen", message: "Sitzung abgelaufen" }],
    });
  });

  it("„gefunden“ zählt nach dem Fehler nur gültige, eindeutige Rechnungen wie ohne Fehler, sonst zählten doppelte und ungültige mit", async () => {
    const listed = [
      { id: "R-1", date: "2026-09-02" },
      { id: "R-1", date: "2026-09-02" },
      { id: "R-X", date: "kein Datum" },
      { id: "", date: "2026-09-03" },
      { id: "R-2", date: "2026-10-02" },
      { id: "R-3", date: "2026-11-02" },
    ];
    const withList = (failOn: string | null) =>
      defineBrowserRecipe({
        ...browserRecipe({}).recipe,
        async listInvoices() {
          return listed;
        },
        async download(_ctx, invoice) {
          if (invoice.id === failOn) throw new LoginRequiredError("Sitzung abgelaufen");
          return { bytes: pdf(invoice.id) };
        },
      });
    expect((await execute(withList(null))).result.found).toBe(3);
    const { result } = await execute(withList("R-2"));
    expect(result).toMatchObject({ status: "login_required", found: 3, downloaded: 1, skipped: 0 });
  });

  it("beim Download in einem API-Rezept bleibt LoginRequiredError fehlgeschlagen und hält die übrigen Rechnungen nicht auf", async () => {
    const requested: string[] = [];
    const recipe = defineApiRecipe({
      id: "schnittstelle-de",
      name: "Schnittstelle",
      version: "1.0.0",
      async listInvoices() {
        return portal;
      },
      async download({ step }, invoice) {
        return step("PDF abfragen", () => {
          requested.push(invoice.id);
          if (invoice.id === "R-2") throw new LoginRequiredError("Token abgelaufen");
          return { bytes: pdf(invoice.id) };
        });
      },
    });
    const { result, stored } = await execute(recipe);
    expect(result).toEqual({
      status: "failed",
      found: 4,
      downloaded: 2,
      skipped: 1,
      errors: [{ step: "PDF abfragen", message: "Token abgelaufen", invoiceId: "R-2" }],
    });
    expect(requested).toEqual(["R-1", "R-2", "R-3"]);
    expect(stored).toEqual(["R-1", "R-3"]);
  });
});
