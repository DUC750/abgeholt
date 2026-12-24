/**
 * Welche Dokumentenarten ein Ziel bekommt: eine Liste von Kennungen in webhook_document_kinds, standardmäßig nur
 * Rechnungen (`invoice`). Eine leere Liste heißt: das Ziel bekommt nichts. Hier stehen Auswahl, Prüfung, SQL-Bedingung
 * und das Speichern samt Verwerfen offener Zustellungen. Teil von service/webhooks.ts.
 */
import { asc, eq, inArray, type SQL } from "drizzle-orm";
import { DOCUMENT_KIND_ID } from "../../recipe/document-kind.ts";
import type { Db } from "../db/index.ts";
import { invoices, webhookDocumentKinds } from "../db/schema.ts";
import { ServiceError } from "./context.ts";

export type KindSelection = string[];

type Tx = Pick<Db, "select" | "insert" | "delete">;

/** Die Arten eines Ziels, sortiert */
export function kindsOf(db: Pick<Db, "select">, target: { id: string }): KindSelection {
  return db
    .select({ kind: webhookDocumentKinds.documentKind })
    .from(webhookDocumentKinds)
    .where(eq(webhookDocumentKinds.webhookId, target.id))
    .orderBy(asc(webhookDocumentKinds.documentKind))
    .all()
    .map((r) => r.kind);
}

/** Prüft eine Auswahl aus der API: gültige Kennungen, keine Dopplung */
export function checkKinds(kinds: readonly string[]): KindSelection {
  const seen = new Set<string>();
  for (const kind of kinds) {
    if (!DOCUMENT_KIND_ID.test(kind))
      throw new ServiceError(400, "target_kind_invalid", `Ungültige Dokumentenart: ${kind}`, {
        params: { kind },
      });
    if (seen.has(kind))
      throw new ServiceError(
        400,
        "target_kind_duplicate",
        `Dokumentenart doppelt angegeben: ${kind}`,
        {
          params: { kind },
        },
      );
    seen.add(kind);
  }
  return [...kinds].sort();
}

/** Bedingung auf invoices für Dokumente, deren Art eine Änderung wegnimmt; undefined: nichts weggenommen */
export function kindsRemoved(previous: KindSelection, next: KindSelection): SQL | undefined {
  const removed = previous.filter((kind) => !next.includes(kind));
  if (removed.length === 0) return undefined;
  return inArray(invoices.documentKind, removed);
}

/** Schreibt eine geprüfte Artenauswahl, ohne zu prüfen oder zu verwerfen */
export function writeKinds(tx: Tx, webhookId: string, kinds: KindSelection) {
  tx.delete(webhookDocumentKinds).where(eq(webhookDocumentKinds.webhookId, webhookId)).run();
  if (kinds.length > 0)
    tx.insert(webhookDocumentKinds)
      .values(kinds.map((documentKind) => ({ webhookId, documentKind })))
      .run();
}
