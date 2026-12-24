/**
 * Einzahl und Mehrzahl in den Texten der Rückfrage vor „Vorhandene senden“ an ein E-Mail-Ziel (Paraglide,
 * Intl.PluralRules). Übersetzt die Texte selbst in einen eigenen Ordner: src/ui/paraglide schreibt der Build um.
 */

import { join } from "node:path";
import { compile } from "@inlang/paraglide-js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { testDir } from "./helpers.ts";

type Messages = Record<string, (input: object, options: { locale: "de" | "en" }) => string>;
let m: Messages;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  const t = await testDir("paraglide");
  cleanup = t.cleanup;
  await compile({ project: join(import.meta.dirname, "../project.inlang"), outdir: t.dir });
  m = (await import(join(t.dir, "messages.js"))) as Messages;
});

afterAll(() => cleanup());

it("eine Rechnung heißt eine Mail, nicht „1 Mails“", () => {
  const question = m.existing_email_question!;
  const confirm = m.existing_email_confirm!;
  for (const locale of ["de", "en"] as const) {
    expect(question({ count: 1, target: "K" }, { locale })).not.toMatch(/1 (Mails|e-mails)/);
    expect(confirm({ count: 1 }, { locale })).not.toMatch(/1 (Mails|e-mails)/);
  }
  expect(question({ count: 1, target: "K" }, { locale: "de" })).toBe(
    "An „K“ geht dann eine Mail. Senden?",
  );
  expect(confirm({ count: 3 }, { locale: "de" })).toBe("3 Mails senden");
  expect(confirm({ count: 1 }, { locale: "en" })).toBe("Send e-mail");
  expect(confirm({ count: 3 }, { locale: "en" })).toBe("Send 3 e-mails");
});

it("Texte ohne Fachwörter: Ergebnis eines Abrufs, Anmeldung und Anzahl der Rechnungen (#204)", () => {
  const text = (key: string, input: object, locale: "de" | "en") => m[key]!(input, { locale });
  const counts = { downloaded: 3, skipped: 4 };
  expect(text("result_counts", counts, "de")).toBe("3 neu, 4 schon da oder älter");
  expect(text("result_counts", counts, "en")).toBe("3 new, 4 already here or older");
  const since = { time: "01.12.2026" };
  expect(text("session_from", since, "de")).toBe("Zuletzt angemeldet: 01.12.2026");
  expect(text("session_from", since, "en")).toBe("Last signed in: 01.12.2026");
  expect(text("invoices_count", { count: 1 }, "de")).toBe("1 Rechnung");
  expect(text("invoices_count", { count: 3 }, "de")).toBe("3 Rechnungen");
  expect(text("invoices_count", { count: 1 }, "en")).toBe("1 invoice");
  for (const key of ["result_sign_in", "browser_hint", "auto_login_hint"])
    expect(text(key, {}, "de")).not.toMatch(/Sitzung/);
});
