import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bin,
  fake,
  flatpak,
  pause,
  read,
  realSleep,
  realVivaldi,
  root,
  running,
  setUp,
  skipWaiting,
  start,
  tearDown,
  workingBrowser,
} from "./browser-profile.harness.ts";

beforeEach(setUp);
afterEach(tearDown);

describe.skipIf(realVivaldi)("browser-profile.sh start", () => {
  it("ohne perl als Ersatz für setsid würde der Browser auf macOS nicht starten oder mit dem Terminal enden", async () => {
    fake("vivaldi", workingBrowser);
    const { code, output, group } = await start();
    expect(output).toContain("CDP: http://127.0.0.1:9231");
    expect(code).toBe(0);
    // Wie beim Schließen des Terminals; ist die Gruppe schon leer, meldet kill das
    try {
      process.kill(-group, "SIGHUP");
    } catch {}
    await pause(200);
    expect(running(Number(read("pid")))).toBe(true);
  });

  it("ohne den setsid-Zweig würde der native Browser unter Linux nicht mehr wie bisher über setsid starten", async () => {
    fake("setsid", 'echo "$*" >"$ROOT/setsid"; exec "$@"');
    fake("vivaldi", workingBrowser);
    expect((await start()).code).toBe(0);
    expect(read("setsid")).toContain(
      `${join(bin, "vivaldi")} --remote-debugging-address=127.0.0.1`,
    );
    expect(read("args")).toContain("--remote-debugging-port=9231");
  });

  it("ohne „flatpak run --branch=stable“ würde der Flatpak-Browser nicht mehr wie bisher starten", async () => {
    fake("setsid", 'exec "$@"');
    flatpak(workingBrowser);
    expect((await start()).code).toBe(0);
    expect(read("args")).toMatch(
      /^run --branch=stable com\.vivaldi\.Vivaldi --remote-debugging-address=127\.0\.0\.1 /,
    );
  });

  it("ohne die Prüfung auf curl würde nur „Port nicht geöffnet“ gemeldet statt des fehlenden Befehls", async () => {
    rmSync(join(bin, "curl"));
    skipWaiting();
    fake("vivaldi", workingBrowser);
    const { code, output } = await start();
    expect(code).toBe(1);
    expect(output).toContain("curl fehlt");
    // Und ohne curl wird gar nicht erst ein Browser gestartet
    expect(existsSync(join(root, "pid"))).toBe(false);
  });

  it("ohne die Fehlerausgabe im Log würde ein fehlender Befehl ungenannt bleiben", async () => {
    rmSync(join(bin, "perl"));
    fake("vivaldi", workingBrowser);
    const { code, output } = await start();
    expect(code).toBe(1);
    // Aus dem Log, nicht nur nebenbei im Terminal
    expect(output).toMatch(/Ausgabe des Browsers[\s\S]*perl.*not found/);
  });

  it("ohne die Ausgabe auch nach Exit 0 würde bei geschlossenem Port der Grund fehlen", async () => {
    skipWaiting();
    fake("vivaldi", 'echo "Opening in existing browser session."');
    const { code, output } = await start();
    expect(code).toBe(1);
    expect(output).toContain("nicht geöffnet");
    expect(output).toContain("Opening in existing browser session.");
  });

  it("ohne eigene Datei je Start würde ein zweiter Start Zeilen eines noch laufenden Browsers zeigen", async () => {
    skipWaiting();
    fake("curl", "exit 1");
    // Läuft weiter, ohne den Port zu öffnen: das Skript gibt auf, sein Log bleibt
    fake(
      "vivaldi",
      `echo $$ >"$ROOT/pid"; while :; do echo "Zeile vom laufenden Browser"; ${realSleep} 0.05; done`,
    );
    expect((await start()).code).toBe(1);
    await pause(300);

    // Wie Chrome, wenn dasselbe Profil schon offen ist: übergibt und endet ohne Fehler. Das Skript
    // wartet echt, bis die Zeile im Log steht; sonst wären unter Last alle Runden vorher vorbei
    fake("sleep", `[ -e "$ROOT/said" ] || exec ${realSleep} 0.1`);
    fake(
      "vivaldi",
      `echo "Opening in existing browser session."; : >"$ROOT/said"; ${realSleep} 0.3`,
    );
    const { code, output } = await start({ port: "9232" });
    expect(code).toBe(1);
    expect(output).toContain("Opening in existing browser session.");
    expect(output).not.toContain("Zeile vom laufenden Browser");
  });

  const logs = (state = join(root, "home/.local/state")) => {
    const folder = join(state, "abgeholt");
    return existsSync(folder) ? readdirSync(folder).map((file) => join(folder, file)) : [];
  };
  const mode = (path: string) => statSync(path).mode & 0o777;
  const failingBrowser = "echo kaputt >&2; exit 5";

  it("ohne rm nach dem Erfolg würde jedes Log liegen bleiben", async () => {
    fake("vivaldi", `echo "Zeile beim Start"; ${workingBrowser}`);
    expect((await start()).code).toBe(0);
    expect(logs()).toEqual([]);
  });

  it("ohne das Behalten nach einem Fehlstart würde der genannte Pfad ins Leere führen", async () => {
    fake("vivaldi", failingBrowser);
    const { output } = await start();
    expect(logs()).toHaveLength(1);
    expect(output).toContain(logs()[0]);
  });

  it("ohne die Vorgabe ~/.local/state würde das Log ohne XDG_STATE_HOME nicht im Ordner des Nutzers liegen", async () => {
    fake("vivaldi", failingBrowser);
    await start();
    expect(logs()).toHaveLength(1);
    expect(readdirSync(join(root, "tmp"))).toEqual([]);
  });

  it("ohne Rücksicht auf XDG_STATE_HOME würde das Log am falschen Ort liegen", async () => {
    fake("vivaldi", failingBrowser);
    await start({ env: { XDG_STATE_HOME: join(root, "state") } });
    expect(logs(join(root, "state"))).toHaveLength(1);
    expect(logs()).toEqual([]);
  });

  it("ohne chmod 700 würde ein vorhandener Log-Ordner für andere lesbar bleiben", async () => {
    const folder = join(root, "home/.local/state/abgeholt");
    mkdirSync(folder, { recursive: true });
    chmodSync(folder, 0o755);
    fake("vivaldi", failingBrowser);
    await start();
    expect(mode(folder)).toBe(0o700);
  });

  it("ohne Prüfung auf ein leeres Log stünde nach einem stummen Abbruch eine Überschrift ohne Ausgabe da", async () => {
    fake("vivaldi", "exit 3");
    const { code, output } = await start();
    expect(code).toBe(1);
    expect(output).toContain("Exit-Code 3");
    expect(output).not.toContain("Ausgabe des Browsers");
  });

  it("ohne Begrenzung auf die letzten 20 Zeilen würde die ganze Ausgabe ins Terminal gehen", async () => {
    fake("vivaldi", 'i=1; while [ $i -le 30 ]; do echo "Zeile $i."; i=$((i + 1)); done; exit 1');
    const { output } = await start();
    expect(output).toContain("Zeile 11.");
    expect(output).toContain("Zeile 30.");
    expect(output).not.toContain("Zeile 10.");
  });

  it("ohne exec vor setsid würde ein Browser, der ohne Fehler übergibt, ein zweites Mal über perl starten", async () => {
    skipWaiting();
    fake("setsid", 'exec "$@"');
    fake("vivaldi", 'echo x >>"$ROOT/starts"; exit 0');
    expect((await start()).code).toBe(1);
    // Unter Last läuft der Browser erst nach dem Ende des Skripts; ohne exec folgt der zweite Start
    // kurz darauf
    for (let i = 0; i < 100 && !existsSync(join(root, "starts")); i++) await pause(100);
    await pause(500);
    expect(read("starts")).toBe("x");
  });

  it("ohne Weitergabe der Argumente durch perl würde der Browser auf macOS ohne Debug-Port und Profil starten", async () => {
    fake("vivaldi", workingBrowser);
    expect((await start()).code).toBe(0);
    expect(read("args")).toContain("--remote-debugging-port=9231");
    expect(read("args")).toContain(`--user-data-dir=${join(root, "home")}`);
  });

  it("ohne die Meldung von perl, wenn exec scheitert, würde ein nicht startbarer Browser als fehlerfrei beendet gelten", async () => {
    skipWaiting();
    writeFileSync(join(bin, "vivaldi"), "#!/gibt/es/nicht\n");
    chmodSync(join(bin, "vivaldi"), 0o755);
    const { code, output } = await start();
    expect(code).toBe(1);
    expect(output).toContain("Exit-Code");
    expect(output).toContain(`${join(bin, "vivaldi")}: `);
  });
});

describe("browser-profile.sh status", () => {
  it("ohne die Prüfung auf curl würde status „Kein Browser“ melden statt des fehlenden Befehls", async () => {
    rmSync(join(bin, "curl"));
    const { code, output } = await start({ command: "status" });
    expect(code).toBe(1);
    expect(output).toContain("curl fehlt");
    expect(output).not.toContain("Kein Browser");
  });

  it("ohne den Filter für Steuerzeichen gäbe status die Zeile vom Port unverändert aus", async () => {
    // Härtung: auch die Antwort am Port ist fremde Ausgabe
    fake("curl", `printf '"Browser": "Chrome/1\\033[2J\\302\\2332J\\177.0",\\n'`);
    const { code, output } = await start({ command: "status" });
    expect(code).toBe(0);
    expect(output).toContain('"Browser": "Chrome/1[2J2J.0",\n');
    expect(output).toContain("CDP: http://127.0.0.1:9231");
  });
});

// Warten und Abbruch, in jeder Shell; dazu der Start als Flatpak
describe.skipIf(realVivaldi)("browser-profile.sh start, Warten und Flatpak", () => {
  // Zählt die Warterunden des Skripts und wartet echt, aber kürzer
  beforeEach(() => fake("sleep", `echo x >>"$ROOT/sleeps"; exec ${realSleep} 0.1`));

  // Ein Starter, der mit Exit 0 endet und den eigentlichen Browser im Hintergrund weiterreicht, der
  // den Port erst etwas später öffnet (wie ein Browser, der an eine laufende Instanz übergibt)
  const handover = `${realSleep} 30 & echo $! >"$ROOT/pid"; (${realSleep} 1; : >"$ROOT/open") & exit 0`;

  const shells = ["/bin/sh", "/bin/dash", "/bin/bash"].filter((shell) => existsSync(shell));

  it.each(shells)(
    "%s: ohne Weiterwarten nach Exit 0 meldete das Skript einen Starter, der weiterreicht, als gescheitert",
    async (shell) => {
      fake("vivaldi", handover);
      const { code, output } = await start({ shell });
      expect(output).toContain("CDP: http://127.0.0.1:9231");
      expect(code).toBe(0);
    },
  );

  it.each(shells)(
    "%s: ohne Abbruch nach Exit≠0 würde das Skript alle 40 Warterunden abwarten",
    async (shell) => {
      fake("vivaldi", "echo kaputt >&2; exit 5");
      const { code, output } = await start({ shell });
      expect(code).toBe(1);
      expect(output).toContain("Exit-Code 5");
      expect(output).toContain("kaputt");
      // Höchstens ein paar Runden, bis der Abbruch bemerkt ist, nicht alle 40
      expect(read("sleeps").split("\n").length).toBeLessThan(10);
    },
  );

  it("ohne setsid vor Flatpak liefe der Flatpak-Browser in der Terminal-Sitzung", async () => {
    fake("setsid", 'echo "$*" >"$ROOT/setsid"; exec "$@"');
    flatpak(workingBrowser);
    expect((await start()).code).toBe(0);
    expect(read("setsid")).toMatch(/^flatpak run --branch=stable com\.vivaldi\.Vivaldi /);
  });

  it("ohne Umleitung in die Log-Datei fehlte beim Flatpak-Browser der Grund", async () => {
    fake("setsid", 'exec "$@"');
    flatpak('echo "bwrap: kein Zugriff" >&2; exit 1');
    const { code, output } = await start();
    expect(code).toBe(1);
    expect(output).toContain("Exit-Code 1");
    expect(output).toContain("bwrap: kein Zugriff");
  });
});
