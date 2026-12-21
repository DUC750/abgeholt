/** Reihenfolge der Kontenliste (src/ui/account-order.ts): was auf dich wartet zuerst, danach springt nichts mehr */
import { describe, expect, it } from "vitest";
import { accountOrder } from "../src/ui/account-order.ts";

type Row = Parameters<typeof accountOrder>[0][number];
const row = (id: string, status: NonNullable<Row["lastRun"]>["status"] | null): Row => ({
  id,
  heldInvoices: null,
  lastRun: status ? { status } : null,
});

describe("Reihenfolge der Konten", () => {
  it("stellt beim Öffnen gescheiterte, wartende und abgemeldete Konten nach oben und lässt sonst die Reihenfolge, damit man nicht suchen muss", () => {
    const list = [
      row("ok", "ok"),
      row("neu", null),
      row("abgemeldet", "login_required"),
      row("läuft", "running"),
      row("gescheitert", "failed"),
      row("code", "waiting"),
    ];
    expect(accountOrder(list, undefined)).toEqual([
      "abgemeldet",
      "gescheitert",
      "code",
      "ok",
      "neu",
      "läuft",
    ]);
  });

  it("stellt ein Konto mit offener Frage nach dem ersten Abruf nach oben, wie der Punkt in der Navigation", () => {
    const question = { ...row("frage", "ok"), heldInvoices: { count: 1, targets: [] } } as Row;
    expect(accountOrder([row("ok", "ok"), question], undefined)).toEqual(["frage", "ok"]);
  });

  it("lässt jede Zeile an ihrem Platz, wenn sich der Stand ändert; gelöschte fallen weg, neue kommen ans Ende", () => {
    const list = [row("a", "ok"), row("neu", "failed"), row("c", "failed")];
    expect(accountOrder(list, ["c", "b", "a"])).toEqual(["c", "a", "neu"]);
  });
});
