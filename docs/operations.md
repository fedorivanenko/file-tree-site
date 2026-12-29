# Upgrades, verification and recovery

## Versions

Releases follow semantic versioning and are listed on GitHub. During the public alpha they are called `0.1.0-alpha.1`, `0.1.0-alpha.2` and so on, and any of them can change how things work.

To publish one, change the version in a pull request:

```sh
pnpm version prerelease --preid alpha --no-git-tag-version
```

When it is merged, the Release workflow runs all checks, including D1 and the three browsers. If they pass, it tags the commit and publishes a release with notes made from the merged pull requests. A version with a dash is marked as a pre-release. If a check fails, nothing is published: fix it and merge, then start the workflow again under Actions → Release. Publishing doesn't update any site.

Pull requests are grouped in the notes by label: `breaking`, `enhancement`, `bug` and `dependencies`. Leave one out with `skip-notes`.

## Cloudflare tools

`cloudflare.config.ts` has the settings that all Cloudflare sites share, such as bindings and limits. It replaces `wrangler.jsonc`, which nothing reads anymore. If your fork changed that file, move the changes over; `pnpm exec cf migrate --dry-run --wrangler-config FILE` shows which settings need manual work.

`pnpm site deploy` uploads with `cf`, because Wrangler can't upload builds of the current Vite plugin. Wrangler still handles accounts, migrations and data. `cf` gets Wrangler's login, so `wrangler login` is the only one you need. In CI, set `CLOUDFLARE_API_TOKEN` for both. Local data stays in `.wrangler/state`.

## Before you deploy

Record the running Git SHA and provider deployment ID. Check the target with `pnpm site sites`. Run `pnpm site doctor --site NAME` to read the entries table using configured credentials. Use `--local` for the development database. Railway and VPS run the diagnostic inside the deployed container after it has this command. A database read establishes connectivity. A separate upload and read in a disposable environment tests storage write access.

For a fork, keep branding and content commits separate. Fetch your upstream remote, create an upgrade branch from your deployed revision and merge the upstream release there. Review changes to migrations, host settings, defaults and example content. Keep existing migration files and private site settings intact. Install with `pnpm install --frozen-lockfile`. Run `pnpm exec playwright install chromium firefox webkit`, then `pnpm verify`. Test the build against a restored copy before production.

## Backups

```sh
pnpm site export ../release-export --site NAME
pnpm site check-backup ../release-export
```

Choose a fresh private directory. The second command restores into an isolated local database and checks the re-export byte for byte. A content export excludes accounts, history, trash and unpublished edits to already published notes. Ordinary uploaded files also lack visibility metadata in this format. Review file visibility before importing. For full recovery, take a consistent database and file snapshot, preserve deployment settings and secrets separately, and rehearse restoration to a different site. Pause writes while taking coordinated snapshots.

| Host | Data to preserve | Where to check a release |
|---|---|---|
| Cloudflare | D1 and any R2 bucket | Worker version, configured domain and logs |
| Vercel | Turso and optional S3 | Production deployment and domain |
| Netlify | Turso and optional S3 | Published deploy and domain |
| Railway | Persistent data volume and configured external stores | Deployment logs and mounted volume |
| VPS | Docker data directory and configured external stores | Running image, Caddy and domain |

## Deploy and verify

Use `pnpm site deploy --site NAME` from the reviewed commit. This can apply migrations. Then run `pnpm site verify --site NAME`. The smoke test checks the response and rendered listing. Confirm a known note, download, login and search separately. Check a private window for draft isolation. For a failed request, retain the response header `x-request-id`. Set `SITE_METRICS=1` in runtime variables for JSON timing records and a Server-Timing header. The timer covers response creation, excluding streamed body transfer.

## Roll back

1. Pause writes. Record the failing revision, migration level and last verified snapshot. Preserve a separate snapshot of current data before restoring anything.
2. Check whether the previous application can read the current schema. For a compatible code-only rollback, restore the recorded provider deployment or image with its original settings. Keep the existing data bindings. Where the host requires a rebuild, create a Git worktree at the recorded SHA, provision the same private site settings, install its locked dependencies and deploy that site from the worktree. Inspect its migration commands first.
3. If older code cannot read the current schema, restore the matching database and storage snapshots into isolated resources. Verify the old release there and reconcile newer writes before switching traffic. Never rerun older migrations as a downgrade procedure.
4. Run the smoke test from a checkout containing `site verify`. Confirm login, published content, hidden content and a file range request before enabling writes. Record the recovered SHA and any data reconciliation.

## Test budgets

`pnpm benchmark` checks cold tree creation, draft patch generation and public JSON size on local libSQL. `pnpm benchmark:browser` builds Node and starts disposable Chromium fixtures of 100, 500 and 2,000 notes. It measures keyboard readiness, first exact match, DOM size and raw HTML bytes with a 375px viewport. CI doesn't run either benchmark, so run them before releasing changes to the tree or search. The initial guardrails allow 8 seconds to readiness, 5 seconds to search and 100 KB plus 3.5 KB per note for HTML. Compare medians on consistent hardware before tightening them. A narrow viewport does not simulate a phone CPU.
