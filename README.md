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

Built with TanStack Start, SQLite, Drizzle and Better Auth. It runs on Cloudflare,
Vercel, Netlify, Railway, or any server with Docker.

[Customize and extend the template](docs/customization.md) · [Upgrade, verify and roll back](docs/operations.md)

Run `pnpm demo` after installation for a disposable local site. Use `pnpm verify` for lint, formatting, types, database, host and browser checks. Use `pnpm format` to apply formatting.

## On this computer

Needs Node 22.18 or newer and pnpm.

```sh
pnpm install
pnpm dev
```

It prints a link that makes you the owner of the local site. `pnpm dev --ai` adds
search by meaning, which needs a Cloudflare login.

## Online

```sh
pnpm site setup
```

This asks for a name and where the site should run, logs you in there, creates what the site
needs, and prints the link that makes you the owner. If something fails, fix it and run it again.
`--site my-site --on vercel` answers the first two questions.

| `--on` | Database and files | Largest file | Good to know |
|---|---|---|---|
| `cloudflare` | Its own (D1 and R2) | 2 GB, or 1 MB without R2 | Free for most sites. R2 asks for a card |
| `vercel` | Turso, or files in S3 | 50 MB, or 2 GB with S3 | Needs a free [Turso](https://turso.tech) database |
| `netlify` | Turso, or files in S3 | 19 MB | Needs a free Turso database |
| `railway` | A disk | 2 GB | Paid. Run one copy only |
| `vps` | A disk | 2 GB | Any server with Docker and SSH. Needs a domain. One site per server |

```sh
pnpm site deploy --site my-site                  # after changing the code
pnpm site domain add example.com --site my-site  # then follow what it says
```

Deploy with these commands, not by connecting the repository to the host: they also update
the tables of the database.

- **Cloudflare**: domains must be in the same Cloudflare account. Run setup again to add R2 later.
- **Vercel and Netlify**: setup asks for the URL and a token of the database, or creates one if
  Turso's own tool is installed and you want that. Choose a place for it near the site. For files in
  S3, add the `S3_` settings from `.env.example` to `sites/my-site.env` before you upload anything,
  and run setup again. The limit on searches is only rough there.
- **Railway**: the site is built from the `Dockerfile`.
- **Your own server**: point the domain to it first. Setup uploads the code to
  `file-tree-site/<name>` in your home folder there, and Caddy gets the HTTPS certificates. The
  database, files and login key are in the `data` volume; back it up.

Without the CLI, any server or host that builds a `Dockerfile` works:

```sh
echo 'DOMAINS="example.com, www.example.com"' > .env
docker compose up -d
docker compose logs site   # shows the link that makes you the owner
```

Elsewhere, give the image a disk at `/data`, and set `TRUST_PROXY=1` if a proxy is in front of
it. Run one copy only, unless both the database and the files are somewhere else. `.env.example`
lists what else can be set.

### Several sites

Run `pnpm site setup` again with another name. Each site has its own database, files, accounts
and login key, and they all use the code in this folder.

```sh
pnpm site sites         # list them
pnpm site deploy --all  # update all, one after the other; stops if one fails
```

Commands for an online site need `--site`, so that none changes the wrong one. `sites/` is not
in this repository, but keep a copy: another computer needs it to update the same sites. The
`.jsonc` files have no secrets and can be in a private repository. The `.env` files, which only
Vercel and Netlify sites have, are passwords. Keep those in a password manager. `wrangler.jsonc` is the template for all of
them, and setup doesn't change it. A Cloudflare site has:

```jsonc
{
  "account_id": "…",
  "database_id": "…",
  "bucket": "my-site",         // leave out to keep files in the database
  "domains": ["example.com"],
  "rate_limit_id": "4001"      // optional; sites with the same number share their search limit
}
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
pnpm site invite editor --site my-site           # owner, editor or writer; also on the admin page
pnpm site password me@example.com --site my-site # a link for a new password
pnpm site export backup --site my-site           # everything as files
pnpm site import backup --replace --site my-site # and back
```

These use a site that is online. On Railway and your own server, export and import only work
inside the container. Write `--local` in place of `--site` for the site on your computer,
or run them in the container, without either: `docker compose exec site node cli/site.ts invite editor`.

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
| `src/ui`, `src/routes` | the pages; all colors and sizes are at the top of `styles/base.css` | `server`, and types and rules from `content` and `auth` |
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

- Every page includes the listing. Visitors load individual branches on opening and a plain text index on search. Large trees still produce large HTML documents.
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

## Browser tests

Run `pnpm exec playwright install chromium firefox webkit` once, then `pnpm test:browser`.
This builds the Node target and runs Chromium, Firefox and WebKit against a temporary database on
an automatically assigned loopback port. Tests use the notes in `test/fixtures/content/` and discard their edits.

## Cache lifecycle

Structural and public writes use `content/store.ts` to bump the database revision in the same batch.
Draft saves advance a separate `draftRevision`, retaining the public tree and anonymous HTML. On the next read, `content/tree.ts` checks that revision and replaces the snapshot
and its public, preview and draft views if needed. The anonymous HTML cache in
`server/handler.ts` follows the same revision. Each server instance checks independently.

The editor uses a separate version derived from the rendered draft tree.
`content/site-diff.ts` caches that calculation by tree identity and compares the
views before and after a mutation. The browser serializes mutations and applies
their patches. A missing version triggers a full read. If that fails, the editor
keeps the saved change visible and offers a retry until a full read succeeds.

## Measuring tree size

Run `pnpm benchmark` for 100, 500 and 2,000 synthetic notes on temporary local
libSQL databases. Each row shows the first public tree load, median of nine
cached loads, median of five single-note draft saves including patch generation,
and the full uncompressed public JSON size. Compare runs on the same machine.
Network, browser layout, HTML page rendering and host limits are outside this test.
