/** Die Demo meldet Fehler in der Sprache der Oberfläche, wie der Server über seine Codes. */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { demoResponse, resetDemo } from "../src/ui/demo/api.ts";
import { errorText } from "../src/ui/errors.ts";
import { getLocale, overwriteGetLocale } from "../src/ui/paraglide/runtime.js";

const original = getLocale;
overwriteGetLocale(() => "en");

const refusal = (method: string, path: string, body?: unknown) =>
  demoResponse(method, path, body).then(
    () => "",
    (error: unknown) => errorText(error),
  );

describe("Fehlermeldungen der englischen Demo", () => {
  afterAll(() => overwriteGetLocale(original));
  beforeEach(resetDemo);

  it.each([
    ["POST", "/accounts/nichts/runs", {}, "Account not found"],
    ["POST", "/accounts/nichts/login", {}, "Account not found"],
    ["PATCH", "/accounts/nichts", {}, "Account not found"],
    ["POST", "/accounts/nichts/release", {}, "Account not found"],
    [
      "POST",
      "/runs/nichts/answer",
      { promptId: "x", code: "1" },
      "This question is no longer open",
    ],
    [
      "POST",
      "/webhooks",
      { name: "A", url: "ftp://x" },
      "The URL must start with http:// or https://",
    ],
    [
      "POST",
      "/webhooks",
      { name: "A", kind: "email", to: "x", subject: "s" },
      "The recipient is not an e-mail address",
    ],
    ["POST", "/webhooks", { name: "A", accounts: ["x"] }, "Unknown account: x"],
    ["POST", "/webhooks", { name: "A", accounts: ["x", "x"] }, "Account given twice: x"],
    ["POST", "/webhooks", { name: "A", documentKinds: ["A B"] }, "Invalid document kind: A B"],
    ["PUT", "/webhooks/nichts/accounts/x", { selected: true }, "Destination not found"],
    ["POST", "/deliveries/nichts/retry", {}, "Delivery not found"],
    ["PUT", "/settings/smtp", {}, "Set up the mailbox for one-time codes first"],
    ["PATCH", "/settings/smtp", {}, "Sending by e-mail is not set up"],
    ["POST", "/settings/smtp/test", {}, "The demo does not send e-mails"],
    ["PUT", "/settings/window", {}, "In the demo the interface opens in the browser"],
    ["PUT", "/settings/access", {}, "The demo has no access for AI assistants"],
    ["POST", "/settings/access/tokens", {}, "The demo has no API tokens"],
    ["GET", "/nichts", undefined, "Not available in the demo: GET /nichts"],
  ])("%s %s", async (method, path, body, text) => {
    expect(await refusal(method, path, body)).toBe(text);
  });

  it("auch die gespeicherten Fehler der Beispiel-Zustellungen haben einen Code", async () => {
    const { data } = await demoResponse<{
      data: { lastError: string | null; lastErrorCode: string | null }[];
    }>("GET", "/deliveries");
    expect(data.filter((d) => d.lastError && !d.lastErrorCode)).toEqual([]);
  });
});
