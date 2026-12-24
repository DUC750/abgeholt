/**
 * Wie sich die Oberfläche öffnet (Startmenü, `abgeholt open`, Start von Hand): als eigenes Fenster (App-Modus) oder
 * als Tab im Browser. In settings unter „window“. Teil von createService (../service.ts).
 */
import { eq } from "drizzle-orm";
import { settings } from "../db/schema.ts";
import { getEmbedded } from "../embedded.ts";
import { unreadableAsNull } from "../secrets.ts";
import type { OpenMode } from "../window.ts";
import type { Ctx } from "./context.ts";

export async function getWindowSettings(c: Ctx) {
  const row = c.db.select().from(settings).where(eq(settings.key, "window")).get();
  const v = row ? await unreadableAsNull(c.cipher.decrypt(row.valueCiphertext)) : null;
  return {
    open: (v?.open === "browser" ? "browser" : "app") as OpenMode,
    /** Browser, den Abgeholt gefunden hat; für das Fenster, falls kein installierter da ist */
    browser: c.options.browser?.executablePath ?? null,
    /** Läuft als App auf dem Rechner (nicht als Server): nur dann öffnet Abgeholt selbst eine Oberfläche */
    local: getEmbedded() !== null,
  };
}

export async function saveWindowSettings(c: Ctx, input: { open: OpenMode }) {
  const valueCiphertext = await c.cipher.encrypt({ open: input.open });
  c.db
    .insert(settings)
    .values({ key: "window", valueCiphertext, updatedAt: c.iso() })
    .onConflictDoUpdate({ target: settings.key, set: { valueCiphertext, updatedAt: c.iso() } })
    .run();
  return getWindowSettings(c);
}
