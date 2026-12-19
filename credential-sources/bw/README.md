# Bitwarden CLI

Fetches the credentials of an entry with the Bitwarden CLI (`bw get item {{ref}}`). The CLI returns JSON with
`login.username`, `login.password` and `login.totp`.

- **Requirement:** `bw` is installed and on the `PATH` of the environment Abgeholt runs in.
- **Signing in and unlocking:** Abgeholt does not know your Bitwarden password. Sign in with the CLI beforehand
  (`bw login`) and unlock the vault with `bw unlock --raw`; set the printed session key as `BW_SESSION` in
  Abgeholt's environment. The program receives only `PATH`, `HOME` and the variables named in the template
  (`BW_SESSION`), not the rest of the environment.
- **Reference:** entry ID from Bitwarden (or a name without spaces). The domain from the recipe is only a
  suggestion during setup; the reference you confirm is what gets stored.
- **Self-hosted server:** run `bw config server https://bitwarden.example.com` once (with your own address) so the
  CLI uses the right server.
- **TOTP:** If the entry has no TOTP secret, `login.totp` stays empty; Abgeholt then uses only user name and
  password.

Last checked: 2026-12-18
