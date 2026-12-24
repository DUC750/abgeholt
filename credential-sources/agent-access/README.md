# Agent Access

Fetches the credentials of a domain through the Agent Access CLI (`aac connect --domain {{ref}} --output json`).
The output contains `credential.username`, `credential.password` and `credential.totp` as well as the `success`
field.

> **Important:** A paired `aac` answers credential requests from **every program on the machine**, not only from
> Abgeholt; which programs can ask depends on its settings. Bitwarden describes Agent Access as an early preview.
> See the [upstream README](https://github.com/bitwarden/agent-access#readme).

- **Requirement:** `aac` is installed and on the `PATH` of the environment Abgeholt runs in.
- **Pairing:** On your machine, start `aac listen` (a TUI) and create a pairing token there. On the remote side,
  pair with `aac connect --token <pairing-token> --output json`. For repeated queries without pairing again, start
  the listener with `aac listen --reusable-psk`; its reusable token can be used across runs. See the
  [upstream README](https://github.com/bitwarden/agent-access#readme).
- **Approval and time limit:** Requests are approved manually in the open `aac listen` window; if auto-approval is
  enabled, it applies only for a few minutes. `aac connect` waits 120 s for the answer by default
  ([`--timeout`](https://github.com/bitwarden/agent-access/blob/5127562/crates/ap-cli/src/command/connect.rs#L75-L77)),
  so this template gives the program 135 s: the wait plus connecting. Without an approval in that time the fetch is
  aborted, and an unattended fetch waits that long before it fails.
- **Default proxy:** `wss://ap.lesspassword.dev` (unless configured otherwise).
- **Reference:** Domain for which Agent Access returns the credentials, for example `example.com`. The domain from
  the recipe is only a suggestion during setup; the reference you confirm is stored and used at runtime.
- **Success field:** Abgeholt uses the fields only with `success: true`.
- **TOTP:** The template passes `credential.totp` to Abgeholt as the TOTP secret. Abgeholt expects a Base32 secret
  or an `otpauth://` URI (`src/recipe/totp.ts`). Agent Access's protocol allows either the secret or a ready-made
  code: with the Bitwarden provider it is the stored secret, with other providers it may be a 6-digit code, which
  Abgeholt cannot use as a secret. Check what your provider returns before relying on automatic TOTP; if it
  returns a code, this template is not suitable for TOTP with that provider.

Last checked: 2026-12-18
