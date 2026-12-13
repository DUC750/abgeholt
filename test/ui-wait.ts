/**
 * Die längere Wartezeit der Tests, in einer eigenen Datei, damit vitest.config.ts sie lädt, ohne Playwright oder
 * `expect` zu laden. `testTimeout` und `hookTimeout` sind in vitest.config.ts doppelt so lang; `uiPoll` und
 * `uiContext` in helpers.ts nehmen sie für das Warten der Oberflächen-Tests (#132).
 *
 * Die bisherigen Zeiten reichen unter Last nicht: 60 s je Test und Hook (so stand es in vitest.config.ts), 1 s bei
 * `expect.poll` und 30 s bei Playwright (deren Vorgaben). Bei drei vollen Läufen gleichzeitig dauerte der Bau der
 * Oberfläche im `beforeAll` länger als 60 s. Eine längere Zeit kostet nur bei einem echten Fehler, denn ein Warten
 * endet, sobald seine Bedingung erfüllt ist.
 */
export const UI_WAIT_MS = 180_000;
