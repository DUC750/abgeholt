import { describe, expect, it } from "vitest";
import { attemptDelivery } from "./deliver.ts";

const values = {
  recipe: "fake",
  recipe_name: "Fake",
  account: "A",
  invoice_id: "R-1",
  date: "2026-11-02",
  title: "T",
  filename: "fake_2026-11-02_R-1.pdf",
};
const file = {
  bytes: new TextEncoder().encode("%PDF-1.4"),
  kind: "pdf" as const,
  filename: "x.pdf",
};
const target = {
  url: "https://ziel.example/upload?ref={{recipe}}:{{invoice_id}}",
  headers: { Authorization: "Bearer abc", "X-Rezept": "{{recipe}}" },
  fileField: "datei",
  params: { externalId: "{{recipe}}:{{invoice_id}}", dateiname: "{{recipe}} {{date}}" },
};

function fakeFetch(status: number, capture?: (req: Request) => void): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    capture?.(new Request(input, init));
    return new Response("antwort", { status });
  }) as typeof fetch;
}

describe("attemptDelivery", () => {
  it("schickt multipart mit Datei, Parametern und Headern", async () => {
    let request: Request | undefined;
    const result = await attemptDelivery(target, file, values, {
      fetch: fakeFetch(201, (r) => {
        request = r;
      }),
    });
    expect(result).toEqual({ outcome: "sent", status: 201 });
    expect(request!.url).toBe(
      "https://ziel.example/upload?ref=fake:R-1".replace(":", "%3A").replace("https%3A", "https:"),
    );
    expect(request!.headers.get("authorization")).toBe("Bearer abc");
    expect(request!.headers.get("x-rezept")).toBe("fake");
    const form = await request!.formData();
    expect(form.get("externalId")).toBe("fake:R-1");
    expect(form.get("dateiname")).toBe("fake 2026-11-02");
    const upload = form.get("datei") as File;
    expect(upload.name).toBe("x.pdf");
    expect(upload.type).toBe("application/pdf");
  });

  it("409 gilt als zugestellt (Ziel hat die Datei schon)", async () => {
    expect(await attemptDelivery(target, file, values, { fetch: fakeFetch(409) })).toEqual({
      outcome: "sent",
      status: 409,
    });
  });

  it("5xx, 429 und Netzfehler werden wiederholt", async () => {
    expect((await attemptDelivery(target, file, values, { fetch: fakeFetch(503) })).outcome).toBe(
      "retry",
    );
    expect((await attemptDelivery(target, file, values, { fetch: fakeFetch(429) })).outcome).toBe(
      "retry",
    );
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await attemptDelivery(target, file, values, { fetch: offline })).toMatchObject({
      outcome: "retry",
      status: null,
      error: "fetch failed",
    });
  });

  it("andere 4xx scheitern endgültig, mit Antworttext", async () => {
    expect(await attemptDelivery(target, file, values, { fetch: fakeFetch(401) })).toEqual({
      outcome: "failed",
      status: 401,
      error: "HTTP 401: antwort",
      messageCode: "delivery_webhook_status",
      params: { status: 401 },
      detail: "antwort",
    });
  });

  it("eine Adresse, die sich nicht aufbauen lässt, scheitert endgültig mit eigenem Code, ohne zu senden, damit nicht derselbe Fehler wiederholt wird", async () => {
    let sent = false;
    const result = await attemptDelivery(
      { ...target, url: "https://ziel.example/upload/{{title}}" },
      file,
      { ...values, title: "\ud800" },
      {
        fetch: fakeFetch(201, () => {
          sent = true;
        }),
      },
    );
    expect(sent).toBe(false);
    expect(result).toMatchObject({
      outcome: "failed",
      status: null,
      messageCode: "delivery_preparation_failed",
    });
  });

  it("ein Header, der sich nicht setzen lässt, scheitert endgültig mit eigenem Code statt zu werfen, damit die übrigen Zustellungen weiterlaufen", async () => {
    const result = await attemptDelivery(
      { ...target, headers: { "Kein Name": "x" } },
      file,
      values,
      { fetch: fakeFetch(201) },
    );
    expect(result).toMatchObject({ outcome: "failed", messageCode: "delivery_preparation_failed" });
  });

  it("ein sehr langer Header-Wert mit „€“ geht als UTF-8 mit, statt an der Zahl der Argumente zu scheitern", async () => {
    let received: string | null = null;
    const result = await attemptDelivery(
      { ...target, headers: { "X-Titel": "€".repeat(1_000_000) } },
      file,
      values,
      {
        fetch: fakeFetch(201, (r) => {
          received = r.headers.get("x-titel");
        }),
      },
    );
    expect(result).toEqual({ outcome: "sent", status: 201 });
    // Je „€“ die drei UTF-8-Bytes E2 82 AC, ein Zeichen je Byte
    expect(received).toBe("\u00e2\u0082\u00ac".repeat(1_000_000));
  });
});

describe("Platzhalter als Pfadsegment (GHSA-vj9w-wgmv-jvpw)", () => {
  it("„.“ und „..“ aus dem Portal lenken die Zustellung samt Headern nicht auf einen anderen Pfad", async () => {
    for (const title of ["..", "."]) {
      let sent: Request | undefined;
      const result = await attemptDelivery(
        { ...target, url: "https://ziel.example/kunden/{{title}}/upload" },
        file,
        { ...values, title },
        {
          fetch: fakeFetch(201, (r) => {
            sent = r;
          }),
        },
      );
      expect(sent).toBeUndefined();
      expect(result).toMatchObject({
        outcome: "failed",
        messageCode: "delivery_preparation_failed",
      });
    }
  });

  it("„..“ in der Abfrage und Punkte in einem längeren Wert bleiben erlaubt, ebenso Punkt-Segmente der Vorlage selbst", async () => {
    const urls: string[] = [];
    const capture = fakeFetch(201, (r) => urls.push(r.url));
    await attemptDelivery(
      { ...target, url: "https://ziel.example/kunden/{{title}}/upload?t={{date}}" },
      file,
      { ...values, title: "a..b", date: ".." },
      { fetch: capture },
    );
    await attemptDelivery(
      { ...target, url: "https://ziel.example/a/../kunden/{{title}}" },
      file,
      { ...values, title: "x.pdf" },
      { fetch: capture },
    );
    expect(urls).toEqual([
      "https://ziel.example/kunden/a..b/upload?t=..",
      "https://ziel.example/kunden/x.pdf",
    ]);
  });
});
