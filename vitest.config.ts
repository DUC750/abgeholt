import { defineConfig } from "vitest/config";
import { UI_WAIT_MS } from "./test/ui-wait.ts";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts", "scripts/**/*.test.ts"],
    // Chromium starten und ein Portal durchklicken dauert, unter Last länger; die Zeit kostet nur bei einem echten
    // Fehler (test/ui-wait.ts). Doppelt so lang wie das Warten in uiPoll und uiContext: So meldet ein kaputter Test die
    // Erwartung, die nicht erfüllt ist, statt nur „Test timed out“.
    testTimeout: 2 * UI_WAIT_MS,
    hookTimeout: 2 * UI_WAIT_MS,
  },
});
