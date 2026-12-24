---
description: >-
  Credential sources such as Bitwarden CLI or Agent Access: pick a template, enter a reference, and Abgeholt fetches user name, password and TOTP only for signing in.
---

# Credentials from a source

Instead of storing user name, password and TOTP secret on the account, Abgeholt can fetch the credentials from a
source whenever it has to sign in. A source is a template in the repository under `credential-sources/<name>/` with a
`source.json` and a `README.md`; the README describes the program, its setup and its environment.

## Choosing in the account

Under **Accounts › Edit** (or when adding an account), for a recipe with automatic sign-in:

1. **Credentials:** “From a source”.
2. **Template:** for example *Bitwarden CLI* or *Agent Access*.
3. **Reference:** domain or entry ID from which the source fetches the entry. If the recipe specifies a domain, it
   is only a suggestion; the reference you confirm is what gets stored and used.

Abgeholt stores only the template and the reference, never the credentials themselves. They appear neither in the
database nor in logs, API responses or error messages. Abgeholt builds the program from the template only; the interface, REST API and MCP cannot enter or change a command.

## What a template contains

`source.json` is plain JSON without code. Every template has these fields:

- `name`: display name in the interface.
- `description` (optional): text for the interface in German and English (`de`, `en`).
- `command`: the fixed program as the first entry and its arguments. The program must be one of `aac`, `bw`, `op`,
  `keepassxc-cli` or `kennwort`; `{{ref}}` must appear exactly once as its own argument, and there are no other
  placeholders.
- `fields`: JSON paths in the program's output for `username`, `password` and optionally `totp`.
- `success` (optional): JSON path of a field; Abgeholt uses the output only if its value is `true`.
- `timeoutMs` (optional): time limit for the program in milliseconds, from 1000 to 300000. Without it Abgeholt
  stops the program after 10 s. *Agent Access* sets 135 s, because `aac connect` waits up to 120 s for your approval.
- `env` (optional): names of environment variables from Abgeholt's environment that the program receives in
  addition to its minimal environment.

## How a fetch works

For an account that uses a source, Abgeholt first checks the saved session. Only if it no longer works does it start
the template's program, in the step “Log in”, with its fixed argument list and the reference, without a shell, with a time limit, an output limit and a narrow environment. It reads the JSON output,
checks the optional `success` field and reads user name, password and optionally TOTP from the configured paths.
Abgeholt passes them only to the automatic sign-in and never stores them.

## Limits

- Credential sources are available only for browser recipes with automatic sign-in (`login`).
- The program must finish on its own and print JSON to standard output; interactive prompts do not work.
- An invalid reference (only letters, digits and `. _ : -`, not starting with `-`, at most 200 characters), a
  failed or timed-out program, or invalid output makes the step “Log in” fail; the account then needs signing in,
  and the login window remains the way out. Error messages contain neither output nor credentials.
- Allowed programs and the reference format are fixed in code; extending them is a code change, not a setting.
  A template in `credential-sources/<name>/` is ready once it has a valid `source.json` and a README; invalid
  templates are skipped with a message at startup.

## Included templates

- [Bitwarden CLI (`bw`)](https://github.com/Speicherstadt/abgeholt/blob/main/credential-sources/bw/README.md)
- [Agent Access (`aac`)](https://github.com/Speicherstadt/abgeholt/blob/main/credential-sources/agent-access/README.md)

Commands, setup and required environment variables are described in each template's README.
