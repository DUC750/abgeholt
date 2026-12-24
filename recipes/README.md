# Recipes

One folder per portal, no central list. On startup Abgeholt loads every folder with a `recipe.ts`, sorted by
country:

```
recipes/<country>/<name>/   a recipe that needs the portal's page for one country, ID <name>-<country>
recipes/global/<name>/      a recipe for every country, ID <name>
  recipe.ts    recipe following the contract in src/recipe/contract.ts (default export)
  README.md    first paragraph: one short sentence on what you get (shown on the card); then requirements (2FA …), line “Last checked: YYYY-MM-DD”; in the country's language (German under de/)
```

The ID comes from the folder: `recipes/de/amazon/` is `amazon-de`, `recipes/global/github/` is `github`, a later
`recipes/uk/amazon/` would be `amazon-uk`. The country is a two-letter code; a global name doesn't end in one. The
`id` in `recipe.ts` must match, otherwise the recipe doesn't load.

New recipes and repairs: skill `recipe-author` (`.agents/skills/recipe-author/SKILL.md`).
