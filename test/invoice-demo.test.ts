/** Die Demo filtert Rechnungen wie der Server (#204) */
import { beforeEach, describe, expect, it } from "vitest";
import type { Invoice } from "../src/ui/api.ts";
import { demoResponse, resetDemo } from "../src/ui/demo/api.ts";

type List = {
  data: Invoice[];
  total: number;
  sums: { currency: string; total: number }[];
  months: string[];
  kinds: string[];
};
const list = (query = "") => demoResponse<List>("GET", `/invoices?${query}`);

describe("Rechnungen in der Demo", () => {
  beforeEach(resetDemo);

  it("filtert nach Konto, Suche und Zeitraum und summiert die passenden", async () => {
    const all = await list();
    expect(all.total).toBe(9);
    expect(all.kinds).toEqual(["invoice"]);
    const github = await list("accountId=konto-github");
    expect(github.sums).toEqual([{ currency: "USD", total: 1000 }]);
    expect((await list("q=ladekabel")).total).toBe(1);
    const day = all.data[0]?.date ?? "";
    expect((await list(`from=${day}&to=${day}`)).data.map((i) => i.date)).toEqual([day]);
    expect((await list("to=2000-01-01")).total).toBe(0);
    expect((await list("to=2000-01-01")).months).toEqual(all.months);
  });
});
