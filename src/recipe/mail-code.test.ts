import { describe, expect, it } from "vitest";
import { extractCode, type MailMessage, waitForCode } from "./mail-code.ts";

const mail = (over: Partial<MailMessage>): MailMessage => ({
  from: "GitHub <noreply@github.com>",
  subject: "[GitHub] Please verify your device",
  date: new Date("2026-12-01T10:00:30Z"),
  text: "Verification code: 482913\nIf you did not try to sign in …",
  ...over,
});

describe("extractCode", () => {
  it("findet den Code im Text, nicht in Jahreszahlen mit Bindestrich oder langen Nummern", () => {
    expect(extractCode(mail({}))).toBe("482913");
    expect(extractCode(mail({ subject: "Ihr Code: 7731", text: "Datum 2026-12-01" }))).toBe("7731");
    expect(
      extractCode(mail({ subject: "Hallo", text: "Kundennummer 123456789012, Datum 2026-12-01" })),
    ).toBeNull();
  });

  it("nimmt ein eigenes Muster, mit Gruppe", () => {
    expect(extractCode(mail({ text: "Code ABC-123-XYZ" }), /Code ([A-Z]{3}-\d{3}-[A-Z]{3})/)).toBe(
      "ABC-123-XYZ",
    );
  });
});

describe("waitForCode", () => {
  const since = new Date("2026-12-01T10:00:00Z");
  const signal = new AbortController().signal;

  it("nimmt die neueste passende Mail und lässt alte und fremde liegen", async () => {
    const source = async () => [
      mail({ date: new Date("2026-12-01T09:59:00Z"), text: "Verification code: 111111" }),
      mail({ from: "Amazon <account@amazon.de>", text: "Code 222222" }),
      mail({ date: new Date("2026-12-01T10:00:10Z"), text: "Verification code: 333333" }),
      mail({}),
    ];
    expect(await waitForCode(source, { from: "github.com", label: "x" }, { since, signal })).toBe(
      "482913",
    );
  });

  it("fragt erneut, bis die Mail da ist", async () => {
    let calls = 0;
    const source = async () => (++calls < 3 ? [] : [mail({})]);
    const code = await waitForCode(
      source,
      { from: "github.com", label: "x" },
      {
        since,
        signal,
        sleep: async () => {},
      },
    );
    expect(code).toBe("482913");
    expect(calls).toBe(3);
  });

  it("gibt nach der Wartezeit auf", async () => {
    let t = 0;
    const code = await waitForCode(
      async () => [],
      { label: "x", timeoutMs: 10_000 },
      {
        since,
        signal,
        now: () => t,
        sleep: async (ms) => {
          t += ms;
        },
      },
    );
    expect(code).toBeNull();
    expect(t).toBe(10_000);
  });
});

describe("extractCode: Jahreszahlen", () => {
  const code = (subject: string, text: string) => extractCode({ subject, text });

  it("nimmt keine Jahreszahl als Code", () => {
    expect(code("Ihre Anmeldung 2026", "Ihr Code: 482913")).toBe("482913");
    expect(code("Hallo", "© 2026 Beispiel GmbH\n7731 ist Ihr Code")).toBe("7731");
    expect(code("Neu seit 1998", "© 2026 Beispiel GmbH")).toBeNull();
  });

  it("nimmt eine Zahl wie ein Jahr, wenn sie ausdrücklich der Code ist", () => {
    expect(code("Hallo", "Dein Code: 2024")).toBe("2024");
    expect(code("Hallo", "Your code is\n\n2026")).toBe("2026");
    expect(code("2025 is your verification code", "")).toBe("2025");
  });
});

describe("extractCode: Code, der wie ein Jahr aussieht, in seiner eigenen Zeile", () => {
  const code = (subject: string, text: string) => extractCode({ subject, text });

  it("nimmt ihn, auch wenn das Wort davor nicht „Code“ ist", () => {
    const de = "Bitte gib folgenden Code ein:\n\n    2047\n\nBeispiel GmbH, 20095 Hamburg";
    expect(code("Deine Anmeldung", de)).toBe("2047");
    const en = "Enter the following code to sign in:\r\n\r\n1987\r\n\r\n© 2026 Example Inc.";
    expect(code("Sign-in request", en)).toBe("1987");
  });

  it("nimmt ihn nach „Einmalkennwort“", () => {
    expect(code("Anmeldung", "Ihr Einmalkennwort lautet 2031.")).toBe("2031");
  });
});
