/**
 * Änderungen an einem verschlüsselten Eintrag der Einstellungen, für Postfach (mail-store.ts) und Versand
 * (smtp-store.ts): Alle Änderungen eines Eintrags laufen nacheinander, damit keine einen Stand zurückschreibt, den
 * eine andere inzwischen ersetzt hat (etwa einen neuen Refresh-Token). Wird der Eintrag währenddessen entfernt, auch
 * mitten im Verschlüsseln, schreibt die Änderung nichts mehr.
 */
import { eq } from "drizzle-orm";
import { settings } from "../db/schema.ts";
import type { Ctx } from "./context.ts";

export type SettingKey = "mail" | "smtp";

/** `change` liest selbst den gerade gespeicherten Stand und gibt den neuen Eintrag zurück, oder null für „nichts“ */
export function updateSetting(
  c: Ctx,
  key: SettingKey,
  change: () => Promise<Record<string, string> | null>,
): Promise<void> {
  const slot = c.state.stored[key];
  // Beim Einreihen gemerkt: auch ein „Entfernen“, während die Änderung noch wartet, zählt
  const generation = slot.generation;
  const run = slot.writes.then(async () => {
    const next = await change();
    if (!next) return;
    const valueCiphertext = await c.cipher.encrypt(next);
    if (generation !== slot.generation) return;
    c.db
      .insert(settings)
      .values({ key, valueCiphertext, updatedAt: c.iso() })
      .onConflictDoUpdate({ target: settings.key, set: { valueCiphertext, updatedAt: c.iso() } })
      .run();
  });
  slot.writes = run.catch(() => {});
  return run;
}

/** Entfernt den Eintrag sofort; eine laufende Änderung schreibt danach nichts mehr */
export function deleteSetting(c: Ctx, key: SettingKey) {
  c.state.stored[key].generation += 1;
  c.db.delete(settings).where(eq(settings.key, key)).run();
}
