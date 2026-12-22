# Notes for Claude

This is a Marrekson repository: a novelist's manuscript and codex, plus the writing app that edits them. The layout and the entry format are in README.md.

- Header field names come from `templates/`. Keep them consistent, because the app and the codex site read them.
- Codex types and their order come from `templates/settings.md` (shared logic in `src/lib/codex-settings.mjs`). Read types from there, not from a hard-coded list.
- Don't change the wording of chapter text in `series/*/*/chapters/` or `books/*/chapters/` unless the writer asks. Header-only edits are fine.
- Entries Claude drafts get `status: draft`. Only the writer marks one `final`.
- Images and music never go in git. Images go in the R2 bucket bound as `MEDIA` (served at `/media/<key>`); music streams from Suno.
- Chapter and book saves from the app carry `[skip ci]`. Expect commits from the app on main, and pull before editing.
- `characters` and `places` in a chapter's header are kept in step with the text by the app; never write them by hand. Hand-added codex links go in `context`, plotlines in `subplots`.
- Book / Series (`src/writer/scope.ts`): a book's `series` field names its series; books under `books/` belong to none. Series are ordered by `number` in `series/<series>/series.md`.
- Dates (`src/writer/dates.ts`) are Earth dates. Vague ones get a soft date for the timeline (`softDate()`): a year is 1 Jan, Early Summer is 1 Jun.
- Type-check the writing app with:
  `npx tsc --noEmit --strict --target es2022 --module esnext --moduleResolution bundler --lib es2023,dom,dom.iterable --skipLibCheck --types vite/client src/writer/main.ts`
- Test locally with `npm run build` and `node dev/server.mjs <folder> 4322`, which serves `dist/` and saves into the folder.
