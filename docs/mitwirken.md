---
title: "Contributing to Abgeholt: branches, checks, review"
description: >-
  How a contribution to Abgeholt comes about: taking on a task, branches, titles and commits, working with AI agents,
  automatic checks, issues, accepting contributions and review.
---

# Contributing

**You don't have to code.** Reporting bugs, correcting the docs and testing new versions helps just as much. An [issue](#issues-schreiben) is enough.

Before every push, run the same checks as the CI; the commands are in the skill [`checks`](https://github.com/Speicherstadt/abgeholt/blob/main/.agents/skills/checks/SKILL.md). Whatever was skipped belongs in the pull request description.

- One pull request, one topic; it carries only its own commits.
- **Cleaning up is part of it (boy-scout rule):** whatever you notice in the files you touch while working, such as a flaky test, a function that is too long or dead code, gets improved in the same pull request and listed in the description under `## Aufgeräumt`. The behavior doesn't change, the tests show it; a flaky test is fixed at its cause, not weakened. Not beyond the files you touch.
- **Tests for what changes.** A bug fix starts with a test that fails (if the cause is unclear, skill `fehler-eingrenzen`). The expected value comes from a source independent of the code, such as an example from the standard or a case calculated by hand; a test that computes it the same way as the code can never fail.
- **The docs in `docs/`** that describe the behavior, in the same pull request, short and for humans; steps for agents belong in a skill, internals of a script in its comments. The README only when an area is added or removed.
- **Changes to the look** with before and after screenshots in the description; the “before” images are taken before the first change.
- **Interface texts in both languages** (`messages/de.json`, `messages/en.json`).
- **Language:** README, CONTRIBUTING and the docs are in English; a recipe that needs one country's page of a portal (text in selectors, dates or amounts, a page address for that country) lives under `recipes/<country>/<name>/` with the two-letter country code, so its id ends in `-<country>` (the id comes from the folder: `recipes/de/amazon/` is `amazon-de`, `recipes/uk/amazon/` would be `amazon-uk`), its name is the portal's name without the country (the catalog shows the country as a badge), and its README is in that country's language, German under `de/`; recipes that work for every country live under `recipes/global/<name>/` with an English README; AGENTS.md, DESIGN.md, the skills, SECURITY.md, the code of conduct and the issue forms stay German for now; titles, descriptions, commits and code comments are in German (older comments and commits may be English); identifiers are English: functions, variables, parameters, types, components, file names, message keys, and the public names (MCP tools and their parameters, API paths and fields, environment variables, stored keys, tables and columns). Test names are German like comments. Text a user sees in a recipe (step names in `ctx.step`, error messages) is in the recipe's language: the country's language under `recipes/<country>/`, English under `recipes/global/`. Abgeholt's own lines in a run (its steps such as checking the login, the number of invoices found, its errors) exist only in German and English: German for a recipe whose browser speaks German (`-de`, `-at`, `-ch`), English for every other recipe, including one in another country's language (`src/recipe/run-texts.ts`). A recipe ID is the portal's name, plus the country for a country folder. A German internal name in a line you change anyway is renamed with it; public names change only in a pull request of their own, with docs and `## Für das Release`. Issues are written in German; if you don't speak German, English is fine too.
- **No real data:** no invoice numbers, names or recordings from real accounts in the repo; screenshots only with sample data (`bun run screenshots`). On GitHub, “Screenshots erneuern” runs after each successful release if something that shapes the look (`src/ui`, `messages`, `public`, the recipes, the targets or `scripts/screenshots.ts`) changed since the last images, and commits changed images directly to main; in between start it by hand under Actions › “Screenshots erneuern”.
- **Recipes:** test them on the real portal and state in the description what was checked (number, period, without numbers).

## Taking something on { #etwas-uebernehmen }

If you want to help build, pick a task on the [board](https://github.com/orgs/Speicherstadt/projects/8):

1. **Pick:** a card from “Geplant”, ideally near the top, because the order is the priority. Issues with the label `einstieg` are good for getting started. A proposal without an issue gets an issue first. A new recipe for a portal also works without an issue: skill `recipe-author`.
2. **Take it on:** comment a line `/übernehmen` in the issue, preferably with a short plan below it. The “Übernehmen” workflow assigns the issue to you, moves the card to “In Arbeit” and confirms it in the issue; you don't need write access for that. It declines with a reason if the issue is already taken, has no card yet or is already done.
3. **Follow-up and release:** if for 14 days there is neither a pull request with `Refs` or `Umgesetzt` nor a comment from you, the workflow asks in the issue; if nothing comes for seven more days, it removes the assignment and the card goes back to “Geplant”. If you want to stop, comment `/freigeben`.
4. **Build:** as described below, with `Umgesetzt #…` in the description and, before “Ready for review”, the [self-check](#beitraege-annehmen).

## Branches, titles and commits { #branches }

- **Branch:** If you have write access, create the branch in the repository; everyone else in their fork. Nobody pushes directly to `main`, except to repair a red `main` ([Who merges what](#wer-mergt-was)). Before every push, check whether the branch's pull request is still open; if it has been merged, start fresh from `origin/main`.
- **Draft:** A pull request stays a draft as long as it is still being worked on. Collect commits and push them together; the whole organization shares the runners.
- **Title:** `Bereich: was sich ändert (#Issue)` (area: what changes), for example “Export: PDF mit Lesezeichen (#104)”; the number only if there is an issue, and every one from `Umgesetzt #…` belongs in it. The area is one to three words, capitalized, without a period at the end. Pull requests are merged by **squash**; the title becomes the commit on `main`.
- **Description:** On squash, it becomes the message of the commit on `main` (repository setting: “Default to pull request title and description”). So it matches the current state until the merge: if a push changes what the pull request does or how it was checked, the description changes with it. It describes the result, not the path.
- **Sections of the description**, where they apply: `## Aufgeräumt` (boy-scout rule), `## Neue Abhängigkeiten` (per package: what for, why your own code isn't enough, license, how many packages it brings along), `## Für das Release` (what someone needs to know or do when updating).
- **Issues in the description:** `Umgesetzt #…` if the pull request finishes the issue, otherwise `Refs #…`. Several as a list: `Umgesetzt #12, #13`. Never `Closes` or `Fixes`: GitHub would close the issue at the merge already, but users only get it with the release.
- **Commits in the pull request:** preferably in the style of [Conventional Commits](https://www.conventionalcommits.org/en/) (a recommendation, not checked).

### From issue to release { #vom-issue-zum-release }

Merged with `Umgesetzt`, an issue is fully built; it is closed with the release that contains it.

The board moves the card forward, never back: issue assigned or pull request with `Refs`/`Umgesetzt` opened → “In Arbeit”; merged with `Umgesetzt` → “Im nächsten Release”; the issue closed with the release → “Erledigt”. Whatever the automation doesn't see is handled by the skill `board-pflegen`.

A release is made with the button **Actions › Bump version › Run workflow** on `main`: it bumps the version in
`package.json` (patch, minor, major or a release candidate), commits, tags `vX.Y.Z` and starts
`release.yml`. That builds Abgeholt as a single file for Linux, Windows and macOS, plus an AppImage for Linux, and
creates the GitHub release with checksums.

## With AI tools { #ki-werkzeuge }

Working with AI agents is explicitly fine, with any tool. For transparency, it is marked: in the commit with `Co-Authored-By: <tool or model> <address>`, in the description with a line like “🤖 Generated with <tool>”. Whoever submits the pull request remains responsible for its content.

The rules for agents are in [`AGENTS.md`](https://github.com/Speicherstadt/abgeholt/blob/main/AGENTS.md), the steps for recurring tasks in the skills under `.agents/skills/`. Most of them come from the [Werkbank](https://github.com/Speicherstadt/werkbank) and are the same in all projects; changes to them belong there.

## Automatic rule checks { #automatische-pruefungen }

The “PR-Regeln” workflow from the Werkbank checks every pull request, drafts included, and writes the result as one comment that changes with every push. It is configured in `.github/werkbank.json`.

| Rule | Effect |
| --- | --- |
| Title `Bereich: was sich ändert`, `(#Issue)` for every issue from `Umgesetzt` | Error |
| Issues with `Umgesetzt #…` or `Refs #…`, not `Closes` or `Fixes` | Error |
| New dependency in a `package.json` | Notice, error without a reason under `## Neue Abhängigkeiten` |
| Skills: description at most 320 characters, main part at most 1,500 words, every file under `references/` mentioned; `AGENTS.md` names every skill | Error |
| Code without a change in `docs/`, `fix` commit without a test | Notice |
| Function over the limit new or grown, old large file grows considerably, docs page too long | Notice |
| Sensitive paths (`heikel`): merge only after an “OK” from the maintainer | Notice |
| Pull request from outside: bring a self-check and an independent review | Notice |
| CI: types, Biome (warnings are errors), module boundaries, recipe size (at most 800 lines), no Solid 1.x forms, knip, tests, build, shared checks (file size, import cycles, texts translated) | Error |

Before pushing, `bun <werkbank>/werkzeug/pr-regeln/pruefen.ts --titel "…" --beschreibung <datei>` reports the same in under a second (skill `beitrag`).

### When a check fails { #wenn-eine-pruefung-anschlaegt }

Title, issue references and dependencies say in the message itself what to do. A new function, or one that has grown over the limit, is split before the merge; a reason in the description isn't enough there. For the other notices (code without docs, fix without test, large file, long page): fix it, or the reason goes in the description.

## Writing issues { #issues-schreiben }

An issue covers one topic and fits on one or two screens. Questions belong in Discussions, confirmed bugs and concrete requests in issues. Larger plans and issues from agents are structured into **Anlass** (occasion), **Stand** (current state, checked on the current `main`, with links), **Vorschlag** (proposal, with limits), **Akzeptanzkriterien** (acceptance criteria, three to six checkable items as `- [ ]`) and **Bezug** (related issues, sources). Agents only create issues when told to; the steps are in the skill `issue-schreiben`.

Labels: the type (`fehler`, `wunsch`, `frage`, `technik`, `doku`) and `einstieg` for small, well-defined things. Plus `rezept` for new or broken recipes.

## Accepting contributions { #beitraege-annehmen }

Before a pull request goes into [review](#review), no matter who wrote it, someone who didn't write it answers four questions, each with evidence (place in the diff, sentence from the source, rule):

1. **Do we want this?** It fits the project, has an issue (otherwise the maintainer decides first), and the benefit outweighs the lasting burden of every setting, dependency and special case.
2. **Built according to the sources and correct?** Every detail decided by a source (standard, format, reference implementation) is in a comment with its source. Whoever checks reads the source themselves and recalculates a typical case and an edge case against the tests.
3. **The simplest and best solution?** Every part of the diff serves an acceptance criterion or is cleanup; no abstraction with one user, no setting just in case. If a rework replaces a path, the old one goes, unless a named reason speaks against it. This only counts as a finding with a concretely named better way.
4. **According to our rules?** This page and the project's conventions.

**Self-check:** Contributors answer the four questions themselves before “Ready for review” (skill `beitrag-pruefen`), in a fresh agent or by someone else, and post the result as a comment. Then they also bring the independent review. For contributors without write access, we only check once both are there. The skill `prs-abarbeiten` works through all open pull requests one after another.

## Review { #review }

Every pull request with code gets an independent **TDD review** (skill `tdd-review`) before the merge, every one with Markdown a **docs check** (skill `doku-pruefen`); with both, both run side by side.

1. **Independent:** Whoever wrote the code doesn't review it. An agent that helped write it starts a new one without this history.
2. **Only with a red test:** Only a test that fails on the pull request's state is a finding. Style and names are not.
3. **Red → Green:** Test and fix as separate commits on the pull request's branch. Don't weaken tests, don't rewrite contributors' commits.
4. **Green:** Targeted locally, the full suite in the CI. Restart a job only for a recognized infrastructure error, at most once.

### Rounds { #runden }

One; a second only if the first brought code fixes. At most four, and more only after a serious finding.

### Docs check { #doku-pruefung }

There is no red test for Markdown: a finding needs a quote and the evidence against it (code, source, another place). The check is whether it is correct, short, and states every rule in only one place.

### Who merges what { #wer-mergt-was }

| Change | Merged |
| --- | --- |
| Everything after review with green CI | by squash, by the maintainer or, with their consent, by a collaborator |
| Sensitive (`heikel` in `.github/werkbank.json`) | only after an “OK” from the maintainer on a short summary with source |
| Without an issue, fundamental decision, rejecting | the maintainer decides first |
| Release | only after an explicit “OK” from the maintainer (skill `release`) |
| Repair of a red `main` | directly on `main`, by the maintainer or on their instruction: only what makes the check green again, no test weakened |
| Red CI caused by the pull request, code without TDD review, Markdown without docs check | not |
