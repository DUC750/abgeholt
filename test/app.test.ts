/**
 * Abgeholt als App auf dem Rechner: Zeitplan, Desktop-Meldungen, Installationsorte, Datenordner, Browser-Erkennung
 * und die eingebettete Oberfläche (scripts/app.ts).
 */
import { chmod, copyFile, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { browserCandidates } from "../src/recipe/find-browser.ts";
import { recipesFromModules } from "../src/recipe/loader.ts";
import { createApp } from "../src/server/app.ts";
import { openDb } from "../src/server/db/index.ts";
import {
  installTarget,
  launchAgent,
  replaceFile,
  stopArgs,
  systemdUnit,
} from "../src/server/install.ts";
import { notificationCommand } from "../src/server/notify.ts";
import { appDataDir } from "../src/server/paths.ts";
import { loadCipher } from "../src/server/secrets.ts";
import { dueSince } from "../src/server/service/schedule.ts";
import { createService } from "../src/server/service.ts";
import { testDir } from "./helpers.ts";
import { insertInvoices } from "./invoice-rows.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
});

describe("Zeitplan „Automatisch abrufen“", () => {
  it("fällig ist der letzte geplante Zeitpunkt bis jetzt, heute oder gestern", () => {
    const morning = new Date(2026, 11, 1, 6, 0);
    const noon = new Date(2026, 11, 1, 12, 0);
    expect(dueSince("07:00", noon)).toEqual(new Date(2026, 11, 1, 7, 0));
    expect(dueSince("07:00", morning)).toEqual(new Date(2026, 10, 30, 7, 0));
  });

  it("startet einmal je Tag und holt einen verpassten Abruf nach", async () => {
    const t = await testDir("zeitplan");
    const db = openDb(join(t.dir, "abgeholt.db"));
    cleanups.push(async () => {
      db.$client.close();
      await t.cleanup();
    });
    let now = new Date(2026, 11, 1, 12, 0);
    const service = createService({
      db,
      dataDir: t.dir,
      recipes: new Map(),
      cipher: await loadCipher(t.dir),
      now: () => now,
    });
    expect(await service.runScheduleIfDue()).toBe(false);
    await service.saveSchedule({ enabled: true, time: "07:00" });
    // Heute um 7 war der Rechner aus: jetzt nachholen, danach nicht noch einmal
    expect(await service.runScheduleIfDue()).toBe(true);
    await service.idle();
    expect(await service.runScheduleIfDue()).toBe(false);
    now = new Date(2026, 11, 2, 7, 1);
    expect(await service.runScheduleIfDue()).toBe(true);
    await service.idle();
    expect((await service.getSchedule()).lastRun).toBe(now.toISOString());
  });
});

describe("Desktop-Meldung", () => {
  // Titel und Text können aus Portalen kommen und stehen nie im Skripttext (GHSA-qmj7-3p39-x7vm)
  const evil = 'x\\" & (do shell script "touch /tmp/abgeholt-probe") & "’; Remove-Item C:\\ ‘';

  it("nutzt die Bordmittel je System", () => {
    expect(notificationCommand("Abgeholt: Amazon", "Code nötig", "linux")).toEqual([
      "notify-send",
      ["--app-name=Abgeholt", "--", "Abgeholt: Amazon", "Code nötig"],
    ]);
  });

  it("macOS: Titel und Text nur als Argumente, nie im AppleScript", () => {
    const [mac, macArgs, env] = notificationCommand(`Ti"tel ${evil}`, evil, "darwin");
    expect(mac).toBe("osascript");
    expect(env).toBeUndefined();
    expect(macArgs.slice(-3)).toEqual(["abgeholt", `Ti"tel ${evil}`, evil]);
    const scriptLines = macArgs.slice(0, -3).filter((_, i) => i % 2 === 1);
    expect(
      macArgs
        .slice(0, -3)
        .filter((_, i) => i % 2 === 0)
        .every((a) => a === "-e"),
    ).toBe(true);
    expect(scriptLines.join("\n")).not.toContain("do shell script");
    expect(scriptLines.join("\n")).not.toContain("Ti");
  });

  it("Windows: Titel und Text nur als Umgebungsvariablen, nie im PowerShell-Skript", () => {
    const [win, winArgs, env] = notificationCommand("Bob’s Konto", `Bob's ${evil}`, "win32");
    expect(win).toBe("powershell");
    expect(winArgs.join(" ")).not.toContain("Bob");
    expect(winArgs.join(" ")).not.toContain("Remove-Item");
    expect(env).toEqual({
      ABGEHOLT_NOTIFY_TITLE: "Bob’s Konto",
      ABGEHOLT_NOTIFY_TEXT: `Bob's ${evil}`,
    });
  });
});

describe("Installieren und Datenordner", () => {
  it("legt die Datei und den Autostart dorthin, wo das System sie erwartet", () => {
    const linux = installTarget("linux", {}, "/home/a");
    expect(linux.file).toBe("/home/a/.local/bin/abgeholt");
    expect(linux.autostart).toBe("/home/a/.config/systemd/user/abgeholt.service");
    const windows = installTarget("win32", { LOCALAPPDATA: "C:\\L" }, "C:\\U");
    expect(windows.file).toContain("abgeholt.exe");
    // Eine .lnk-Verknüpfung, denn sie startet `abgeholt open`; eine .url kennt keine Argumente
    expect(windows.startMenu).toMatch(/Abgeholt\.lnk$/);
    expect(systemdUnit("/home/a/.local/bin/abgeholt")).toContain(
      'ExecStart="/home/a/.local/bin/abgeholt" --background',
    );
    expect(launchAgent("/x/abgeholt")).toContain("<string>--background</string>");
  });

  // `abgeholt uninstall` läuft selbst als abgeholt.exe und darf sich nicht mit beenden
  it("beendet unter Windows andere laufende Versionen, nicht den eigenen Prozess", () => {
    expect(stopArgs(4711)).toEqual(["/f", "/im", "abgeholt.exe", "/fi", "PID ne 4711"]);
  });

  it.skipIf(process.platform !== "linux")(
    "ersetzt beim Update auch eine laufende Datei; dieselbe Datei über einen Symlink bleibt",
    async () => {
      const t = await testDir("ersetzen");
      const target = join(t.dir, "bin", "abgeholt");
      await mkdir(dirname(target), { recursive: true });
      // Eine laufende „alte Version“: ein kopiertes sleep, das noch läuft
      await copyFile("/bin/sleep", target);
      await chmod(target, 0o755);
      const oldVersion = Bun.spawn([target, "5"]);
      const newFile = join(t.dir, "neu");
      await writeFile(newFile, "neue Version");
      try {
        expect(await replaceFile(newFile, target)).toBe(true);
        expect(await readFile(target, "utf8")).toBe("neue Version");
        await symlink(dirname(target), join(t.dir, "verweis"));
        expect(await replaceFile(join(t.dir, "verweis", "abgeholt"), target)).toBe(false);
        expect(await readFile(target, "utf8")).toBe("neue Version");
      } finally {
        oldVersion.kill();
        await t.cleanup();
      }
    },
  );

  it("speichert die Daten im Ordner des Systems", () => {
    expect(appDataDir({}, "linux", "/home/a")).toBe("/home/a/.local/share/abgeholt");
    expect(appDataDir({ XDG_DATA_HOME: "/d" }, "linux", "/home/a")).toBe("/d/abgeholt");
    expect(appDataDir({}, "darwin", "/Users/a")).toBe(
      "/Users/a/Library/Application Support/Abgeholt",
    );
  });

  it("sucht installierte Browser auf jedem System", () => {
    expect(browserCandidates("linux")).toContain("/usr/bin/google-chrome-stable");
    expect(
      browserCandidates("win32", { PROGRAMFILES: "C:\\P" }).some((p) => p.endsWith("msedge.exe")),
    ).toBe(true);
    expect(browserCandidates("darwin")[0]).toContain("Google Chrome.app");
  });
});

describe("Eingebettete Rezepte und Oberfläche", () => {
  it("prüft eingebaute Rezepte wie solche aus dem Ordner", () => {
    const { recipes, errors } = recipesFromModules([
      { id: "kaputt", mod: { default: { id: "anders" } }, readme: null },
    ]);
    expect(recipes.size).toBe(0);
    expect(errors[0]?.id).toBe("kaputt");
  });

  it("liefert die Oberfläche aus den eingebetteten Dateien, unbekannte Pfade als index.html", async () => {
    const t = await testDir("eingebettet");
    await writeFile(join(t.dir, "index.html"), "<title>Abgeholt</title>");
    await writeFile(join(t.dir, "a.js"), "console.log(1)");
    const app = await createApp({
      dataDir: join(t.dir, "daten"),
      recipesDir: "",
      recipes: { recipes: new Map(), errors: [] },
      uiFiles: new Map([
        ["/index.html", join(t.dir, "index.html")],
        ["/assets/a.js", join(t.dir, "a.js")],
      ]),
      deliveryIntervalMs: 0,
    });
    cleanups.push(async () => {
      await app.close();
      await t.cleanup();
    });
    const fetchPath = (path: string) =>
      app.app.request(`http://localhost${path}`, { headers: { host: "localhost" } });
    expect(await (await fetchPath("/")).text()).toContain("Abgeholt");
    expect(await (await fetchPath("/irgendwo")).text()).toContain("Abgeholt");
    const js = await fetchPath("/assets/a.js");
    expect(js.headers.get("cache-control")).toContain("immutable");
    // Eine Datei einer alten Version ist weg und darf nicht als index.html für immer im Cache landen
    const gone = await fetchPath("/assets/alt-123.js");
    expect(gone.status).toBe(404);
    expect(gone.headers.get("cache-control") ?? "").not.toContain("immutable");
    // Keine fremde Seite darf Abgeholt einbetten; die eigene Vorschau der Belege bleibt möglich
    for (const path of ["/", "/irgendwo", "/assets/a.js", "/api/v1/recipes", "/api/nichts"]) {
      const headers = (await fetchPath(path)).headers;
      expect(headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
      expect(headers.get("x-frame-options")).toBe("SAMEORIGIN");
    }
    expect((await fetchPath("/api/v1/nichts")).status).toBe(404);
  });

  it("liefert aus dem Ordner für eine fehlende Datei unter /assets/ 404", async () => {
    const t = await testDir("ordner");
    await mkdir(join(t.dir, "ui"));
    await writeFile(join(t.dir, "ui", "index.html"), "<title>Abgeholt</title>");
    const app = await createApp({
      dataDir: join(t.dir, "daten"),
      recipesDir: "",
      recipes: { recipes: new Map(), errors: [] },
      uiDir: join(t.dir, "ui"),
      deliveryIntervalMs: 0,
    });
    cleanups.push(async () => {
      await app.close();
      await t.cleanup();
    });
    const fetchPath = (path: string) =>
      app.app.request(`http://localhost${path}`, { headers: { host: "localhost" } });
    expect(await (await fetchPath("/irgendwo")).text()).toContain("Abgeholt");
    expect((await fetchPath("/assets/alt-123.js")).status).toBe(404);
  });
});

// Neben dem Einbett-Verbot muss die Sandbox der XML-Belege bleiben, sonst liefe XHTML-Skript aus einem Beleg
describe("Antworten mit eigener Richtlinie", () => {
  it("behält beim XML-Beleg die Sandbox zusätzlich zum Einbett-Verbot", async () => {
    const t = await testDir("xml-richtlinie");
    const app = await createApp({
      dataDir: t.dir,
      recipesDir: "",
      recipes: { recipes: new Map(), errors: [] },
      deliveryIntervalMs: 0,
    });
    cleanups.push(async () => {
      await app.close();
      await t.cleanup();
    });
    await writeFile(join(t.dir, "beleg.xml"), "<Invoice/>");
    insertInvoices(t.dir, [{ id: "x", date: "2026-01-01", kind: "xml", path: "beleg.xml" }]);
    const response = await app.app.request("http://localhost/api/v1/invoices/x/file", {
      headers: { host: "localhost" },
    });
    expect(response.status).toBe(200);
    const policy = response.headers.get("content-security-policy");
    expect(policy).toContain("sandbox; default-src 'none'");
    expect(policy).toContain("frame-ancestors 'self'");
  });
});
