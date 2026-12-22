# Marrekson

A writing app for novelists, with a codex (story bible) built in. You write chapters in the browser. Every character, place and other entry in your codex is colored in the text as you type. A board, a timeline and family trees help you plan.

Your work is plain Markdown files in your own GitHub repository, so nothing is locked in. You can open the same files in Obsidian or any text editor.

## What it does

- **Write**: a distraction-free chapter editor. Codex names are colored as you type; hover one for a quick card. There's a Chapter view or a whole-Book view, Focus mode, pictures beside paragraphs, comments, and Export to Word, EPUB, PDF or Markdown.
- **Plan**: a **Board** of chapters and planning cards (List, Mini cards, Index cards, Full cards or a Bulk grid), and a **Timeline** with one column per character, place or event.
- **Codex**: entries A to Z, plus **Trees**, family trees drawn from parents, spouses and children.
- **Book / Series**: show one book, or every book in a series, in the chapter list, the board and the timeline.
- **Side panel**: Card (a chapter's or card's details), Codex, Scraps (cut text, notes and comments) and Search.
- **Dates**: type them the way you think: `12 Sep 1911`, `12–15 Sep 1911`, `Spring 1911`, `~1912`. Vague dates still find a place on the timeline.

## Projects

One Marrekson app can hold many projects. Each project is its own GitHub repository, so its writing, codex, timeline, trees and scraps never mix with another project's. The switcher beside the logo lists your projects and opens one.

- **+ New project**: create an empty private repository on GitHub, give the app's GitHub token access to it, then pick it in the app and name the project. The app fills it with the codex types, blank templates and a first book.
- **Project settings**: the project's name and the words it uses. A screenplay might say Scene and Script; a comic might say Issue, Volume and Universe in place of Chapter, Book and Series.
- **Kept per project**: everything in its repository, plus this computer's choices for that project (which names are colored, the open book, board size, timeline columns). Pictures go in a folder of their own in the picture storage.
- **Shared by every project**: your theme, font and text size, Graphics on or off, and the side panel's width. Tick "This project keeps its own look" in Project settings to give a project its own.

A project is any repository with a `marrekson.md` at its root (its settings file). The app's own repository is a project too: it holds the sample.

## How your files are laid out

| Folder | What it holds |
| --- | --- |
| `series/<series>/series.md` | A series: its `name` and `number` (the order series are listed in). |
| `series/<series>/<book>/` | A book in that series: `book.md`, `chapters/` and `cards/`. Its `book.md` names the series in `series:`. |
| `books/<book>/` | A book that belongs to no series, laid out the same way. |
| `codex/<type>/` | One file per codex entry, such as `codex/characters/anna.md`. |
| `scrapyard/` | Scraps of cut text, plus `notes/` and `comments/`. |
| `templates/` | The blank entry for each codex type, and `settings.md` (the codex types and their colors, changed from ⚙ Settings in the app). |
| `marrekson.md` | The project's name and its words for Chapter, Book and Series (changed from Project settings). |

A book's `story` list in `book.md` is its reading order. Lines written `section: Part One` are section headings. Chapter numbers and titles ("Chapter 3: Anna 2") are rebuilt from that order and each chapter's point of view.

The repository starts with a small sample: the series *The Lantern Road*, its book *The Harbor Light* with two chapters and a planning card, a standalone book, and a few codex entries. Rename them or delete them once you've added your own.

## Codex entries

Each entry is a Markdown file. The header between the `---` lines holds the facts; your notes go underneath. Link to another entry with double brackets, such as `[[anna|Anna]]`.

- Characters have a `role`: `primary`, `secondary`, `tertiary` or `incidental`. Primary characters get their own columns on the timeline and their own lanes on the board, unless a book lists its own `leads`.
- `secondary_to: "[[anna|Anna]]"` files an entry under a primary character and gives it that character's secondary look.
- `track: false` stops an entry from being colored. `match_case: false` colors it in any capitalization. `exclude` lists phrases that contain the name but mean someone else.
- Family links come from `parents`, `adoptive_parents`, `spouse` and `children`. A link on either side counts.
- Events with a `date`, `place` and `participants` appear on the timeline. Events tagged `real-world` fill its History column.

## Setting up your own copy

You need free accounts with **GitHub** and **Cloudflare**. Setup takes about 20 minutes.

1. **Make your repository.** On GitHub, create a new **private** repository from this one (use the template button, or download it and upload it).
2. **Make a GitHub token** so the app can save your work. Go to GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token. Under Repository access, choose **Only select repositories** and pick this repository (add each project's repository here later). Under Permissions, give it **Contents: Read and write**. Copy the token.
3. **Create the Cloudflare Pages project.** In Cloudflare, go to Workers & Pages → Create → Pages → Connect to Git, and pick your repository.
   - Build command: `npm run build`
   - Build output folder: `dist`
4. **Add the settings.** In the Pages project, open Settings → Variables and secrets and add:
   - `GITHUB_TOKEN` (as a secret): the token from step 2.
   - `GITHUB_REPO`: `your-github-name/your-repository-name` (this app's repository; other projects are found by the switcher).
   - `GITHUB_BRANCH` (optional): defaults to `main`.
5. **Storage for pictures** (optional, but needed for covers, codex images and pictures beside paragraphs). In Cloudflare, go to R2 → Create bucket (any name). Then in the Pages project, open Settings → Bindings → Add → R2 bucket, with the variable name `MEDIA`, and choose that bucket.
6. **Lock it so only you can get in.** In Cloudflare Zero Trust, go to Access → Applications → Add an application → Self-hosted. Enter your Pages address (such as `your-project.pages.dev`) and add a policy that allows only your email address. The app's save functions refuse any request that didn't come through this sign-in.
   - Optional, for stricter checks: add `ACCESS_TEAM_DOMAIN` (such as `yourteam.cloudflareaccess.com`) and `ACCESS_AUD` (the application's Audience tag) to the Pages settings.
7. **Redeploy** (Deployments → Retry deployment) so the new settings take effect. Then open `https://your-project.pages.dev/write/`.

Chapter saves from the app are marked `[skip ci]`, so they don't rebuild the site. Codex saves do rebuild it, which takes a minute or two.

## Music (optional)

A codex entry's `music` field can list Suno song or playlist links. The ♪ player streams them from Suno; nothing is downloaded or stored.

## A demo for others (optional)

The same app can run as a public demo that anyone can try, with no login. It opens on the sample story in `demo/sample/`, and a visitor can also start a book of their own. Everything they write stays in their own browser. "Start over" brings the sample back.

"Download project" gives a .zip of every file in the open project. To move it into the full app, unzip it, upload the contents to an empty private repository, and give the app's GitHub token access to that repository. It then appears in the project menu.

Make a second Cloudflare Pages project from this repository with the build command `npm run build:demo` and the output directory `dist`. It needs no variables, storage or Access rules. Don't give it the GitHub token.

## Trying it on your own computer

```
npm install
npm run build
node dev/server.mjs . 4322
```

Then open http://localhost:4322/write/. The local server saves straight into the folder you name, with no GitHub or Cloudflare needed. Add a third folder (`node dev/server.mjs . 4322 ../projects`) and each folder inside it acts as a repository you can turn into a project.

The codex website at `/` (outside the writing app) is built from this repository's own codex. Other projects' codexes are in the app's CODEX view.
