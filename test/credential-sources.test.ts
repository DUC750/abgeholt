/**
 * Zugangsdaten-Quellen: Vorlagen unter credential-sources/ laden, Befehle nur aus fester Liste, Verweis als eigenes
 * Argument, Verweis-Regex mit Längenbegrenzung, heikler Ordner in der Werkbank.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  CREDENTIAL_REF_MAX_LENGTH,
  type CredentialSourceTemplate,
  credentialRefProblem,
  loadCredentialSources,
  parseCredentialSourceTemplate,
} from "../src/server/credential-sources.ts";

/** Feste Liste aus dem Auftrag; absichtlich im Test wiederholt, nicht aus dem Code geladen. */
const ERLAUBTE_PROGRAMME = ["aac", "bw", "op", "keepassxc-cli", "kennwort"];

const valid = () => ({
  name: "Beispiel",
  command: ["bw", "get", "item", "{{ref}}"],
  fields: {
    username: "login.username",
    password: "login.password",
    totp: "login.totp",
  },
  success: "success",
  env: ["BW_SESSION"],
});

const parse = (value: unknown) =>
  parseCredentialSourceTemplate("beispiel", JSON.stringify(value), null);

describe("Zugangsdaten-Vorlagen im Repo", () => {
  let templates: CredentialSourceTemplate[];

  beforeAll(async () => {
    const loaded = await loadCredentialSources(join(import.meta.dirname, "../credential-sources"));
    expect(loaded.errors).toEqual([]);
    templates = loaded.templates;
  });

  it("laden alle fehlerfrei, je mit README", () => {
    expect(templates.map((t) => t.id).sort()).toEqual(["agent-access", "bw"]);
    for (const t of templates) expect(t.readme).toContain("Last checked:");
    const bw = templates.find((t) => t.id === "bw");
    expect(bw).toMatchObject({
      name: "Bitwarden CLI",
      command: ["bw", "get", "item", "{{ref}}"],
      fields: {
        username: "login.username",
        password: "login.password",
        totp: "login.totp",
      },
      env: ["BW_SESSION"],
    });
    const agentAccess = templates.find((t) => t.id === "agent-access");
    expect(agentAccess).toMatchObject({
      name: "Agent Access",
      command: ["aac", "connect", "--domain", "{{ref}}", "--output", "json"],
      fields: {
        username: "credential.username",
        password: "credential.password",
        totp: "credential.totp",
      },
      success: "success",
    });
  });

  it("geben Agent Access mehr Zeit, als `aac connect` selbst auf die Freigabe wartet (120 s)", () => {
    const byId = Object.fromEntries(templates.map((t) => [t.id, t]));
    expect(byId["agent-access"]?.timeoutMs).toBeGreaterThan(120_000);
    // Bitwarden CLI antwortet ohne Freigabe: beim allgemeinen Zeitlimit bleiben
    expect(byId.bw?.timeoutMs).toBeUndefined();
  });

  it("nimmt ein Zeitlimit der Vorlage nur in ganzen Millisekunden von 1 s bis 5 min an", () => {
    expect(parse({ ...valid(), timeoutMs: 135_000 }).timeoutMs).toBe(135_000);
    for (const timeoutMs of [0, 999, 1.5, 300_001, "135000"])
      expect(() => parse({ ...valid(), timeoutMs }), String(timeoutMs)).toThrow("timeoutMs");
  });

  it("erlaubt als erstes Element von command nur Programme aus der festen Liste", () => {
    for (const template of templates) {
      expect(ERLAUBTE_PROGRAMME).toContain(template.command[0]);
    }
    for (const program of ERLAUBTE_PROGRAMME) {
      const value = { ...valid(), command: [program, "{{ref}}"] };
      expect(() => parse(value), program).not.toThrow();
    }
    for (const program of ["sh", "bash", "node", "/usr/bin/bw", "bw;rm", "python"]) {
      const value = { ...valid(), command: [program, "{{ref}}"] };
      expect(() => parse(value), program).toThrow(/Programm nicht erlaubt/);
    }
  });

  it("führt credential-sources/ in der Werkbank als heikel", async () => {
    const werkbank = JSON.parse(
      await readFile(join(import.meta.dirname, "../.github/werkbank.json"), "utf8"),
    ) as { heikel: string[] };
    expect(werkbank.heikel).toContain("^credential-sources/");
  });
});

describe("Prüfung einer Zugangsdaten-Vorlage", () => {
  it("nimmt eine gültige Vorlage an", () => {
    expect(parse(valid()).command).toEqual(["bw", "get", "item", "{{ref}}"]);
  });

  it.each([
    [
      "Verweis nicht als eigenes Argument",
      (t: ReturnType<typeof valid>) => {
        t.command = ["bw", "get", "item", "--id={{ref}}"];
      },
      /genau ein Argument \{\{ref\}\}/,
    ],
    [
      "Verweis fehlt",
      (t: ReturnType<typeof valid>) => {
        t.command = ["bw", "get", "item"];
      },
      /genau ein Argument \{\{ref\}\}/,
    ],
    [
      "Verweis doppelt",
      (t: ReturnType<typeof valid>) => {
        t.command = ["bw", "get", "item", "{{ref}}", "{{ref}}"];
      },
      /genau ein Argument \{\{ref\}\}/,
    ],
    [
      "anderer Platzhalter im Befehl",
      (t: ReturnType<typeof valid>) => {
        t.command = ["bw", "get", "item", "{{ref}}", "{{domain}}"];
      },
      /keine Platzhalter/,
    ],
    [
      "unbekannter Schlüssel (etwa ein Skript)",
      (t: ReturnType<typeof valid>) => {
        Object.assign(t, { script: "rm -rf /" });
      },
      /Unrecognized key|script/,
    ],
    [
      "Schlüssel in fields erfunden",
      (t: ReturnType<typeof valid>) => {
        Object.assign(t.fields, { extra: "x.y" });
      },
      /fields|extra/,
    ],
    [
      "reservierter Name im JSON-Pfad",
      (t: ReturnType<typeof valid>) => {
        t.success = "__proto__.success";
      },
      /reservierten Namen/,
    ],
    [
      "Umgebungsvariable klein geschrieben",
      (t: ReturnType<typeof valid>) => {
        t.env = ["bw_session"];
      },
      /env/,
    ],
    [
      "Umgebungsvariable doppelt",
      (t: ReturnType<typeof valid>) => {
        t.env = ["BW_SESSION", "BW_SESSION"];
      },
      /doppelt/,
    ],
  ])("weist ab: %s", (_name, change, message) => {
    const value = valid();
    change(value);
    expect(() => parse(value)).toThrow(message);
  });
});

describe("Verweis prüfen", () => {
  it("nimmt Domains und Eintrags-IDs mit den erlaubten Zeichen an", () => {
    for (const ref of [
      "example.com",
      "sub.example.com",
      "550e8400-e29b-41d4-a716-446655440000",
      "Eintrag:123",
      "a_b.c-d:e",
      "A1",
      "a".repeat(CREDENTIAL_REF_MAX_LENGTH),
    ]) {
      expect(credentialRefProblem(ref), ref).toBeNull();
    }
  });

  it("erlaubt laut Doku auch Verweise, die mit . _ oder : beginnen", () => {
    for (const ref of [".eintrag", "_eintrag", ":eintrag"]) {
      expect(credentialRefProblem(ref), ref).toBeNull();
    }
  });

  it("weist '-' am Anfang, Programme, Leerraum, Pfade, Steuerzeichen und zu lange Werte ab", () => {
    for (const ref of [
      "",
      "-dom",
      "--version",
      "dom ain",
      "dom/path",
      "dom\n",
      "dom;rm",
      "$(id)",
      "a".repeat(CREDENTIAL_REF_MAX_LENGTH + 1),
    ]) {
      expect(credentialRefProblem(ref), JSON.stringify(ref)).not.toBeNull();
    }
    expect(CREDENTIAL_REF_MAX_LENGTH).toBe(200);
  });
});
