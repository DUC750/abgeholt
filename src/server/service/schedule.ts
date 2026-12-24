/**
 * Automatisch abrufen: einmal am Tag zur gewählten Uhrzeit alle Konten. War der Rechner um diese Zeit aus, holt
 * Abgeholt den Abruf beim nächsten Start nach. Liegt verschlüsselt in settings unter „schedule“. Teil von
 * createService (../service.ts).
 */
import { eq } from "drizzle-orm";
import { settings } from "../db/schema.ts";
import { unreadableAsNull } from "../secrets.ts";
import type { Ctx } from "./context.ts";
import { startAllRuns } from "./runs.ts";

export interface Schedule {
  enabled: boolean;
  /** „HH:MM“, Ortszeit des Rechners */
  time: string;
  /** Wann der letzte automatische Abruf startete (ISO) */
  lastRun: string | null;
  /** Gespeicherter Stand nicht lesbar (secret.key): aus, bis neu gespeichert wird */
  unreadable?: boolean;
}

const DEFAULT_SCHEDULE: Schedule = { enabled: false, time: "07:00", lastRun: null };

export async function getSchedule(c: Ctx): Promise<Schedule> {
  const row = c.db.select().from(settings).where(eq(settings.key, "schedule")).get();
  if (!row) return DEFAULT_SCHEDULE;
  const v = await unreadableAsNull(c.cipher.decrypt(row.valueCiphertext));
  if (!v) return { ...DEFAULT_SCHEDULE, unreadable: true };
  return {
    enabled: v.enabled === "1",
    time: v.time || DEFAULT_SCHEDULE.time,
    lastRun: v.lastRun || null,
  };
}

async function save(c: Ctx, schedule: Schedule) {
  const valueCiphertext = await c.cipher.encrypt({
    enabled: schedule.enabled ? "1" : "0",
    time: schedule.time,
    lastRun: schedule.lastRun ?? "",
  });
  c.db
    .insert(settings)
    .values({ key: "schedule", valueCiphertext, updatedAt: c.iso() })
    .onConflictDoUpdate({ target: settings.key, set: { valueCiphertext, updatedAt: c.iso() } })
    .run();
}

export async function saveSchedule(c: Ctx, input: { enabled: boolean; time: string }) {
  const schedule = await getSchedule(c);
  await save(c, { ...schedule, ...input });
  return getSchedule(c);
}

/** Der letzte geplante Zeitpunkt bis `now` (heute zur Uhrzeit, sonst gestern) */
export function dueSince(time: string, now: Date): Date {
  const [h = 7, m = 0] = time.split(":").map(Number);
  const today = new Date(now);
  today.setHours(h, m, 0, 0);
  if (today <= now) return today;
  today.setDate(today.getDate() - 1);
  return today;
}

/** Im Takt aufgerufen (app.ts): startet „Alle abrufen“, wenn der geplante Zeitpunkt seit dem letzten Mal vorbei ist */
export async function runScheduleIfDue(c: Ctx): Promise<boolean> {
  const schedule = await getSchedule(c);
  if (!schedule.enabled || c.state.batch) return false;
  const due = dueSince(schedule.time, c.now());
  if (schedule.lastRun && new Date(schedule.lastRun) >= due) return false;
  await save(c, { ...schedule, lastRun: c.iso() });
  startAllRuns(c);
  return true;
}
