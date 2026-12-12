import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Service } from "../src/server/service.ts";

/** Arbeitsordner unter .test-data/ (nicht /tmp: dort ist auf manchen Rechnern RAM). */
export async function testDir(name: string) {
  const dir = join(
    import.meta.dirname,
    "..",
    ".test-data",
    `${name}-${crypto.randomUUID().slice(0, 8)}`,
  );
  await mkdir(dir, { recursive: true });
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export async function until<T>(
  fn: () => T | Promise<T>,
  ok: (v: T) => boolean,
  timeoutMs = 20_000,
) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() > end) throw new Error(`Zeitüberschreitung, zuletzt: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Ein Konto, das wie vor #84 jede neue Rechnung sofort an die Ziele gibt: angelegt und gleich freigegeben („Nicht
 * senden“ ohne zurückgehaltene Rechnungen). Für Tests der Zustellung, nicht des ersten Abrufs.
 */
export async function releasedAccount(
  service: Pick<Service, "createAccount" | "releaseAccount">,
  input: Parameters<Service["createAccount"]>[0],
) {
  const account = await service.createAccount(input);
  service.releaseAccount(account.id, { send: false });
  return account;
}
