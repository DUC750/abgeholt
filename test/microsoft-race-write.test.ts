/**
 * Prüfung #85, Runde 2: Schreiben in den verschlüsselten Eintrag des Postfachs ist lesen, ändern, schreiben über
 * asynchrone Verschlüsselung. Ein Cipher mit Sperre hält eine Ver- oder Entschlüsselung an, damit ein zweiter
 * Vorgang genau dazwischen läuft. Nachgebauter Endpunkt von Microsoft, erfundene Werte.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApi } from "../src/server/api.ts";
import { openDb } from "../src/server/db/index.ts";
import { type Cipher, loadCipher } from "../src/server/secrets.ts";
import { createService } from "../src/server/service.ts";
import { testDir, until } from "./helpers.ts";

const CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const USER = "ich@outlook.com";

type Reply = Record<string, unknown>;

const granted = (access: string, refresh: string, expiresIn = 3600): Reply => ({
  token_type: "Bearer",
  expires_in: expiresIn,
  access_token: access,
  refresh_token: refresh,
});

/** Cipher, dessen nächste Ver- oder Entschlüsselung auf Wunsch wartet, bis der Test sie freigibt */
function heldCipher(inner: Cipher) {
  let held: { kind: "encrypt" | "decrypt"; reached: () => void; release: Promise<void> } | null =
    null;
  const wait = async (kind: "encrypt" | "decrypt") => {
    if (held?.kind !== kind) return;
    const current = held;
    held = null;
    current.reached();
    await current.release;
  };
  let decrypted = () => {};
  const cipher: Cipher = {
    async encrypt(value) {
      await wait("encrypt");
      return inner.encrypt(value);
    },
    async decrypt(ciphertext) {
      await wait("decrypt");
      const plain = await inner.decrypt(ciphertext);
      decrypted();
      return plain;
    },
  };
  /**
   * Erfüllt sich, sobald die nächste Entschlüsselung fertig ist und die Ereignisschleife einmal gedreht hat: Dann hat
   * der Aufrufer, der sie angestoßen hat, alles danach bis zum nächsten `await` getan (etwa sich in die Warteschlange
   * des Postfachs eingereiht). Das ist eine Reihenfolge, keine Zeit (#132).
   */
  const afterNextDecrypt = () =>
    new Promise<void>((resolve) => {
      decrypted = () => {
        decrypted = () => {};
        setTimeout(resolve, 0);
      };
    });
  /** Hält die nächste Ver- oder Entschlüsselung an; `reached` erfüllt sich, sobald sie wartet */
  const hold = (kind: "encrypt" | "decrypt") => {
    let reached = () => {};
    let release = () => {};
    const reachedPromise = new Promise<void>((r) => (reached = r));
    held = { kind, reached, release: new Promise<void>((r) => (release = r)) };
    return { reached: reachedPromise, release };
  };
  return { cipher, hold, afterNextDecrypt };
}

function fakeMicrosoft() {
  const calls: { url: string; body: URLSearchParams }[] = [];
  const tokenReplies: Reply[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = new URLSearchParams(String(init?.body ?? ""));
    calls.push({ url, body });
    const reply = (value: Reply) =>
      new Response(JSON.stringify(value), {
        status: value.error ? 400 : 200,
        headers: { "content-type": "application/json" },
      });
    if (url.endsWith("/devicecode")) {
      return reply({
        device_code: "dc-1",
        user_code: "ABCD-1234",
        verification_uri: "https://microsoft.com/devicelogin",
        expires_in: 900,
        interval: 0,
      });
    }
    return reply(tokenReplies.shift() ?? { error: "authorization_pending" });
  }) as typeof globalThis.fetch;
  return { fetch, calls, tokenReplies };
}

async function setup() {
  const t = await testDir("microsoft-race-write");
  const db = openDb(`${t.dir}/abgeholt.db`);
  const ms = fakeMicrosoft();
  const { cipher, hold, afterNextDecrypt } = heldCipher(await loadCipher(t.dir));
  const service = createService({
    db,
    dataDir: t.dir,
    recipes: new Map(),
    cipher,
    now: () => new Date("2026-12-05T10:00:00Z"),
    fetch: ms.fetch,
    testMailbox: async () => ({ messages: 1 }),
  });
  const api = createApi(service);
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await api.request(`http://localhost${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : null };
  };
  const status = async () => (await call("GET", "/settings/mail/microsoft")).json;
  const refreshTokensSent = () =>
    ms.calls
      .filter((c) => c.body.get("grant_type") === "refresh_token")
      .map((c) => c.body.get("refresh_token"));
  return {
    ms,
    call,
    status,
    hold,
    afterNextDecrypt,
    refreshTokensSent,
    async close() {
      await service.idle();
      db.$client.close();
      await t.cleanup();
    },
  };
}

describe("Mit Microsoft verbinden: gleichzeitiges Schreiben ins Postfach", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
  });
  afterEach(() => s.close());

  it("Postfach entfernt, während das Verbinden die Tokens gerade speichert: es kommt nicht wieder", async () => {
    await s.call("POST", "/settings/mail/microsoft", { user: USER, clientId: CLIENT_ID });
    // Microsoft bestätigt; das Speichern hält beim Verschlüsseln an
    const saving = s.hold("encrypt");
    s.ms.tokenReplies.push(granted("at-1", "rt-1"));
    await saving.reached;
    // Genau jetzt entfernt die Person das Postfach
    expect((await s.call("DELETE", "/settings/mail")).status).toBe(204);
    saving.release();
    await until(s.status, (st) => st.status !== "pending");
    await new Promise((r) => setTimeout(r, 50));
    expect((await s.call("GET", "/settings/mail")).json.data).toBeNull();
  });

  it("„Speichern“ (Ordner) während einer Erneuerung: der neue Refresh-Token ersetzt den alten und bleibt", async () => {
    // Verbunden, das Access-Token läuft gleich ab
    s.ms.tokenReplies.push(granted("at-1", "rt-1", 0));
    await s.call("POST", "/settings/mail/microsoft", { user: USER, clientId: CLIENT_ID });
    expect((await until(s.status, (st) => st.status !== "pending")).status).toBe("connected");
    // Die Person speichert einen anderen Ordner; das Lesen des Postfachs dafür hält an
    const reading = s.hold("decrypt");
    const save = s.call("PUT", "/settings/mail", {
      host: "outlook.office365.com",
      port: 993,
      user: USER,
      folder: "Codes",
    });
    await reading.reached;
    // Währenddessen erneuert ein Test das Access-Token; Microsoft schickt einen neuen Refresh-Token
    s.ms.tokenReplies.push(granted("at-2", "rt-2", 0));
    expect((await s.call("POST", "/settings/mail/test")).status).toBe(200);
    reading.release();
    expect((await save).status).toBe(200);
    // Die nächste Erneuerung muss mit dem neuen Refresh-Token laufen (Auftrag: der neue ersetzt den alten)
    s.ms.tokenReplies.push(granted("at-3", "rt-3"));
    await s.call("POST", "/settings/mail/test");
    expect(s.refreshTokensSent()).toEqual(["rt-1", "rt-2"]);
  });
  it("Speichern wartet hinter einer anderen Änderung, dann „Postfach entfernen“: entfernt bleibt entfernt", async () => {
    // Verbunden, das Access-Token läuft gleich ab
    s.ms.tokenReplies.push(granted("at-1", "rt-1", 0));
    await s.call("POST", "/settings/mail/microsoft", { user: USER, clientId: CLIENT_ID });
    expect((await until(s.status, (st) => st.status !== "pending")).status).toBe("connected");
    // Ein Test erneuert das Token; dessen Speichern hält beim Verschlüsseln an und belegt die Warteschlange
    const renewing = s.hold("encrypt");
    s.ms.tokenReplies.push(granted("at-2", "rt-2"));
    const test = s.call("POST", "/settings/mail/test");
    await renewing.reached;
    // Die Person wechselt zu Gmail und speichert (wartet in der Warteschlange) …
    const loaded = s.afterNextDecrypt();
    const save = s.call("PUT", "/settings/mail", {
      host: "imap.gmail.com",
      port: 993,
      user: "ich@gmail.example",
      password: "App-Passwort",
      folder: "INBOX",
    });
    await loaded;
    // … und entfernt danach das Postfach
    expect((await s.call("DELETE", "/settings/mail")).status).toBe(204);
    renewing.release();
    await test;
    await save;
    // Die letzte Handlung war „entfernen“: kein Postfach, kein Passwort in der Datenbank
    expect((await s.call("GET", "/settings/mail")).json.data).toBeNull();
  });
});
