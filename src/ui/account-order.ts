/** Reihenfolge der Kontenliste: Konten, die auf dich warten, zuerst (wie der Punkt in der Navigation, `/overview`) */
import type { Account } from "./api.ts";

type Row = Pick<Account, "id" | "heldInvoices"> & {
  lastRun: Pick<NonNullable<Account["lastRun"]>, "status"> | null;
};

const needsAttention = (a: Row) =>
  Boolean(a.heldInvoices) ||
  a.lastRun?.status === "failed" ||
  a.lastRun?.status === "login_required" ||
  a.lastRun?.status === "waiting";

/**
 * Kennungen in der Reihenfolge der Liste. Sortiert wird einmal beim Öffnen der Seite; danach behält jede Zeile ihren
 * Platz (nichts springt, während ein Abruf läuft), neue Konten kommen ans Ende.
 */
export const accountOrder = (accounts: Row[], previous: string[] | undefined): string[] => {
  if (!previous?.length)
    return [...accounts.filter(needsAttention), ...accounts.filter((a) => !needsAttention(a))].map(
      (a) => a.id,
    );
  const ids = accounts.map((a) => a.id);
  return [
    ...previous.filter((id) => ids.includes(id)),
    ...ids.filter((id) => !previous.includes(id)),
  ];
};
