/**
 * Konten je Ziel (#64) in der Demo (src/ui/demo/): Sie rechnet wie der Server. Beim Ändern der Auswahl zählt sie nur,
 * was genau diese Änderung wegnimmt (service/target-accounts.ts, openRemoved), verwirft beim Löschen eines Kontos
 * dessen offene Zustellungen an Ziele ohne „alle Konten“ und lehnt doppelte Kennungen ab. Aus der Nachprüfung (D1).
 */
import { describe, expect, it } from "vitest";
import { demoResponse, resetDemo } from "../src/ui/demo/api.ts";
import type { DemoState } from "../src/ui/demo/data.ts";
import {
  discardChanged,
  discardForDeletedAccount,
  discardOutside,
  kindsFrom,
  toggledSelection,
} from "../src/ui/demo/target-accounts.ts";

/** Konten A–D, ein Ziel nur für B und eine wartende Zustellung einer Rechnung ohne Konto (ihr Konto wurde gelöscht) */
function state() {
  return {
    accounts: ["a", "b", "c", "d"].map((id) => ({ id })),
    webhooks: [{ id: "w", accounts: ["b"] }],
    invoices: [{ id: "i1", accountId: null }],
    deliveries: [{ id: "z1", webhookId: "w", invoiceId: "i1", status: "pending" }],
  } as unknown as DemoState;
}

describe("Demo wie Server", () => {
  it("Anhaken eines Kontos fragt in der Demo nicht nach dem Verwerfen, damit die Demo zeigt, was der Server tut", () => {
    const s = state();
    const next = toggledSelection(s, ["b"], { accountId: "c", selected: true });
    expect(next).toEqual(["b", "c"]);
    expect(() => discardOutside(s, "w", next, false)).not.toThrow();
    expect(s.deliveries).toHaveLength(1);
  });

  it("Abwählen eines Kontos ohne eigene offene Zustellungen fragt in der Demo nicht nach, damit die Anzahl nie zu einem anderen Konto gehört", () => {
    const s = state();
    s.webhooks[0] = { ...s.webhooks[0], accounts: ["b", "c"] } as DemoState["webhooks"][number];
    const next = toggledSelection(s, ["b", "c"], { accountId: "c", selected: false });
    expect(next).toEqual(["b"]);
    expect(() => discardOutside(s, "w", next, false)).not.toThrow();
  });

  it("wartende Rechnungen eines gelöschten Kontos fallen in der Demo bei einem Ziel ohne „alle Konten“ weg, damit sie dort nicht mehr rausgehen", async () => {
    resetDemo();
    const { data: accounts } = await demoResponse<{ data: { id: string }[] }>("GET", "/accounts");
    const accountId = accounts[0]?.id ?? "";
    const hook = await demoResponse<{ id: string }>("POST", "/webhooks", {
      name: "NurEins",
      url: "https://nur-eins.example/upload",
      fileField: "file",
      accounts: [accountId],
    });
    await demoResponse("POST", `/webhooks/${hook.id}/send-existing`);
    await demoResponse("DELETE", `/accounts/${accountId}`);
    const { data } = await demoResponse<{ data: { webhookId: string; status: string }[] }>(
      "GET",
      "/deliveries",
    );
    expect(data.filter((d) => d.webhookId === hook.id && d.status !== "sent")).toEqual([]);
  });

  it("aus „alle“ nennt die Rückfrage der Demo, wie viele Zustellungen von Rechnungen ohne Konto sind, damit man versteht, warum gefragt wird", () => {
    const s = state();
    s.webhooks[0] = { ...s.webhooks[0], accounts: "all" } as DemoState["webhooks"][number];
    expect(() => discardOutside(s, "w", ["b"], false)).toThrow(
      expect.objectContaining({ params: { count: 1, withoutAccount: 1 } }),
    );
  });

  it("doppelte Kennungen lehnt die Demo ab wie der Server, damit niemand sich auf das stille Zusammenlegen verlässt", async () => {
    resetDemo();
    const { data: accounts } = await demoResponse<{ data: { id: string }[] }>("GET", "/accounts");
    const id = accounts[0]?.id ?? "";
    await expect(
      demoResponse("POST", "/webhooks", {
        name: "Doppelt",
        url: "https://doppelt.example/upload",
        fileField: "file",
        accounts: [id, id],
      }),
    ).rejects.toThrow("doppelt");
  });
});

describe("Demo: Dokumentenarten", () => {
  it("entfernt Arten nur nach Rückfrage und verwirft nur offene Zustellungen der entfernten Art", () => {
    const s = {
      accounts: [{ id: "a" }],
      webhooks: [{ id: "w", accounts: "all", documentKinds: ["invoice", "payout"] }],
      invoices: [
        { id: "i-pay", accountId: "a", documentKind: "payout" },
        { id: "i-inv", accountId: "a", documentKind: "invoice" },
        { id: "i-sent", accountId: "a", documentKind: "payout" },
      ],
      deliveries: [
        { id: "d-pay", webhookId: "w", invoiceId: "i-pay", status: "pending" },
        { id: "d-inv", webhookId: "w", invoiceId: "i-inv", status: "pending" },
        { id: "d-sent", webhookId: "w", invoiceId: "i-sent", status: "sent" },
      ],
    } as unknown as DemoState;
    expect(() => discardChanged(s, "w", undefined, ["invoice"], false)).toThrow(
      expect.objectContaining({ params: { count: 1, withoutAccount: 0 } }),
    );
    expect(s.deliveries).toHaveLength(3);
    discardChanged(s, "w", undefined, ["invoice"], true);
    expect(s.deliveries.map((d) => d.id).sort()).toEqual(["d-inv", "d-sent"]);
    expect(kindsFrom(["payout", "invoice"])).toEqual(["invoice", "payout"]);
    expect(() => kindsFrom(["GIFT"])).toThrow("Ungültige Dokumentenart");
    expect(() => kindsFrom(["invoice", "invoice"])).toThrow("doppelt");
  });
});

describe("Demo: Konto löschen", () => {
  it("die Demo verwirft beim Löschen nur offene Zustellungen dieses Kontos an Ziele ohne „alle Konten“, damit Zugestelltes, Zustellungen anderer Konten und die an Ziele mit „alle Konten“ bleiben", () => {
    const state = {
      accounts: [{ id: "a" }, { id: "b" }],
      webhooks: [
        { id: "auswahl", accounts: ["a", "b"] },
        { id: "alle", accounts: "all" },
      ],
      invoices: [
        { id: "ia1", accountId: "a" },
        { id: "ia2", accountId: "a" },
        { id: "ib1", accountId: "b" },
      ],
      deliveries: [
        { id: "weg", webhookId: "auswahl", invoiceId: "ia1", status: "pending" },
        { id: "weg-gescheitert", webhookId: "auswahl", invoiceId: "ia1", status: "failed" },
        { id: "zugestellt", webhookId: "auswahl", invoiceId: "ia2", status: "sent" },
        { id: "anderes-konto", webhookId: "auswahl", invoiceId: "ib1", status: "pending" },
        { id: "alle-konten", webhookId: "alle", invoiceId: "ia1", status: "pending" },
      ],
    } as unknown as DemoState;
    discardForDeletedAccount(state, "a");
    expect(state.deliveries.map((d) => d.id).sort()).toEqual(
      ["alle-konten", "anderes-konto", "zugestellt"].sort(),
    );
  });
});
