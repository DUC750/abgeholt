# Lexware Office

Every invoice of the selected accounts is uploaded with `POST https://api.lexware.io/v1/files` and `type=voucher`; it appears in Lexware Office
under **Belege** as “Zu prüfen” (to review) (see the [files endpoint](https://developers.lexware.io/docs/#files-endpoint)).

- **API key:** created at [app.lexware.de/addons/public-api](https://app.lexware.de/addons/public-api). Choose a key
  with individual permissions (“Schlüssel mit individuellen Berechtigungen”) and tick only “Belegbilder hochladen”
  (upload voucher images); that is the minimum right and all the template needs. Revoke the key there when you no
  longer need it.
- **Limits:** at most 5 MB per file, only pdf, jpg, png and xml; at most 2 requests per second (Abgeholt retries a
  `429` later).
- **Duplicates by checksum:** Abgeholt sends every invoice to a destination once. If the same file still reaches
  Lexware Office a second time, for example from a second installation, Lexware Office recognizes it by its checksum,
  returns the existing file and voucher and discards the upload
  ([upload a file](https://developers.lexware.io/docs/#files-endpoint-upload-a-file)). Only a file with different
  content becomes a new voucher.

Last checked: 2026-12-06 (tested with a Lexware Office trial account: voucher arrived under “to review”)
