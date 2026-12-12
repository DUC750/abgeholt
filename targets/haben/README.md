# Haben

Bookkeeping app of the Speicherstadt. Every invoice of the selected accounts lands in Haben under **Belege** as “Zu prüfen” (to review).

- **Address:** as you open Haben in the browser; Abgeholt appends `/api/v1/belege`.
- **Token:** in Haben under **Einstellungen › KI-Assistenten und API › API-Tokens**, with only the permission
  “Belege lesen und hochladen” (`belege:anlegen`).
- **Duplicates:** Abgeholt sends `externalSource` and `externalId`; Haben creates every file and every reference only
  once and answers a repeat with `409`, which counts as delivered.
- **Fields:** Haben accepts only the template's parameters (`externalSource`, `externalId`, `dateiname`); an extra one
  leads to `400` ([REST API](https://haben.app/api.html#belege)).

Last checked: 2026-12-05
