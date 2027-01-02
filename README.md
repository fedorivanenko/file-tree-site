# file-tree-site

[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![React 19](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)](https://react.dev)
[![TanStack Start](https://img.shields.io/badge/TanStack_Start-101828?logo=tanstack&logoColor=white)](https://tanstack.com/start)
[![Vite 8](https://img.shields.io/badge/Vite_8-646CFF?logo=vite&logoColor=white)](https://vite.dev)
[![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)](https://sqlite.org)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-111111?logo=drizzle&logoColor=C5F74F)](https://orm.drizzle.team)
[![Better Auth](https://img.shields.io/badge/Better_Auth-111111?logo=betterauth&logoColor=white)](https://better-auth.com)
[![MCP server](https://img.shields.io/badge/MCP_server-111111?logo=modelcontextprotocol&logoColor=white)](#edit-with-agents)
[![Node.js 22.18 or newer](https://img.shields.io/badge/Node.js_%E2%89%A5_22.18-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Latest release](https://img.shields.io/github/v/release/fedorivanenko/file-tree-site?include_prereleases&label=release)](https://github.com/fedorivanenko/file-tree-site/releases)
[![MIT license](https://img.shields.io/badge/License-MIT-blue)](LICENSE)

> [!WARNING]
> **Public alpha.** Things can still change between versions, so read the [release notes](https://github.com/fedorivanenko/file-tree-site/releases) and [make a backup](docs/operations.md#backups) before you update.

A website organized like a file browser.

Create folders, write notes and upload files. The tree is the navigation.

A small CMS included. You edit the site itself via editor mode.

Built with TanStack Start, SQLite, Drizzle and Better Auth. You can run it locally, on Cloudflare, Vercel, Netlify, Railway or your own server. Several independent sites can run from the same codebase.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/reading-dark.png">
  <img src="docs/images/reading-light.png" alt="A site shown as a file tree, with a note open in place below its row" width="720">
</picture>

## Try it locally

Requires Node.js 22.18 or newer and pnpm.

```sh
git clone https://github.com/fedorivanenko/file-tree-site.git
cd file-tree-site
pnpm install
pnpm demo
```

Open the invitation link printed in the terminal to become the owner. The demo has its own temporary database and files, which are discarded when you stop it. It shows the same content as a new site, with the sounds and videos in `demo/` added.

For a site you want to keep working on:

```sh
pnpm dev
```

Both commands seed an empty site from `content/`. Once the site is seeded, changing those files doesn't change the database. Run `pnpm dev --ai` to enable search by meaning locally.

The [online demo](https://fedorivanenko.github.io/file-tree-site/) shows the same content, but only for reading. It is a copy of the site as plain files, so nobody can log in, and search finds words but not meaning. Every push to `main` updates it on GitHub Pages. You can [do the same with your own site](#static-sites).

## How the site works

- Folders and notes open in place. Search highlights matching entries in the tree and can find notes by meaning as well as by words. Move through the tree with the arrow keys and open `[?]` for all shortcuts.
- Log in at `/login` and press Cmd+E or Ctrl+E to switch between editing and what is published. Click the text, name or attribute you want to change. Clicking away or pressing Esc saves it.
- Changes to note content are drafts. Click the orange `edited` or `draft` indicator to publish. They only show while editing; the published view is what visitors see. Earlier versions are kept. To see them, go back to one, or compare what changed before you publish, turn on History on the admin page; it is off by default.
- If someone else changed the same text while you were writing, you see their version and choose which to keep. Unsaved writing can be recovered after a reload in the same tab.
- Links to missing or hidden entries are listed next to the drafts, so you can fix them.
- The menu at the end of each row lets you move, hide, publish or delete an entry, rename an uploaded file, and see its history if that is turned on. Deleting something published only marks it as `deleted`: visitors see it until you click the mark and publish the deletion, or restore it. Editors and owners can restore deleted entries from the trash. Hiding and moving take effect immediately. Renaming takes effect immediately; old URLs and links keep working.
- Upload ordinary files into folders. They are drafts until you publish them, but a file that replaces a published one is public at once. You can also drop images, videos, sounds and HTML files into notes. Videos and sounds play in place, in a folder or in a note. Select an HTML file in a note to set its height or its ratio, such as 16:9. Click `[+]` beside the line you are writing in, or type `/` on an empty line, to open the media gallery. Select text to make it italic, bold or a link.
- Invite people as owners, editors or writers with one-time links. No email service is needed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/editing-dark.png">
  <img src="docs/images/editing-light.png" alt="Edit mode, with actions to add notes, folders, descriptions and attributes" width="720">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/search-dark.png">
  <img src="docs/images/search-light.png" alt="Search results highlighted in the tree" width="720">
</picture>

The public site is readable without JavaScript, works on phones and has light and dark themes. Dated notes appear in an RSS feed at `/feed.xml`. The site also has a sitemap and generated social cards, and each note or folder can set its own page title and description. On the admin page, owners can see how links to the site will look, choose a social image from the gallery, and enable features for everyone, only logged-in users, or nobody, without deploying again. Navigation and search are available in English and Spanish.

## Put a site online

```sh
pnpm site setup
```

The CLI asks for the site's name and host, sets up the resources it needs and prints an owner invitation. If setup fails partway through, you can fix the problem and run the same command again.

You can also specify the name and host directly:

```sh
pnpm site setup --site my-site --on cloudflare
```

Choose a host based on where you want the database and files to live:

| Host | Database and file storage | Maximum file size |
| --- | --- | --- |
| Cloudflare | D1, optionally R2 for files | 1 MB without R2; 2 GB with R2 |
| Vercel | Turso, optionally S3 for files | 50 MB; 2 GB with S3 |
| Netlify | Turso, optionally S3 for files | 19 MB |
| Railway | Persistent disk | 2 GB |
| VPS | Persistent disk | 2 GB |

Cloudflare domains need to be in the same account; R2 can be added later by running setup again. R2 requires a payment card. Vercel and Netlify need a Turso database. If you want S3 storage, configure the `S3_` variables from `.env.example` in the site's environment file before uploading files and rerun setup.

Search by meaning works out of the box on Cloudflare. Other hosts need Cloudflare credentials for the AI model; see `.env.example`. Without them, search finds exact words.

Railway is paid. On a VPS you need Docker, SSH and a domain pointing to the server. Setup uploads the code and Caddy provisions HTTPS. The VPS setup supports one site per server.

Deploy code changes with:

```sh
pnpm site deploy --site my-site
```

To connect another domain:

```sh
pnpm site domain add example.com --site my-site
```

To update a site to a new [release](https://github.com/fedorivanenko/file-tree-site/releases), get the new code and run the same deploy command. During the alpha, read the release notes and make a backup first.

Use the CLI to deploy, rather than connecting the repository directly to a hosting provider. Deployment also applies database migrations. Afterwards, `pnpm site verify --site my-site` checks the public page, and `pnpm site doctor --site my-site` checks the configuration and database.

### Static sites

If you only want to show a site, you can write it as plain files and put them on any web server, such as GitHub Pages:

```sh
pnpm site static ../public --site my-site --at https://example.com/
```

`--at` is the address where the files will be, which can also be below a domain, like `https://name.github.io/project/`. Instead of `--site`, use `--local` for the site on your computer, or `--from <folder>` for a folder made with `export`. Repeat `--from` to combine several folders.

Only what visitors can see is included. Drafts, hidden entries, accounts and history are left out. With `--site` and `--local`, the title, description, social image and features you chose on the admin page are included too, and old addresses lead to where things are now; an export contains neither. Reading, playing, downloading, searching for words and the RSS feed all work. Logging in, editing, agents and search by meaning need a server. HTML files are left out unless `Live HTML` is on for everyone, because other web servers run them without the limits that this one sets; with `--from` they are always left out.

The files don't change when the site does, so run the command again, into an empty folder, to update them. On Railway and a VPS, run `export` in the container first and use `--from`.

### Docker without the setup CLI

```sh
echo 'DOMAINS="example.com, www.example.com"' > .env
docker compose up -d
docker compose logs site
```

The logs contain the owner invitation on first startup. If you run the image elsewhere, mount persistent storage at `/data` and set `TRUST_PROXY=1` if it's behind a proxy. Run only one instance unless both the database and files are stored externally.

### Several sites

Run setup again with another name. Each site has a separate database, files, users and authentication key; they share the application code.

```sh
pnpm site sites
pnpm site deploy --all
```

Keep a private copy of `sites/` so you can deploy from another computer. The site configuration files don't contain secrets, but the Vercel and Netlify `.env` files do. Store them separately and securely. Use `--site` for commands targeting a particular online site so you don't accidentally change another one. `deploy --all` updates sites in sequence and stops on the first failure.

## Edit with Agents

The site exposes an MCP server at `/mcp`. Any agent that supports remote MCP servers with OAuth can connect. Add this address to it:

```text
https://your-site/mcp
```

Your agent then sends you to the site to log in and approve the connection.

Agents read and write Markdown. The site converts it to Portable Text and preserves blocks that haven't changed. An agent can search and read content, including drafts, and write drafts, but it can't publish, or move or delete public content. Its edits appear in the history as `Your name [agent name]`.

Each user authorizes their own connection and can revoke it from the admin page. Agents choose their own names, so the approval page tells you when a name can't be verified. Connections require HTTPS except on localhost.

## Managing content and backups

```sh
pnpm site invite editor --site my-site
pnpm site password me@example.com --site my-site
pnpm site export ../site-export --site my-site
pnpm site check-backup ../site-export
pnpm site import ../site-export --replace --site my-site
```

`import --replace` moves existing entries to the trash before importing. Review file visibility before restoring an export.

For local data use `--local` instead of `--site` on invite, password, export and import commands. On Railway and a VPS, export and import must run inside the container.

Note content is stored as Portable Text; ordinary uploaded files retain their original formats. The export is a directory of ordinary files, with `*.note.json` for notes, `.folder.json` for folder metadata and `media/` for files embedded in notes. You can import it into another site.

There is an important difference between exporting content and backing up a site: exports don't include accounts, history, trash or unpublished changes to already published notes. They also don't preserve the visibility metadata of ordinary uploaded files. To recover the entire site, preserve the database, file storage, deployment configuration and secrets. See [operations](docs/operations.md) for the backup and restore procedure.

## Customize and develop

[Customization guide](docs/customization.md) covers appearance, navigation, metadata, keyboard shortcuts, localization and extending the template.

The main division in the code is between site behavior and the infrastructure it runs on. Content, permissions and search are shared; database, file and AI model access depend on the host.

| Directory | Responsibility |
| --- | --- |
| `src/ui`, `src/routes` | Pages, editing and navigation |
| `src/server` | Server operations and request handling |
| `src/mcp` | MCP tools |
| `src/search` | Search |
| `src/content` | Notes, files, history, publication and content permissions |
| `src/auth` | Accounts, sessions, invitations and connected apps |
| `src/db` | Database schema |
| `src/platform` | Host-specific database, storage and AI adapters |
| `cloudflare.config.ts` | Cloudflare bindings and limits that all sites share |

To report a security problem, see [SECURITY.md](SECURITY.md).

Dependency boundaries are checked by a test. If you change `src/db/schema.ts`, generate a migration:

```sh
pnpm exec drizzle-kit generate
```

Run the verification suite before deploying:

```sh
pnpm exec playwright install chromium firefox webkit
pnpm verify
```

This checks types, lint, formatting, libSQL, D1, host integration and browser behavior. Use `pnpm format` to apply formatting.

A few implementation details worth knowing when extending it:

- Public changes invalidate the public tree and cached HTML. Draft saves have a separate revision, so editing a note doesn't invalidate what anonymous visitors see.
- Links refer to entries rather than only their paths, so moving notes doesn't break links.
- Uploaded HTML can run in a sandboxed frame, separate from the site's cookies and storage. By default this feature is available only to logged-in users.
- Feature switches control visibility, not whether the corresponding client code is shipped. Don't use them to hide secrets.
- Large trees still produce large HTML documents. `pnpm benchmark` measures local tree loading and draft saves for 100, 500 and 2,000 synthetic notes; it doesn't measure browser rendering or network performance.

For upgrades, deployment checks and rollback, see [the operations guide](docs/operations.md).
