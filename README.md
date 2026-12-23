# file-tree-site

A small website that looks like a file browser. Folders and notes open in place,
search highlights results in the tree, and people with a login edit right on the page.

- Notes are Markdown with drafts, history, a trash and conflict warnings
- Owners, editors and writers, invited with one-time links (no email service)
- Search for exact words, and by meaning with a small AI model
- Log in at `/login`. A small toolbar then switches between editing and a preview of what visitors
  see, with your open edits in it (Cmd+E or Ctrl+E)
- Images and videos, uploaded in the browser and played in the tree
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

An export is a plain folder of `.md`, `.txt` and other files. `.folder.md` describes the
folder it is in. The lines between `---` at the top of a note are its metadata:
`summary` and `date` appear in the list, `published: false` marks a draft, and anything
else is shown inside the note.

## Code

| Folder | What it does | Uses |
|---|---|---|
| `src/ui`, `src/routes` | the pages; all colors and sizes are at the top of `style.css` | `server` |
| `src/server` | what pages and browsers can ask for | everything below |
| `src/search` | search by meaning | `content` |
| `src/content` | notes, files, history and who may change them | `auth`, `db` |
| `src/auth` | accounts, sessions and invitations | `db` |
| `src/db` | the tables | |
| `src/platform` | database, files and AI model of each host | `db` |

A test checks these borders. Only `src/platform` knows where the site runs, so another host
means another file there.

`pnpm test` runs the tests on libSQL and on D1. After changing `src/core/schema.ts`, run
`pnpm exec drizzle-kit generate`.

## Good to know

- The whole tree is on every page. That is quick for hundreds of notes, not for thousands.
- Passwords are stretched in the browser (PBKDF2, 600,000 rounds, with a random salt for each
  site), because Cloudflare's free plan allows 10 ms of processor time per request. The server
  stores a salted hash of the result.
- Videos are played as they were uploaded. MP4 with H.264 works in every browser.
- HTML in notes is shown as text, so nobody can add scripts to the site.
- Moving a note does not update links to it. Broken links are underlined with dots.
