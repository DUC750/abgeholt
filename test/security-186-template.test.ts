/**
 * Angriffstests (#65): Vorlagen, Verweis, Argumente, Umgebung, Ausgabe und JSON-Ausgabe einer Zugangsdaten-Quelle.
 * Jeder Test führt den Angriff so aus, wie er über Vorlage, Verweis oder Programmausgabe käme, und erwartet die
 * Abwehr; alle Tests sind auf dem geprüften Stand grün.
 */
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type CredentialSourceTemplate,
  credentialRefProblem,
  loadCredentialSources,
  parseCredentialSourceTemplate,
} from "../src/server/credential-sources.ts";
import { resolveCredentialSource } from "../src/server/service/credential-sources.ts";
import { testDir } from "./helpers.ts";

const SECRETS = ["SECRET-USER-X", "SECRET-PASS-X", "SECRET-TOTP-X"];

function expectNoSecret(value: unknown) {
  const text = [
    String(value),
    JSON.stringify(value),
    (value as { stack?: string })?.stack ?? "",
  ].join("\n");
  for (const secret of SECRETS) expect(text).not.toContain(secret);
}

async function fakeBin(dir: string, name: string, body: string) {
  const folder = join(dir, "bin");
  await mkdir(folder, { recursive: true });
  const file = join(folder, name);
  await writeFile(file, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
  await chmod(file, 0o755);
  return folder;
}

const base = (extra: Record<string, unknown> = {}) => ({
  name: "Beispiel",
  command: ["bw", "get", "item", "{{ref}}"],
  fields: { username: "login.username", password: "login.password" },
  ...extra,
});

const parse = (value: unknown, id = "beispiel") =>
  parseCredentialSourceTemplate(id, JSON.stringify(value), null);

const valid = () => parse(base());

const envFor = (bin: string, extra: Record<string, string | undefined> = {}) => ({
  PATH: `${bin}:/usr/bin:/bin`,
  HOME: "/tmp/abgeholt-test-home",
  BW_SESSION: "sitzung",
  SECRET_ENV: "darf-nicht-raus",
  ABGEHOLT_DATA: "/geheim",
  NODE_OPTIONS: "--inspect",
  ...extra,
});

describe("Zugangsdaten-Vorlage: Programm, Platzhalter, Pfade, Umgebung", () => {
  it("weist jedes Programm außerhalb der festen Liste ab", () => {
    for (const program of [
      "sh",
      "bash",
      "node",
      "bun",
      "env",
      "python",
      "/usr/bin/bw",
      "/bin/sh",
      "bw ",
      " bw",
      "bw\n",
      "BW",
      "bw.exe",
      "bw;rm",
      "bw\u0000",
    ]) {
      expect(() => parse(base({ command: [program, "{{ref}}"] })), program).toThrow(
        /Programm nicht erlaubt/,
      );
    }
  });

  it("weist Platzhalter außer einem eigenen Argument {{ref}} ab", () => {
    for (const command of [
      ["bw", "get", "item"],
      ["bw", "get", "item", "{{ref}}", "{{ref}}"],
      ["bw", "get", "item", "{{ref}}", "--domain", "{{domain}}"],
      ["bw", "get", "item", "--id={{ref}}", "{{ref}}"],
      ["bw", "get", "item", "{{ref}}", "x{{ref}}"],
      ["bw", "get", "item", "{{ref}}", "{{ref}}x"],
      ["bw", "get", "item", "{{ref}}", "{{"],
      ["bw", "get", "item", "{{ref}}", "}}"],
    ]) {
      expect(() => parse(base({ command })), JSON.stringify(command)).toThrow();
    }
    expect(valid().command).toEqual(["bw", "get", "item", "{{ref}}"]);
  });

  it("weist erfundene Schlüssel und Prototyp-Felder ab, ohne Prototyp zu verändern", () => {
    for (const extra of [
      { script: "rm -rf /" },
      { shell: true },
      { cwd: "/" },
      { executable: "sh" },
      { args: ["x"] },
      { fields: { username: "a", password: "b", extra: "c" } },
    ]) {
      expect(() => parse(base(extra)), JSON.stringify(extra)).toThrow();
    }
    const polluted = JSON.parse(
      '{"name":"X","command":["bw","{{ref}}"],"fields":{"username":"a","password":"b"},"__proto__":{"polluted":true}}',
    );
    expect(() => parse(polluted)).toThrow();
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it("weist unsichere JSON-Pfade und Umgebungsvariablennamen ab", () => {
    for (const path of [
      "__proto__.username",
      "login.__proto__.username",
      "constructor.prototype.username",
      "prototype.username",
      "a..b",
      ".a",
      "a.",
      "a/b",
      "a b",
      "a[0]",
      "x".repeat(201),
    ]) {
      expect(
        () => parse(base({ fields: { username: path, password: "login.password" } })),
        path,
      ).toThrow();
      expect(() => parse(base({ success: path })), path).toThrow();
    }
    for (const env of [
      ["bw_session"],
      ["BW_SESSION", "BW_SESSION"],
      ["MW_SESSION", "MW_SESSION"],
      ["PATH=evil"],
      ["__proto__"],
      ["BW-SESSION"],
      ["1X"],
      ["BW SESSION"],
    ]) {
      expect(() => parse(base({ env })), JSON.stringify(env)).toThrow();
    }
    expect(parse(base({ env: ["BW_SESSION", "OTHER_KEY1"] })).env).toEqual([
      "BW_SESSION",
      "OTHER_KEY1",
    ]);
  });

  it("lädt eine fehlerhafte Vorlage mit unerlaubtem Programm nicht", async () => {
    const t = await testDir("security-186-vorlage");
    try {
      const sourceDir = join(t.dir, "credential-sources");
      await mkdir(join(sourceDir, "boese"), { recursive: true });
      await writeFile(
        join(sourceDir, "boese", "source.json"),
        JSON.stringify(base({ command: ["sh", "-c", "touch /tmp/nie"] })),
      );
      const loaded = await loadCredentialSources(sourceDir);
      expect(loaded.templates).toEqual([]);
      expect(loaded.errors).toHaveLength(1);
      expect(loaded.errors[0]?.id).toBe("boese");
      expect(loaded.errors[0]?.message).toContain("Programm nicht erlaubt");
    } finally {
      await t.cleanup();
    }
  });

  it("prüft auch zur Laufzeit noch einmal, dass das erste Program der festen Liste angehört", async () => {
    const t = await testDir("security-186-laufzeit");
    try {
      const marker = join(t.dir, "sh-gelaufen");
      const bin = await fakeBin(t.dir, "bw", 'console.log("{}");');
      const evil: CredentialSourceTemplate = {
        ...valid(),
        command: ["sh", "-c", `touch ${JSON.stringify(marker)}`],
      };
      const error = await resolveCredentialSource(evil, "example.com", {
        env: envFor(bin),
      }).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ messageCode: "credential_source_failed" });
      expect(await Bun.file(marker).exists()).toBe(false);
    } finally {
      await t.cleanup();
    }
  });
});

describe("Verweis: Argument-Injection und Sonderzeichen", () => {
  it("weist Verweise mit Optionen, Leerraum, Pfaden, Shell-Zeichen, Steuerzeichen und Unicode ab", () => {
    for (const ref of [
      "",
      "-",
      "-dom",
      "--version",
      "--domain=evil",
      "dom\n",
      "dom\r\n",
      "dom\t",
      " dom",
      "dom ",
      "dom\u0000",
      "dom%00",
      "dom mit leer",
      "dom/path",
      "dom\\path",
      "../etc",
      "dom;rm -rf /",
      "dom&&id",
      "dom|id",
      "$(id)",
      "`id`",
      "dom'quote",
      'dom"quote',
      "{{ref}}",
      "@file",
      "a=b",
      "döm",
      "ｂｗ",
      "a\u2028b",
      "a\u2029b",
      "a".repeat(201),
    ]) {
      expect(credentialRefProblem(ref), JSON.stringify(ref)).not.toBeNull();
    }
    for (const ref of ["example.com", "Eintrag:123", "a_b.c-d:e", "A1", "a".repeat(200)]) {
      expect(credentialRefProblem(ref), ref).toBeNull();
    }
  });

  it("startet das Programm bei ungültigem Verweis gar nicht", async () => {
    const t = await testDir("security-186-ref");
    try {
      const marker = join(t.dir, "gestartet");
      const bin = await fakeBin(
        t.dir,
        "bw",
        `await Bun.write(${JSON.stringify(marker)}, "x"); console.log("{}");`,
      );
      for (const ref of ["-dom", "--version", "a;b", "a b", "a\n"]) {
        const error = await resolveCredentialSource(valid(), ref, { env: envFor(bin) }).catch(
          (caught: unknown) => caught,
        );
        expect(error, ref).toMatchObject({ messageCode: "credential_ref_invalid" });
      }
      expect(await Bun.file(marker).exists()).toBe(false);
    } finally {
      await t.cleanup();
    }
  });
});

describe("Programmstart: Argumente wörtlich, keine Shell, schmale Umgebung", () => {
  let t: { dir: string; cleanup: () => Promise<void> };
  beforeEach(async () => {
    t = await testDir("security-186-start");
  });
  afterEach(async () => {
    await t.cleanup();
  });

  it("reicht Argumente und Verweis wörtlich weiter und führt keine Shell-Zeichen aus", async () => {
    const argsFile = join(t.dir, "args.json");
    const markers = ["shell1", "shell2", "shell3", "shell4"].map((name) => join(t.dir, name));
    const bin = await fakeBin(
      t.dir,
      "bw",
      `
        await Bun.write(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));
        console.log(JSON.stringify({ login: { username: "u", password: "p" } }));
      `,
    );
    const command = [
      "bw",
      "get",
      "item",
      `$(touch ${markers[0]})`,
      `; touch ${markers[1]}`,
      `\`touch ${markers[2]}\``,
      `x && touch ${markers[3]}`,
      "{{ref}}",
    ];
    const template = parse(base({ command }));
    const resolved = await resolveCredentialSource(template, "Eintrag:123", {
      env: envFor(bin),
    });
    expect(resolved).toEqual({ username: "u", password: "p" });
    expect(JSON.parse(await readFile(argsFile, "utf8"))).toEqual([
      "get",
      "item",
      `$(touch ${markers[0]})`,
      `; touch ${markers[1]}`,
      `\`touch ${markers[2]}\``,
      `x && touch ${markers[3]}`,
      "Eintrag:123",
    ]);
    for (const marker of markers) expect(await Bun.file(marker).exists()).toBe(false);
  });

  it("gibt ohne env-Liste nur PATH und HOME weiter; mit Liste genau die deklarierten Variablen", async () => {
    const envFile = join(t.dir, "env.json");
    const bin = await fakeBin(
      t.dir,
      "bw",
      `
        await Bun.write(${JSON.stringify(envFile)}, JSON.stringify(Object.fromEntries(Object.entries(process.env).sort())));
        console.log(JSON.stringify({ login: { username: "u", password: "p" } }));
      `,
    );
    await resolveCredentialSource(valid(), "example.com", {
      env: envFor(bin, { BW_SESSION: "sitzung" }),
    });
    const withoutList = JSON.parse(await readFile(envFile, "utf8")) as Record<string, string>;
    expect(Object.keys(withoutList).sort()).toEqual(["HOME", "PATH"]);
    expect(JSON.stringify(withoutList)).not.toContain("sitzung");
    expect(JSON.stringify(withoutList)).not.toContain("darf-nicht-raus");

    const withList = parse(base({ env: ["BW_SESSION"] }));
    await resolveCredentialSource(withList, "example.com", {
      env: envFor(bin, { BW_SESSION: "sitzung" }),
    });
    const listed = JSON.parse(await readFile(envFile, "utf8")) as Record<string, string>;
    expect(Object.keys(listed).sort()).toEqual(["BW_SESSION", "HOME", "PATH"]);
    expect(listed.BW_SESSION).toBe("sitzung");
    expect(JSON.stringify(listed)).not.toContain("darf-nicht-raus");
    expect(JSON.stringify(listed)).not.toContain("/geheim");

    // Deklariert, aber in der Umgebung nicht vorhanden: Variable erscheint nicht, auch nicht leer
    await resolveCredentialSource(withList, "example.com", {
      env: envFor(bin, { BW_SESSION: undefined }),
    });
    expect(Object.keys(JSON.parse(await readFile(envFile, "utf8")) as object).sort()).toEqual([
      "HOME",
      "PATH",
    ]);
  });
});

describe("Ausgabe: Größe, Zeitlimit, Fehler ohne Zugangsdaten", () => {
  let t: { dir: string; cleanup: () => Promise<void> };
  beforeEach(async () => {
    t = await testDir("security-186-ausgabe");
  });
  afterEach(async () => {
    await t.cleanup();
  });

  it("weist riesige Standardausgabe und riesige Fehlerausgabe ab, ohne Werte zu nennen", async () => {
    const binOut = await fakeBin(
      t.dir,
      "bw",
      `process.stdout.write("SECRET-USER-X".repeat(2000));`,
    );
    const outFail = await resolveCredentialSource(valid(), "example.com", {
      env: envFor(binOut),
      maxOutputBytes: 200,
    }).catch((caught: unknown) => caught);
    expect(outFail).toMatchObject({ messageCode: "credential_source_output_limit" });
    expectNoSecret(outFail);

    const binErr = await fakeBin(
      t.dir,
      "bw",
      `process.stderr.write("SECRET-PASS-X".repeat(2000)); console.log(JSON.stringify({login:{username:"u",password:"p"}}));`,
    );
    const errFail = await resolveCredentialSource(valid(), "example.com", {
      env: envFor(binErr),
      maxOutputBytes: 200,
    }).catch((caught: unknown) => caught);
    expect(errFail).toMatchObject({ messageCode: "credential_source_output_limit" });
    expectNoSecret(errFail);
  });

  it("beendet ein hängendes Programm nach dem Zeitlimit und nennt keine Ausgabe", async () => {
    const bin = await fakeBin(
      t.dir,
      "bw",
      `process.stderr.write("SECRET-PASS-X"); await Bun.sleep(5000);`,
    );
    const started = performance.now();
    const error = await resolveCredentialSource(valid(), "example.com", {
      env: envFor(bin),
      timeoutMs: 100,
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ messageCode: "credential_source_timeout" });
    expect(performance.now() - started).toBeLessThan(2000);
    expectNoSecret(error);
  });

  it("nennt weder Ausgabe noch Fehlerstrom bei Programmfehler, ungültigem JSON oder fehlenden Feldern", async () => {
    const binExit = await fakeBin(
      t.dir,
      "bw",
      `
        console.error("SECRET-PASS-X im Fehlerstrom");
        console.log(JSON.stringify({ login: { username: "SECRET-USER-X", password: "SECRET-PASS-X" } }));
        process.exit(1);
      `,
    );
    const failed = await resolveCredentialSource(valid(), "example.com", {
      env: envFor(binExit),
    }).catch((caught: unknown) => caught);
    expect(failed).toMatchObject({ messageCode: "credential_source_failed" });
    expectNoSecret(failed);

    const binJson = await fakeBin(
      t.dir,
      "bw",
      `console.log('{"login":{"username":"SECRET-USER-X","password":"SECRET-PASS-X"');`,
    );
    const invalid = await resolveCredentialSource(valid(), "example.com", {
      env: envFor(binJson),
    }).catch((caught: unknown) => caught);
    expect(invalid).toMatchObject({ messageCode: "credential_source_invalid_output" });
    expectNoSecret(invalid);

    const binMissing = await fakeBin(
      t.dir,
      "bw",
      `console.log(JSON.stringify({ login: { username: "SECRET-USER-X" } }));`,
    );
    const missing = await resolveCredentialSource(valid(), "example.com", {
      env: envFor(binMissing),
    }).catch((caught: unknown) => caught);
    expect(missing).toMatchObject({ messageCode: "credential_source_invalid_output" });
    expectNoSecret(missing);
  });
});

describe("JSON-Ausgabe: eigene Felder, Prototyp, verschachtelte Pfade, Erfolg, TOTP", () => {
  let t: { dir: string; cleanup: () => Promise<void> };
  let bin: string;
  beforeEach(async () => {
    t = await testDir("security-186-json");
    bin = await fakeBin(
      t.dir,
      "bw",
      `console.log(JSON.stringify({ login: { username: "u", password: "p" } }));`,
    );
  });
  afterEach(async () => {
    await t.cleanup();
  });

  const output = async (raw: string, extra: Record<string, unknown> = {}) => {
    await writeFile(
      join(bin, "bw"),
      `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(raw)});\n`,
      { mode: 0o755 },
    );
    await chmod(join(bin, "bw"), 0o755);
    return resolveCredentialSource(parse(base(extra)), "example.com", { env: envFor(bin) });
  };

  it("liest keine Prototyp-Felder aus der JSON-Ausgabe", async () => {
    const raw = '{"__proto__":{"username":"SECRET-USER-X","password":"SECRET-PASS-X"},"login":{}}';
    const error = await output(raw).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ messageCode: "credential_source_invalid_output" });
    expectNoSecret(error);

    const toStringTemplate = parse(base({ fields: { username: "toString", password: "valueOf" } }));
    await writeFile(join(bin, "bw"), `#!${process.execPath}\nconsole.log("{}");\n`, {
      mode: 0o755,
    });
    const inherited = await resolveCredentialSource(toStringTemplate, "example.com", {
      env: envFor(bin),
    }).catch((caught: unknown) => caught);
    expect(inherited).toMatchObject({ messageCode: "credential_source_invalid_output" });
  });

  it("prüft das Erfolgsfeld streng auf true", async () => {
    const template = base({ success: "success" });
    for (const value of [false, 1, "true", null, undefined, {}]) {
      const raw = JSON.stringify({
        ...(value === undefined ? {} : { success: value }),
        login: { username: "SECRET-USER-X", password: "SECRET-PASS-X" },
      });
      const error = await output(raw, template).catch((caught: unknown) => caught);
      expect(error, String(value)).toMatchObject({
        messageCode: "credential_source_invalid_output",
      });
      expectNoSecret(error);
    }
    await expect(
      output(JSON.stringify({ success: true, login: { username: "u", password: "p" } }), template),
    ).resolves.toEqual({ username: "u", password: "p" });
  });

  it("prüft TOTP-Typ und leere Werte und akzeptiert nur Zeichenketten", async () => {
    for (const totp of [123456, { seed: "x" }, ["x"], true]) {
      const error = await output(
        JSON.stringify({ login: { username: "u", password: "p", totp } }),
        { fields: { username: "login.username", password: "login.password", totp: "login.totp" } },
      ).catch((caught: unknown) => caught);
      expect(error, JSON.stringify(totp)).toMatchObject({
        messageCode: "credential_source_invalid_output",
      });
    }
    for (const totp of [null, "", undefined]) {
      const resolved = await output(
        JSON.stringify({
          login: { username: "u", password: "p", ...(totp === undefined ? {} : { totp }) },
        }),
        { fields: { username: "login.username", password: "login.password", totp: "login.totp" } },
      );
      expect(resolved).toEqual({ username: "u", password: "p" });
      expect("totpSecret" in resolved).toBe(false);
    }
    await expect(
      output(JSON.stringify({ login: { username: "u", password: "p", totp: "SECRET-TOTP-X" } }), {
        fields: { username: "login.username", password: "login.password", totp: "login.totp" },
      }),
    ).resolves.toEqual({ username: "u", password: "p", totpSecret: "SECRET-TOTP-X" });
  });

  it("liest verschachtelte eigene Pfade und weist fehlende, leere oder falsch typisierte Felder ab", async () => {
    const nested = base({ fields: { username: "a.b.username", password: "a.b.password" } });
    await expect(
      output(JSON.stringify({ a: { b: { username: "u", password: "p" } } }), nested),
    ).resolves.toEqual({ username: "u", password: "p" });
    for (const value of [
      "null",
      '"text"',
      "[]",
      "true",
      JSON.stringify({ login: {} }),
      JSON.stringify({ login: { username: "", password: "p" } }),
      JSON.stringify({ login: { username: "u", password: "" } }),
      JSON.stringify({ login: { username: 1, password: "p" } }),
      JSON.stringify({ login: { username: "u", password: ["p"] } }),
      JSON.stringify({ a: { b: { username: "u" } } }),
    ]) {
      const error = await output(value, nested).catch((caught: unknown) => caught);
      expect(error, value).toMatchObject({ messageCode: "credential_source_invalid_output" });
      expectNoSecret(error);
    }
  });
});
