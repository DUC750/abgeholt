/**
 * Gespeicherte Passwörter und Header-Werte gelten nur für den Server, für den sie eingegeben wurden: Bei einem anderen
 * Host verlangt Abgeholt sie neu, statt sie dorthin zu schicken.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { testDir } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  const t = await testDir("secret-new-server");
  cleanup = t.cleanup;
  app = await createApp({ dataDir: t.dir, recipesDir: "recipes", deliveryIntervalMs: 0 });
});

afterAll(async () => {
  await app.close();
  await cleanup();
});

describe("Postfach", () => {
  const mail = { host: "imap.example.org", port: 993, user: "u@example.org" };

  it("behält das Passwort nur beim selben Server", async () => {
    await app.service.saveMailSettings({ ...mail, password: "geheim" });
    await app.service.saveMailSettings({ ...mail, host: " IMAP.example.org ", port: 143 });
    await expect(
      app.service.saveMailSettings({ ...mail, host: "imap.fremd.example" }),
    ).rejects.toMatchObject({ messageCode: "mailbox_password_new_server" });
    expect((await app.service.getMailSettings())?.host).toBe("IMAP.example.org");
    await app.service.saveMailSettings({ ...mail, host: "imap.neu.example", password: "neu" });
    expect((await app.service.getMailSettings())?.host).toBe("imap.neu.example");
  });
});

describe("eigenes Versandkonto", () => {
  const smtp = { source: "own" as const, host: "smtp.example.org", port: 465, user: "u@e.org" };

  it("behält das Passwort nur beim selben Server", async () => {
    await app.service.saveSmtpSettings({ ...smtp, password: "geheim" });
    await app.service.saveSmtpSettings({ ...smtp, host: "SMTP.example.org", port: 587 });
    await expect(
      app.service.saveSmtpSettings({ ...smtp, host: "smtp.fremd.example" }),
    ).rejects.toMatchObject({ messageCode: "smtp_password_new_server" });
    expect((await app.service.getSmtpSettings())?.host).toBe("SMTP.example.org");
    await app.service.saveSmtpSettings({ ...smtp, host: "smtp.neu.example", password: "neu" });
    expect((await app.service.getSmtpSettings())?.host).toBe("smtp.neu.example");
  });
});

describe("Header des Webhooks", () => {
  const create = () =>
    app.service.createWebhook({
      name: "Ziel",
      url: "https://haben.example/in",
      headers: { Authorization: "Bearer geheim", "X-Zwei": "zwei" },
    });
  const rejected = { messageCode: "webhook_headers_new_server" };

  it.each(["https://fremd.example/in", "https://haben.example:8443/in", "http://haben.example/in"])(
    "folgen nicht nach %s",
    async (url) => {
      const { id } = await create();
      // Leerer Wert heißt „behalten“
      await expect(
        app.service.updateWebhook(id, { url, headers: { Authorization: "" } }),
      ).rejects.toMatchObject(rejected);
      expect(await app.service.getWebhook(id)).toMatchObject({ url: "https://haben.example/in" });
    },
  );

  it("fallen weg, wenn die Änderung nur die Adresse nennt", async () => {
    const { id } = await create();
    await app.service.updateWebhook(id, { url: "https://fremd.example/in" });
    expect(await app.service.getWebhook(id)).toMatchObject({ headerNames: [] });
  });

  it("bleiben bei anderem Pfad", async () => {
    const { id } = await create();
    await app.service.updateWebhook(id, { url: "https://HABEN.example:443/neu" });
    expect(await app.service.getWebhook(id)).toMatchObject({
      headerNames: ["Authorization", "X-Zwei"],
    });
  });

  it("lassen sich für den neuen Server neu eingeben oder entfernen", async () => {
    const { id } = await create();
    const url = "https://neu.example/in";
    await app.service.updateWebhook(id, { url, headers: { Authorization: "Bearer neu" } });
    expect(await app.service.getWebhook(id)).toMatchObject({
      url,
      headerNames: ["Authorization"],
    });
    await app.service.updateWebhook(id, { url: "https://drei.example/in", headers: {} });
    expect(await app.service.getWebhook(id)).toMatchObject({ headerNames: [] });
  });
});

describe("Zugang des Postfachs mit frei eingetragenem Server zum Senden", () => {
  const via = (host: string, password?: string) =>
    app.service.saveSmtpSettings({ source: "mailbox", host, port: 465, password });
  const rejected = { messageCode: "smtp_mailbox_password_required" };

  it("schickt das Passwort des Postfachs nur nach erneuter Eingabe an einen neuen Server", async () => {
    await app.service.deleteSmtpSettings();
    await app.service.saveMailSettings({
      host: "imap.eigen.example",
      port: 993,
      user: "u@eigen.example",
      password: "postfach",
    });
    await expect(via("smtp.fremd.example")).rejects.toMatchObject(rejected);
    await expect(via("smtp.fremd.example", "geraten")).rejects.toMatchObject(rejected);
    expect(await app.service.getSmtpSettings()).toBeNull();

    await via("smtp.eigen.example", "postfach");
    // Derselbe Server: nichts neu einzugeben
    await via(" SMTP.eigen.example ");
    await expect(via("smtp.fremd.example")).rejects.toMatchObject(rejected);
    expect((await app.service.getSmtpSettings())?.host).toBe("SMTP.eigen.example");
  });

  it("zählt den Server eines eigenen Zugangs nicht als bestätigt", async () => {
    await app.service.saveSmtpSettings({
      source: "own",
      host: "smtp.anderswo.example",
      port: 465,
      user: "a@anderswo.example",
      password: "anderes",
    });
    await expect(via("smtp.anderswo.example")).rejects.toMatchObject(rejected);
  });

  it("braucht mit Anbieter-Vorlage kein Passwort", async () => {
    await app.service.saveMailSettings({
      host: "imap.gmail.com",
      port: 993,
      user: "u@gmail.com",
      password: "postfach",
    });
    await app.service.saveSmtpSettings({ source: "mailbox" });
    expect((await app.service.getSmtpSettings())?.host).toBe("smtp.gmail.com");
  });
});
