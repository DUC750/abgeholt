/**
 * Standard-Absender aller E-Mail-Ziele beim Versandkonto mit Microsoft (#131): speichern und ändern ohne Passwort,
 * Testmail und Versand, Wechsel zwischen Passwort und Microsoft, Erneuern der Tokens, Entfernen.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { releasedAccount } from "./helpers.ts";
import { CLIENT_ID, expectNoSecret, granted, PATH, setup, USER } from "./smtp-microsoft-setup.ts";

describe("Versandkonto mit Microsoft: Standard-Absender", () => {
  const FROM = "belege@example.org";
  const OWN = { source: "own", host: "smtp.example.org", port: 465, user: "a@example.org" };
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
    return () => s.close();
  });

  const sender = async () => (await s.call("GET", "/settings/smtp")).json.data?.from;
  const connectWith = async (from?: string, expiresIn = 3600) => {
    s.ms.tokenReplies.push(granted("at-1-Geheim", "rt-1-Geheim", expiresIn));
    expect(await s.connect(USER, from)).toMatchObject({ status: "connected" });
  };

  it("wird beim Verbinden gespeichert, gilt für Testmail und Versand und bleibt beim Erneuern", async () => {
    await connectWith(` ${FROM} `, 0);
    expect(await sender()).toBe(FROM);
    s.ms.tokenReplies.push(granted("at-2-Geheim", "rt-2-Geheim"));
    expect((await s.call("POST", "/settings/smtp/test")).json).toEqual({ to: USER });
    expect(s.smtpLogins[0]).toMatchObject({ accessToken: "at-2-Geheim", password: "" });
    expect(await sender()).toBe(FROM);

    await s.service.createWebhook({
      kind: "email",
      name: "Kanzlei",
      to: "belege@kanzlei.example",
      subject: "A",
    });
    const account = await releasedAccount(s.service, { recipeId: "beispiel", name: "Privat" });
    await s.service.startRun(account.id, { since: "2026-01-01" });
    await s.service.idle();
    await s.service.processDueDeliveries();
    expect(s.mails.map((m) => [m.from, m.to])).toEqual([
      [FROM, USER],
      [FROM, "belege@kanzlei.example"],
    ]);
  });

  it("lässt sich ohne Passwort ändern und leeren, die Verbindung bleibt", async () => {
    await connectWith();
    expect((await s.call("PATCH", "/settings/smtp", { from: FROM })).json.from).toBe(FROM);
    await s.call("POST", "/settings/smtp/test");
    expect(s.mails.at(-1)).toMatchObject({ from: FROM, to: USER });
    expect(s.smtpLogins.at(-1)).toMatchObject({ accessToken: "at-1-Geheim" });
    const invalid = await s.call("PATCH", "/settings/smtp", { from: "keine Adresse" });
    expect(invalid.json.error.messageCode).toBe("email_from_invalid");
    expect(await sender()).toBe(FROM);
    const cleared = (await s.call("PATCH", "/settings/smtp", { from: "" })).json;
    expect(cleared.microsoft).toBeTruthy();
    expect(cleared.from).toBeUndefined();
    for (const response of s.responses) expectNoSecret(response);
  });

  it("ohne Zugang gibt es nichts zu ändern; eine Nicht-Adresse startet kein Verbinden", async () => {
    const missing = await s.call("PATCH", "/settings/smtp", { from: FROM });
    expect(missing.json.error.messageCode).toBe("smtp_not_configured");
    const invalid = await s.call("POST", PATH, {
      user: USER,
      clientId: CLIENT_ID,
      from: "keine Adresse",
    });
    expect(invalid.json.error.messageCode).toBe("email_from_invalid");
    expect(s.ms.calls).toEqual([]);
  });

  it("bleibt beim Wechsel Passwort ↔ Microsoft, außer man ändert oder leert ihn", async () => {
    await s.call("PUT", "/settings/smtp", { ...OWN, password: "pw", from: FROM });
    // Ohne Angabe beim Verbinden bleibt der gespeicherte
    await connectWith();
    expect(await sender()).toBe(FROM);
    await connectWith("");
    expect(await sender()).toBeUndefined();
    await connectWith("neu@example.org");
    expect(await sender()).toBe("neu@example.org");
    // Zurück zum Passwort: Speichern ersetzt den ganzen Zugang, ohne Angabe ohne Absender
    await s.call("PUT", "/settings/smtp", { ...OWN, password: "pw", from: "neu@example.org" });
    expect(await sender()).toBe("neu@example.org");
    await s.call("PUT", "/settings/smtp", OWN);
    expect(await sender()).toBeUndefined();
  });

  it("während des erneuten Verbindens geändert: die späte Bestätigung überschreibt ihn nicht", async () => {
    await connectWith("alt@example.org");
    await s.call("POST", PATH, { user: USER, clientId: CLIENT_ID, from: "alt@example.org" });
    await s.call("PATCH", "/settings/smtp", { from: FROM });
    s.ms.tokenReplies.push(granted("at-2-Geheim", "rt-2-Geheim"));
    expect((await s.finished()).status).toBe("connected");
    expect(await sender()).toBe(FROM);
  });

  it("abgelehntes Ändern (noch kein Zugang) lässt das laufende Verbinden unberührt", async () => {
    await s.call("POST", PATH, { user: USER, clientId: CLIENT_ID, from: FROM });
    const rejected = await s.call("PATCH", "/settings/smtp", { from: "" });
    expect(rejected.json.error.messageCode).toBe("smtp_not_configured");
    s.ms.tokenReplies.push(granted("at-1-Geheim", "rt-1-Geheim"));
    expect((await s.finished()).status).toBe("connected");
    expect(await sender()).toBe(FROM);
  });

  it("verschwindet mit dem Entfernen und kommt beim neuen Verbinden nicht zurück", async () => {
    await connectWith(FROM);
    await s.call("DELETE", "/settings/smtp");
    await connectWith();
    expect(await sender()).toBeUndefined();
  });
});
