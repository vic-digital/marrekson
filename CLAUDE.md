# Notes for Claude

This is a Marrekson repository: a novelist's manuscript and codex, plus the writing app that edits them. The layout and the entry format are in README.md.

- Projects (`src/writer/project.ts`, `src/writer/projects-ui.ts`, `functions/api/projects.js`): each project is its own repository with `marrekson.md` at its root (`name`, `words` for chapter / book / series). The app sends `X-Marrekson-Project: owner/name`; without it the functions use `GITHUB_REPO`. `project.ts` loads first and prefixes this browser's saved preferences per project, except the comfort settings (theme, font, Graphics, panel width) unless the project keeps its own look. Pictures go under `projects/<owner-name>/images/…`. Use `W()` and `shortTitle()` for the words Chapter / CH / Book / Series in the interface.
- The index of codex entries, chapter titles and books is built by `src/lib/vault-core.mjs`: from disk at build time (`vault.mjs`) and from the project's GitHub tarball at `/api/index` when the app opens.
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
- Card labels come from position (`labels()` in `src/writer/book.ts`): "12A" after chapter 12, and "33", "34" past the last chapter. `follows: true` on a card (set by "add after this one") gives it a letter there too (32A, 32B). A card with no title shows its label ("MK 2A") everywhere; that default is never written to the file. Cards show only in Plan (board and timeline), never in the chapter list on the left, until "Counts as a chapter" is ticked.
- Demo (`npm run build:demo`, `src/writer/demo.ts`): the same app for anyone to try, with no login or GitHub. It opens on `demo/sample/` and keeps every change in the visitor's browser; visitors can start projects of their own there; pictures and music are off. `scripts/demo-dist.mjs` strips everything else from `dist/`, because the codex pages and index come from this repository's own files and must never be public. Anything new that calls the server goes through `api.ts` and needs an answer in `demoBackend`. Never copy a real project into `demo/sample/`.
