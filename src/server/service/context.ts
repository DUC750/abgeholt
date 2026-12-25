/** Gemeinsamer Zustand der Teile von createService (../service.ts). */
import type { BrowserSettings } from "../../recipe/browser.ts";
import type { RunError } from "../../recipe/execute-result.ts";
import type { LoadedRecipe, RecipeLoadError } from "../../recipe/loader.ts";
import type { interactiveLogin } from "../../recipe/login-window.ts";
import type { MailSource } from "../../recipe/mail-code.ts";
import type { CredentialSourceTemplate } from "../credential-sources.ts";
import type { Db } from "../db/index.ts";
import type { runs } from "../db/schema.ts";
import type { MailSettings } from "../mail.ts";
import type { Cipher } from "../secrets.ts";
import type { sendMail } from "../smtp.ts";
import type { TargetTemplate } from "../targets.ts";
import type { ServiceErrorCode } from "./error-codes.ts";
import type { MicrosoftFlow } from "./microsoft.ts";

/** Wartezeit vor dem n-ten Wiederholungsversuch; danach gilt die Zustellung als gescheitert. */
export const retryDelaysMs = [
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 3600_000,
  6 * 3600_000,
  24 * 3600_000,
];

/**
 * Fehler eines Ablaufs mit HTTP-Status, Code (Liste in error-codes.ts) und deutscher Meldung. `params` sind die in
 * die Meldung eingesetzten Werte, `detail` die rohe Antwort eines fremden Systems; die Oberfläche übersetzt den Code.
 */
export class ServiceError extends Error {
  readonly params: Record<string, string | number>;
  readonly detail: string | undefined;
  constructor(
    readonly status: 400 | 404 | 409,
    readonly messageCode: ServiceErrorCode,
    message: string,
    extra: { params?: Record<string, string | number>; detail?: string } = {},
  ) {
    super(message);
    this.params = extra.params ?? {};
    this.detail = extra.detail;
  }
}

export interface ServiceOptions {
  db: Db;
  dataDir: string;
  recipes: Map<string, LoadedRecipe>;
  recipeErrors?: RecipeLoadError[];
  /** Ordner der eingebauten Rezepte (aus dem Repo); in der App stecken sie samt Quelltext in der Datei */
  recipesDir?: string;
  /** Ziel-Vorlagen aus targets/, schon geprüft */
  targetTemplates?: TargetTemplate[];
  /** Zugangsdaten-Vorlagen aus credential-sources/, schon geprüft */
  credentialSources?: CredentialSourceTemplate[];
  /** Umgebung für Zugangsdaten-Programme (Tests); Vorgabe process.env */
  credentialSourceEnv?: Record<string, string | undefined>;
  /** Zeitlimit und Ausgabegrenze je Programmstart; in Tests kleiner wählbar */
  credentialSourceTimeoutMs?: number;
  credentialSourceMaxOutputBytes?: number;
  cipher: Cipher;
  browser?: BrowserSettings;
  fetch?: typeof fetch;
  /** Eigene Version, für den Hinweis auf eine neuere (update.ts); ohne sie wird nicht gefragt */
  version?: string;
  now?: () => Date;
  /** Login-Fenster; in Tests ersetzbar */
  interactiveLogin?: typeof interactiveLogin;
  /** Wie lange ein Abruf auf eine Eingabe wartet */
  askTimeoutMs?: number;
  /** Obergrenze für einen ganzen Abruf; in Tests kleiner */
  runTimeoutMs?: number;
  /** Postfach für Einmalcodes; in Tests ersetzbar */
  mailSource?: (settings: MailSettings) => MailSource;
  testMailbox?: (settings: MailSettings) => Promise<{ messages: number }>;
  /** Versand per SMTP für E-Mail-Ziele und die Testmail; in Tests ersetzbar */
  sendMail?: typeof sendMail;
  /** Meldung am Desktop, wenn ein Konto dich braucht (Anmeldung, Code, Fehler); in der App als eine Datei an */
  notify?: (title: string, text: string) => void;
}

/**
 * Stand des Login-Fensters eines Kontos: ohne Erfolg die deutsche Meldung, ihr Code mit Werten und die rohe
 * Meldung eines anderen Fehlers (`detail`), wie bei einem ServiceError
 */
export interface LoginState {
  status: "open" | "ok" | "cancelled" | "timeout" | "failed";
  message: string | null;
  messageCode: ServiceErrorCode | null;
  params: Record<string, string | number>;
  detail: string | null;
  done: Promise<void>;
}

/** Derselbe Server wie gespeichert? Nur dann gilt ein gespeichertes Passwort weiter. */
export const sameHost = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Zugangsdaten liegen mit diesen Schlüsseln bei den Geheimnissen des Kontos. */
export const LOGIN_KEYS = {
  username: "login.username",
  password: "login.password",
  totp: "login.totp",
};

const microsoftSlot = () => ({
  flow: null as MicrosoftFlow | null,
  generation: 0,
  refreshing: null as { refreshToken: string; done: Promise<string> } | null,
});

const storedSlot = () => ({ writes: Promise.resolve() as Promise<void>, generation: 0 });

export function createContext(options: ServiceOptions) {
  const { db, dataDir, recipes, cipher } = options;
  const now = options.now ?? (() => new Date());
  return {
    db,
    dataDir,
    recipes,
    /** Die eingebauten Rezepte; eigene im Datenordner überdecken sie in `recipes` */
    builtIn: new Map(recipes),
    cipher,
    options,
    now,
    iso: () => now().toISOString(),
    state: {
      running: new Map<string, Promise<void>>(),
      /** Abbruch je laufendem Abruf (Schlüssel wie `running`) */
      aborts: new Map<string, AbortController>(),
      /** Die App beendet sich: keine weiteren Abrufe aus „Alle abrufen“ */
      shuttingDown: false,
      /** Offene Fragen laufender Abrufe an den Nutzer, je Abruf höchstens eine */
      prompts: new Map<
        string,
        { id: string; kind: "code"; label: string; answer(code: string): void }
      >(),
      /** Login-Fenster je Konto */
      logins: new Map<string, LoginState>(),
      delivering: null as Promise<void> | null,
      /** „Alle abrufen“: die Konten nacheinander */
      batch: null as Promise<void> | null,
      /**
       * „Mit Microsoft verbinden“ je Ziel (Postfach, Versandkonto): das laufende oder zuletzt beendete Verbinden
       * (Gerätecode bleibt im Ablauf); `generation` zählt die Abbrüche, so merkt ihn auch ein Start, der noch auf den
       * Gerätecode wartet; `refreshing` ist die laufende Erneuerung des Access-Tokens, geteilt von allen, die es für
       * dieselbe Verbindung brauchen
       */
      microsoft: { mailbox: microsoftSlot(), smtp: microsoftSlot() },
      /** Änderungen an Postfach und Versand laufen je Eintrag nacheinander; `generation` zählt „entfernt“ */
      stored: { mail: storedSlot(), smtp: storedSlot() },
      /** Änderungen am Zugang (Schalter, Tokens, Protokoll) laufen nacheinander */
      accessWrites: Promise.resolve() as Promise<void>,
      /** Zählt „Speichern“ des Postfachs durch die Person; erneutes Verbinden erkennt so einen gespeicherten Ordner */
      mailSaves: 0,
      /** Eigene Rezepte im Datenordner (Kennungen) und ihre Ladefehler */
      own: new Set<string>(),
      ownErrors: [] as RecipeLoadError[],
    },
    recipeOrThrow(id: string) {
      const loaded = recipes.get(id);
      if (!loaded)
        throw new ServiceError(400, "recipe_unknown", `Unbekanntes Rezept „${id}“`, {
          params: { id },
        });
      return loaded.recipe;
    },
  };
}

export type Ctx = ReturnType<typeof createContext>;

export function runView(c: Ctx, row: typeof runs.$inferSelect) {
  const prompt = c.state.prompts.get(row.id);
  // gapRule braucht nur das Standardfenster, kein Teil der API
  const { gapRule, ...run } = row;
  return {
    ...run,
    errors: JSON.parse(row.errors) as RunError[],
    log: JSON.parse(row.log) as string[],
    /** Offene Frage an den Nutzer (Status „waiting“) */
    prompt: prompt ? { id: prompt.id, kind: prompt.kind, label: prompt.label } : null,
  };
}
