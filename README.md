# file-tree-site

A small website that looks like a file browser. Folders and notes open in place,
search highlights results in the tree, and people with a login edit right on the page.

- Notes with attributes, drafts, history, a trash and conflict warnings
- Owners, editors and writers, invited with one-time links (no email service)
- Search for exact words, and by meaning with a small AI model
- Log in at `/login`. A toolbar switches between preview and edit (Cmd+E or Ctrl+E). In edit,
  click any text, name, summary or attribute to write in it, right on the page. Click elsewhere
  or press Esc when you are done; both save. Cmd or Ctrl+click opens links
- Texts save themselves as drafts. Visitors keep the published text until you publish:
  click the orange `edited` or `draft` in the row
- `[…]` at the end of a row renames, moves, hides, publishes or deletes it, and has its history.
  Editors and owners can undo a deletion right away, or later from the trash
- The preview is what visitors would get if you published everything you edited
- A new name counts at once, also for visitors. Old addresses and links lead to it
- `[upload]` in a folder puts files there. One with the same name goes to the trash
- Images, videos and HTML files: drop or paste them into a text, or type `/` in an empty line for the gallery.
  Click one, then `[replace]`, to change it
- Works on every domain that points to it, with the same accounts
- Readable without JavaScript

Built with TanStack Start, SQLite, Drizzle and Better Auth. It runs with Docker on any
server, or on Cloudflare.

## On this computer

Needs Node 22.18 or newer and pnpm.

```sh
pnpm install
pnpm dev
```

It prints a link that makes you the owner of the local site. `pnpm dev --ai` adds
search by meaning, which needs a Cloudflare login.

## Online with Docker

For a VPS, or any server with Docker. Point your domains at the server, then:

```sh
echo 'DOMAINS="example.com, www.example.com"' > .env
docker compose up -d
docker compose logs site   # shows the link that makes you the owner
```

Caddy gets the HTTPS certificates. The database, files and login key are in the `data`
volume; back it up, or use `export`. `.env.example` lists what else can be set: files in
S3, a Turso database, search by meaning.

The same image works on hosts that build a Dockerfile, such as Railway. Give it a disk at
`/data`, and set `TRUST_PROXY=1` because their proxy is in front of it. Run one copy only,
unless both the database and the files are somewhere else.

## Online with Cloudflare

```sh
pnpm site setup
```

This asks for a name, creates the database and the file storage in your Cloudflare
account, deploys, and prints the link that makes you the owner. If something fails,
fix it and run it again. Videos and files over 1 MB need Cloudflare's file storage (R2),
which is free up to 10 GB but asks for a card. Without it, images are made smaller in the
browser and kept in the database. Run setup again to add R2 later.

```sh
pnpm site deploy                  # after changing the code
pnpm site domain add example.com  # the domain must be in the same Cloudflare account
```

## Editing with Claude

The site is also an MCP server, at `/mcp`. Add `https://your-site/mcp` to Claude as a custom
connector, or run `claude mcp add --transport http my-site https://your-site/mcp` for Claude Code
and then `/mcp` in it to log in. You log in on your own site and agree once.

Claude reads and writes Markdown. The site turns that into its own blocks and leaves the ones
that didn't change as they are. Claude can find and read everything, drafts included, and write
drafts. It can't publish, or move or delete what visitors can see. The history shows what it
wrote as `Your name (Claude)`. Each person connects it for themselves, and can disconnect it on
the admin page, which works at once.

Only apps from claude.ai can connect. To let others in, add their host to `TRUSTED` in
`src/auth/apps.ts`; they need to have a Client ID Metadata Document there. Apps need https,
except on your own computer.

## Commands

```sh
pnpm site invite editor           # owner, editor or writer; also on the admin page
pnpm site password me@example.com # a link for a new password
pnpm site export backup           # everything as files
pnpm site import backup --replace # and back
```

These use the Cloudflare site. Add `--local` for the site on your computer, or run them in
the container: `docker compose exec site node cli/site.ts invite editor`.

## Files

Texts are [Portable Text](https://www.portabletext.org), in the database and in files. An export
is a plain folder that can be imported again: `idea.note.json` is the note `idea`, `.folder.json`
describes the folder it is in, and other files are as they are. A note has `attributes`
and `content`. The attributes `summary` and `date` appear in the list, and anything else is shown
inside the note. `"published": false` marks a draft. `media/` at the top holds the images and
videos that belong to texts: they have no place in the tree.

## Code

| Folder | What it does | Uses |
|---|---|---|
| `src/ui`, `src/routes` | the pages; all colors and sizes are at the top of `style.css` | `server`, and types and rules from `content` and `auth` |
| `src/server` | what pages and browsers can ask for | everything below |
| `src/mcp` | what Claude can do here | `search`, `content`, `auth` |
| `src/search` | search by meaning | `content` |
| `src/content` | notes, files, history and who may change them | `auth`, `db` |
| `src/auth` | accounts, sessions, invitations and connected apps | `db` |
| `src/db` | the tables | |
| `src/platform` | database, files and AI model of each host | `db` |

A test checks these borders. Only `src/platform` knows where the site runs, so another host
means another file there.

`pnpm test` runs the tests on libSQL and on D1. After changing `src/db/schema.ts`, run
`pnpm exec drizzle-kit generate`.

## Features

Owners turn parts of the site on and off on the admin page, without a deploy: off, on, or only for
the team, which is everyone who is logged in. They are listed in `src/content/features.ts`. A new
one needs a line there, and `features.name` where the page decides whether to show it. The code of
a feature that is off still reaches browsers, so this is not a way to keep secrets.

## Good to know

- The whole tree is on every page. That is quick for hundreds of notes, not for thousands.
- Passwords are stretched in the browser (PBKDF2, 600,000 rounds, with a random salt for each
  site), because Cloudflare's free plan allows 10 ms of processor time per request. The server
  stores a salted hash of the result.
- Videos are played as they were uploaded. MP4 with H.264 works in every browser.
- HTML in notes is shown as text, so nobody can add scripts to the site.
- HTML files run where they are shown, with their scripts, in a frame that is shut off from the
  site: no cookies, no `localStorage`, no forms, and no requests except for libraries from jsDelivr
  and cdnjs. Everything else has to be inside the file. In a text, `demo.html#height=30` makes one
  30 lines tall. Owners choose on the admin page who gets this; at first it is only the team.
  For everyone else the files are downloads.
- Links in notes keep working when the note or what it links to moves: the database keeps what they
  point to, and exported files have addresses. Links to nothing are underlined with dots.
