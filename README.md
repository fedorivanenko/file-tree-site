# file-tree-site

A website organized like a file browser. 

Create folders, write notes and upload files. The tree is the navigation.

A small CMS included. You edit the site itself via editor mode.

Built with TanStack Start, SQLite, Drizzle and Better Auth. You can run it locally, on Cloudflare, Vercel, Netlify, Railway or your own server. Several independent sites can run from the same codebase.

## Try it locally

Requires Node.js 22.18 or newer and pnpm.

```sh
pnpm install
pnpm demo
```

Open the invitation link printed in the terminal to become the owner. The demo has its own temporary database and files, which are discarded when you stop it.

For a site you want to keep working on:

```sh
pnpm dev
```

Both commands seed an empty site from `content/`. Once the site is seeded, changing those files doesn't change the database. Run `pnpm dev --ai` to enable search by meaning locally.

## How the site works

- Folders and notes open in place. Search highlights matching entries in the tree and can find notes by meaning as well as by words.
- Log in at `/login` and press Cmd+E or Ctrl+E to switch between preview and editing. Click the text, name or attribute you want to change. Clicking away or pressing Esc saves it.
- Changes to note content are drafts. Click the orange `edited` or `draft` indicator to publish. Preview shows the site as it would look if your edits were published.
- The menu at the end of each row lets you move, rename, hide, publish or delete an entry and see its history. Editors and owners can restore deleted entries from the trash. Renaming takes effect immediately; old URLs and links keep working.
- Upload ordinary files into folders, or drop images, videos and HTML files into notes. Type `/` on an empty line to open the media gallery.
- Invite people as owners, editors or writers with one-time links. No email service is needed.

The public site is readable without JavaScript. Owners can configure site metadata and enable features for everyone, only logged-in users, or nobody, without deploying again.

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

Railway is paid. On a VPS you need Docker, SSH and a domain pointing to the server. Setup uploads the code and Caddy provisions HTTPS. The VPS setup supports one site per server.

Deploy code changes with:

```sh
pnpm site deploy --site my-site
```

To connect another domain:

```sh
pnpm site domain add example.com --site my-site
```

Use the CLI to deploy, rather than connecting the repository directly to a hosting provider. Deployment also applies database migrations.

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

The site exposes an MCP server at `/mcp`. Add `https://your-site/mcp` as a custom connector in Claude, or use Claude Code:

```sh
opencode mcp add --transport http my-site https://your-site/mcp
```

Then use `/mcp` in your agent to connect your account.

Agents reads and writes Markdown. The site converts it to Portable Text and preserves blocks that haven't changed. An agents can search and read content, including drafts, and write drafts, but it can't publish or move or delete public content. Its edits are attributed to your account as `Your name (agent)`.

Each user authorizes their own connection and can revoke it from the admin page. Only apps from claude.ai are trusted by default. Additional client metadata hosts must be explicitly allowed in `src/auth/apps.ts`. Connections require HTTPS except on localhost.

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
