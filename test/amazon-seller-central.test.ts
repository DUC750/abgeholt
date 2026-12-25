/**
 * Rezept amazon-seller-central-de im echten Chromium gegen erfundene Seiten von Seller Central:
 * PDF- und CSV-Zeilen, Pagination, Login-Fälle und Download-Nutzlast. Alle Werte sind erfunden.
 */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import recipe from "../recipes/de/amazon-seller-central/recipe.ts";
import { LoginRequiredError, RecipeStepError } from "../src/recipe/contract.ts";
import { detectFileKind } from "../src/recipe/file-kind.ts";
import {
  answer,
  ctxFor,
  openFake,
  openLoginRedirect,
  pagedTable,
  row,
  table,
} from "./amazon-seller-central-fake.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const invoicesHtml = table(
  [
    row({
      kind: "Merchant VAT Invoice",
      marketplace: "Amazon.de",
      fileType: "PDF",
      invoice: "DE-TEST-1001",
      endDate: "Mon Nov 30 23:00:00 UTC 2026",
    }),
    row({
      kind: "Merchant VAT Invoice",
      marketplace: "Amazon.de",
      fileType: "CSV",
      invoice: "DE-TEST-1001",
      endDate: "Mon Nov 30 23:00:00 UTC 2026",
    }),
    row({
      kind: "Merchant VAT Credit Note",
      marketplace: "Amazon.fr",
      fileType: "PDF",
      invoice: "DE-CN-TEST-1002",
      endDate: "Tue Sep 30 22:00:00 UTC 2025",
      filter: "AEU_SOA_B2B_CREDIT_NOTE",
      value: "urn:alx:ver:test-2",
    }),
    row({
      kind: "Merchant VAT Invoice",
      marketplace: "Amazon.de",
      fileType: "PDF",
      invoice: "DE-TEST-0999",
      endDate: "Thu Dec 31 23:00:00 UTC 2020",
    }),
  ].join(""),
);

const pdfRow = (invoice: string, endDate = "Mon Nov 30 23:00:00 UTC 2026") =>
  row({
    kind: "Merchant VAT Invoice",
    marketplace: "Amazon.de",
    fileType: "PDF",
    invoice,
    endDate,
  });

/** Wie nach einem Umbau des Portals: Das Rezept erkennt den Knopf der PDF-Zeile nicht mehr */
const unreadableRow = (invoice: string) =>
  pdfRow(invoice).replace("data-filetype", "data-file-type");

describe("Rezept amazon-seller-central-de im Browser", () => {
  it("liest PDF- und CSV-Zeilen und filtert nach dem Stichtag", async () => {
    const { context, page } = await openFake(browser, invoicesHtml);
    try {
      const { ctx } = ctxFor(page, context);
      const list = await recipe.listInvoices(ctx, { since: "2022-01-01" });
      expect(list.map((invoice) => invoice.id)).toEqual([
        "DE-TEST-1001",
        "DE-TEST-1001-csv",
        "DE-CN-TEST-1002",
      ]);
      expect(list[0]).toMatchObject({
        id: "DE-TEST-1001",
        date: "2026-11-30",
        title: "Amazon Merchant VAT Invoice (Amazon.de)",
      });
      expect(list[0]!.documentKind).toBeUndefined();
      expect(list[0]!.total).toBeUndefined();
      expect(list[1]).toMatchObject({
        id: "DE-TEST-1001-csv",
        date: "2026-11-30",
        documentKind: "breakdown",
        title: "Amazon Merchant VAT Invoice (Amazon.de) (CSV-Aufschlüsselung)",
      });
      expect(list[1]!.total).toBeUndefined();
      expect(list[2]).toMatchObject({
        id: "DE-CN-TEST-1002",
        date: "2025-09-30",
        title: "Amazon Merchant VAT Credit Note (Amazon.fr)",
      });
      expect(list[2]!.total).toBeUndefined();
    } finally {
      await context.close();
    }
  });

  it("lädt ein PDF mit derselben Nutzlast wie die Portalschaltfläche", async () => {
    const { context, page } = await openFake(browser, invoicesHtml);
    try {
      const { ctx, posts } = ctxFor(page, context);
      const [invoice] = await recipe.listInvoices(ctx, { since: "2022-01-01" });
      const file = await recipe.download(ctx, invoice!);
      expect(file.filename).toBe("amazon-seller-central-DE-TEST-1001.pdf");
      expect(new TextDecoder().decode(file.bytes)).toContain("%PDF-1.4");
      expect(posts).toHaveLength(1);
      expect(posts[0]).toEqual({
        fileType: "PDF",
        vatInvoiceNumber: "DE-TEST-1001",
        endDate: "Mon%20Nov%2030%2023%3A00%3A00%20UTC%202026",
        payeeRegistrationNumber: "DE222222222",
        filterName: "AEU_TEST",
        documentVersionId: "urn%3Aalx%3Aver%3Atest-1",
      });
    } finally {
      await context.close();
    }
  });

  it("lädt die CSV-Aufschlüsselung mit derselben Nutzlast und .csv-Dateinamen", async () => {
    const { context, page } = await openFake(browser, invoicesHtml);
    try {
      const { ctx, posts } = ctxFor(page, context);
      const list = await recipe.listInvoices(ctx, { since: "2022-01-01" });
      const csv = list.find((invoice) => invoice.documentKind === "breakdown");
      expect(csv?.id).toBe("DE-TEST-1001-csv");
      const file = await recipe.download(ctx, csv!);
      expect(file.filename).toBe("amazon-seller-central-DE-TEST-1001-csv.csv");
      expect(new TextDecoder().decode(file.bytes)).toContain("Datum;Betrag");
      expect(detectFileKind(file.bytes, file.filename)).toBe("csv");
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({
        fileType: "CSV",
        vatInvoiceNumber: "DE-TEST-1001",
        payeeRegistrationNumber: "DE222222222",
        filterName: "AEU_TEST",
        documentVersionId: "urn%3Aalx%3Aver%3Atest-1",
      });
    } finally {
      await context.close();
    }
  });

  it("reicht fileType unverändert weiter und löst relative CSV-Adressen von der Rechnungsseite auf", async () => {
    const csvRow = row({
      kind: "Merchant VAT Invoice",
      marketplace: "Amazon.de",
      fileType: "CSV",
      invoice: "DE-TEST-2001",
      endDate: "Mon Nov 30 23:00:00 UTC 2026",
    }).replace('data-filetype="CSV"', 'data-filetype="csv"');
    const { context, page } = await openFake(browser, table(csvRow));
    try {
      const payloads: Record<string, string>[] = [];
      const fetched: string[] = [];
      const { ctx } = ctxFor(
        page,
        context,
        () => {},
        (payload) => {
          payloads.push(payload);
          return answer(200, "application/json", JSON.stringify({ url: "download/test/REL.csv" }));
        },
        (url) => {
          fetched.push(url);
          return answer(200, "text/csv", "Datum;Betrag\n2026-11-30;1,00\n");
        },
      );
      const [csv] = await recipe.listInvoices(ctx, { since: "2022-01-01" });
      expect(csv?.id).toBe("DE-TEST-2001-csv");
      const file = await recipe.download(ctx, csv!);
      expect(payloads[0]?.fileType).toBe("csv");
      expect(fetched).toEqual(["https://sellercentral.amazon.de/tax/download/test/REL.csv"]);
      expect(file.filename).toBe("amazon-seller-central-DE-TEST-2001-csv.csv");
    } finally {
      await context.close();
    }
  });

  it("meldet eine abgelaufene Sitzung beim Anfordern als LoginRequiredError", async () => {
    const { context, page } = await openFake(browser, invoicesHtml);
    try {
      const { ctx } = ctxFor(
        page,
        context,
        () => {},
        () => answer(200, "text/html", "<h1>Anmelden</h1>"),
      );
      const [invoice] = await recipe.listInvoices(ctx, { since: "2022-01-01" });
      const error = await recipe.download(ctx, invoice!).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(RecipeStepError);
      expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
    } finally {
      await context.close();
    }
  });

  it("meldet eine 401-Antwort beim PDF-Download als LoginRequiredError", async () => {
    const { context, page } = await openFake(browser, invoicesHtml);
    try {
      const { ctx } = ctxFor(
        page,
        context,
        () => {},
        undefined,
        () => answer(401, "text/html", "Anmelden"),
      );
      const [invoice] = await recipe.listInvoices(ctx, { since: "2022-01-01" });
      const error = await recipe.download(ctx, invoice!).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(RecipeStepError);
      expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
    } finally {
      await context.close();
    }
  });

  it("meldet eine Umleitung auf die Anmeldeseite beim Auflisten als LoginRequiredError", async () => {
    const { context, page } = await openLoginRedirect(browser);
    try {
      const { ctx } = ctxFor(page, context);
      const error = await recipe.listInvoices(ctx, { since: "2020-01-01" }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(RecipeStepError);
      expect((error as RecipeStepError).cause).toBeInstanceOf(LoginRequiredError);
    } finally {
      await context.close();
    }
  });

  it("erkennt die Anmeldung an der Steuerdokumente-Überschrift", async () => {
    const { context, page } = await openFake(browser, invoicesHtml);
    try {
      const { ctx } = ctxFor(page, context);
      expect(await recipe.isLoggedIn(ctx)).toBe(true);
    } finally {
      await context.close();
    }
  });

  it("meldet isLoggedIn auf der Anmeldeseite als nicht angemeldet", async () => {
    const { context, page } = await openLoginRedirect(browser);
    try {
      const { ctx } = ctxFor(page, context);
      expect(await recipe.isLoggedIn(ctx)).toBe(false);
    } finally {
      await context.close();
    }
  });

  it("klickt Weitere laden mehrfach und liest die nachgeladenen Zeilen", async () => {
    const html = pagedTable(pdfRow("REVIEW-1"), [pdfRow("REVIEW-2"), pdfRow("REVIEW-3")]);
    const { context, page } = await openFake(browser, html);
    try {
      const { ctx } = ctxFor(page, context);
      const list = await recipe.listInvoices(ctx, { since: "2020-01-01" });
      expect(list.map((invoice) => invoice.id)).toEqual(["REVIEW-1", "REVIEW-2", "REVIEW-3"]);
    } finally {
      await context.close();
    }
  });

  it("lädt alle Seiten, wenn der Knopf nach der 50. Ladung verschwindet", async () => {
    const more = Array.from({ length: 50 }, (_, i) => pdfRow(`REVIEW-${i + 2}`));
    const html = pagedTable(pdfRow("REVIEW-1"), more);
    const { context, page } = await openFake(browser, html);
    try {
      const { ctx } = ctxFor(page, context);
      const list = await recipe.listInvoices(ctx, { since: "2020-01-01" });
      expect(list).toHaveLength(51);
      expect(list[0]!.id).toBe("REVIEW-1");
      expect(list.at(-1)!.id).toBe("REVIEW-51");
    } finally {
      await context.close();
    }
  });

  it("lädt keine weitere Seite, wenn die älteste geladene Zeile vor dem Stichtag liegt", async () => {
    const html = pagedTable(pdfRow("REVIEW-1"), [
      pdfRow("REVIEW-2", "Thu Dec 31 23:00:00 UTC 2020"),
      pdfRow("REVIEW-3"),
    ]);
    const { context, page } = await openFake(browser, html);
    try {
      const { ctx } = ctxFor(page, context);
      const list = await recipe.listInvoices(ctx, { since: "2025-01-01" });
      expect(list.map((invoice) => invoice.id)).toEqual(["REVIEW-1"]);
    } finally {
      await context.close();
    }
  });

  it("liefert eine ausdrücklich leere Liste als leer", async () => {
    const { context, page } = await openFake(
      browser,
      "<!doctype html><h1>Steuerdokumente</h1><p>Sie haben derzeit keine Händlergebührenrechnungen in unserem System.</p>",
    );
    try {
      const { ctx } = ctxFor(page, context);
      expect(await recipe.listInvoices(ctx, { since: "2020-01-01" })).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it("meldet eine fehlende Rechnungsliste als Fehler", async () => {
    const { context, page } = await openFake(
      browser,
      "<!doctype html><h1>Steuerdokumente</h1><p>Anderer Inhalt.</p>",
    );
    try {
      const { ctx } = ctxFor(page, context);
      await expect(recipe.listInvoices(ctx, { since: "2020-01-01" })).rejects.toThrow(
        /Rechnungsliste nicht gefunden/,
      );
    } finally {
      await context.close();
    }
  });

  it.each([
    ["ohne Hinweis", ""],
    ["neben einem anderen „keine …rechnungen“", "<p>Hier finden Sie keine Werberechnungen.</p>"],
    ["neben einem versteckten Hinweis", '<p style="display:none">Sie haben keine Rechnungen.</p>'],
  ])("meldet eine Tabelle ohne erkennbare PDF- oder CSV-Zeile als Fehler, %s", async (_, extra) => {
    const { context, page } = await openFake(browser, table(unreadableRow("REVIEW-1")) + extra);
    try {
      const { ctx } = ctxFor(page, context);
      await expect(recipe.listInvoices(ctx, { since: "2020-01-01" })).rejects.toThrow(
        /Keine PDF- oder CSV-Rechnung in der Liste erkannt/,
      );
    } finally {
      await context.close();
    }
  });

  it("meldet eine Tabelle mit nur unbekannter Dateiart als Fehler, sonst wirkt sie leer", async () => {
    const unknown = row({
      kind: "Merchant VAT Invoice",
      marketplace: "Amazon.de",
      fileType: "CSV",
      invoice: "REVIEW-1",
      endDate: "Mon Nov 30 23:00:00 UTC 2026",
    }).replaceAll("CSV", "XML");
    const { context, page } = await openFake(browser, table(unknown));
    try {
      const { ctx } = ctxFor(page, context);
      await expect(recipe.listInvoices(ctx, { since: "2020-01-01" })).rejects.toThrow(
        /Keine PDF- oder CSV-Rechnung in der Liste erkannt/,
      );
    } finally {
      await context.close();
    }
  });

  it.each(["PDF", "CSV"] as const)(
    "meldet eine %s-Zeile mit unbekanntem data-filetype als Fehler",
    async (fileType) => {
      const unknown = row({
        kind: "Merchant VAT Invoice",
        marketplace: "Amazon.de",
        fileType,
        invoice: "REVIEW-1",
        endDate: "Mon Nov 30 23:00:00 UTC 2026",
      }).replace(`data-filetype="${fileType}"`, `data-filetype="${fileType}v2"`);
      const { context, page } = await openFake(browser, table(unknown));
      try {
        const { ctx } = ctxFor(page, context);
        await expect(recipe.listInvoices(ctx, { since: "2020-01-01" })).rejects.toThrow(
          /Keine PDF- oder CSV-Rechnung in der Liste erkannt/,
        );
      } finally {
        await context.close();
      }
    },
  );

  it.each(["PDF", "CSV"] as const)(
    "meldet eine %s-Zeile mit unbekanntem data-filetype neben gültigen Zeilen",
    async (fileType) => {
      const unknown = row({
        kind: "Merchant VAT Invoice",
        marketplace: "Amazon.de",
        fileType,
        invoice: "REVIEW-2",
        endDate: "Mon Nov 30 23:00:00 UTC 2026",
      }).replace(`data-filetype="${fileType}"`, `data-filetype="${fileType}v2"`);
      const { context, page } = await openFake(browser, table(pdfRow("REVIEW-1") + unknown));
      try {
        const { ctx } = ctxFor(page, context);
        await expect(recipe.listInvoices(ctx, { since: "2020-01-01" })).rejects.toThrow(
          new RegExp(`${fileType}-Zeile mit unbekanntem Dateityp ${fileType}v2`),
        );
      } finally {
        await context.close();
      }
    },
  );

  it("meldet eine einzelne PDF-Zeile ohne Schaltfläche als Fehler, sonst fehlt sie unbemerkt", async () => {
    const { context, page } = await openFake(
      browser,
      table(pdfRow("REVIEW-1") + unreadableRow("REVIEW-2")),
    );
    try {
      const { ctx } = ctxFor(page, context);
      await expect(recipe.listInvoices(ctx, { since: "2020-01-01" })).rejects.toThrow(
        /PDF-Zeile ohne Schaltfläche/,
      );
    } finally {
      await context.close();
    }
  });

  it("meldet eine einzelne CSV-Zeile ohne Schaltfläche als Fehler, sonst fehlt sie unbemerkt", async () => {
    const csv = row({
      kind: "Merchant VAT Invoice",
      marketplace: "Amazon.de",
      fileType: "CSV",
      invoice: "REVIEW-2",
      endDate: "Mon Nov 30 23:00:00 UTC 2026",
    }).replace("data-filetype", "data-file-type");
    const { context, page } = await openFake(browser, table(pdfRow("REVIEW-1") + csv));
    try {
      const { ctx } = ctxFor(page, context);
      await expect(recipe.listInvoices(ctx, { since: "2020-01-01" })).rejects.toThrow(
        /CSV-Zeile ohne Schaltfläche/,
      );
    } finally {
      await context.close();
    }
  });

  it("wartet auf Zeilen, die erst nach der Tabelle kommen", async () => {
    const late = `<script>
      setTimeout(() => {
        document.getElementById("invoice-rows").innerHTML = ${JSON.stringify(pdfRow("REVIEW-1"))};
      }, 500);
    </script>`;
    const { context, page } = await openFake(browser, table("") + late);
    try {
      const { ctx } = ctxFor(page, context);
      const list = await recipe.listInvoices(ctx, { since: "2020-01-01" });
      expect(list.map((invoice) => invoice.id)).toEqual(["REVIEW-1"]);
    } finally {
      await context.close();
    }
  });

  it("meldet eine Rechnung ohne Nummer als Fehler", async () => {
    const broken = table(
      row({
        kind: "Merchant VAT Invoice",
        marketplace: "Amazon.de",
        fileType: "PDF",
        invoice: "",
        endDate: "Mon Nov 30 23:00:00 UTC 2026",
      }),
    );
    const { context, page } = await openFake(browser, broken);
    try {
      const { ctx } = ctxFor(page, context);
      await expect(recipe.listInvoices(ctx, { since: "2020-01-01" })).rejects.toThrow(
        /Rechnung ohne Nummer/,
      );
    } finally {
      await context.close();
    }
  });

  it("meldet ein unlesbares Rechnungsdatum als Fehler", async () => {
    const broken = table(
      row({
        kind: "Merchant VAT Invoice",
        marketplace: "Amazon.de",
        fileType: "PDF",
        invoice: "DE-TEST-1003",
        endDate: "irgendwann",
      }),
    );
    const { context, page } = await openFake(browser, broken);
    try {
      const { ctx } = ctxFor(page, context);
      await expect(recipe.listInvoices(ctx, { since: "2020-01-01" })).rejects.toThrow(
        /Datum nicht lesbar/,
      );
    } finally {
      await context.close();
    }
  });
});
