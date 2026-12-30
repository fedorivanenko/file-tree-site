# Make the template yours

Run `pnpm install` and `pnpm demo`. Open the printed link to create a temporary owner. Stop the demo with Ctrl+C to discard its database and files. Use `pnpm dev` for a persistent workspace. Both seed empty sites from `content/`. Once seeded, editing those files leaves the database untouched.

## Identity and appearance

1. Owners can set the site title, homepage description and social image in Admin → Site metadata, and see there how a link to the site will look. The image comes from the gallery, or is uploaded there; PNG, JPEG, WebP and GIF work, and 1200 × 630 fits best. These overrides go live on save. Clear them to use the homepage heading, summary and default image. Advanced contains the preferred domain for sites with multiple addresses.
   For notes and folders, search engines and shared links use the heading and summary. To use something else, click `[+ attribute]` and write `meta.title: …` or `meta.description: …`, then publish. These two attributes are not listed on the page; add one again to change it.
2. In `src/ui/template.ts`, select `paper`, `ocean` or `default`. Change the icon paths to files under `public/`. Use root-relative paths such as `/brand.svg` for the SVG and `/card.png` for a 1200 × 630 social image. Leave `socialImage` empty for generated cards. The description setting fills missing summaries. These settings ship to browsers.
3. Change font, colors, line height and indentation in `src/ui/styles/base.css`. The inset of nested entries uses character widths. Check long names on a phone and focus outlines in both color modes. Adjust components in `styles/tree.css`, `prose.css`, `editing.css` and `touch.css`. Preserve the import order in `style.css`.
4. Change `keys.search` to a printable character and `keys.edit` to a lowercase letter used with Ctrl or Cmd. Avoid browser shortcuts. The gallery slash inside the editor remains independent.
5. Set `locale` to `es` for Spanish navigation and search or `en` for English. Extend `src/ui/labels.ts` and the locale union for additional languages. Help paragraphs, editor, admin and server errors still use English. Authors control note language.
6. Run `pnpm test:browser` after changing appearance. Review screenshots before updating intentional changes with `pnpm exec playwright test --project=chromium --update-snapshots` against a fresh Node build. Keep the default English fixture tests in sync if you change labels or keys.

## Writing and moving content

A folder has a `.folder.json`. A note called `hello.note.json` opens at `/hello/`. Put ordinary files beside them. Dated notes start with YYYY-MM-DD. A minimal draft looks like this.

```json
{
  "published": false,
  "attributes": [],
  "content": [
    {
      "_type": "block",
      "_key": "p1",
      "style": "normal",
      "markDefs": [],
      "children": [{ "_type": "span", "_key": "s1", "text": "Hello", "marks": [] }]
    }
  ]
}
```

Omitting `published` publishes on import. Use unique stable keys inside arrays. Each attribute pairs a name with a single line block. See `content/notes/` for dates, summaries and relative links. Text supports headings, quotations, lists including tasks, links, marked spans, code, rules, tables and media. Keep addresses relative to the containing folder or use a site path. The editor lists unresolved references under Drafts. Add meaningful image descriptions when inserting images. Use blank descriptions for decoration.

Esc saves a draft. Save status applies to the note body. Recovery uses session storage per account and entry. Reopen the note in the same tab after a reload. Closing the tab can discard that copy. Never rely on local recovery as a backup. A public rename, move, deletion or upload can affect readers immediately.

## Extending the application

- **A block**. Start with `src/content/schema.ts` and define the Portable Text fields. Check accepted shapes in `document.ts`. Add rendering in `render.ts` with escaped text and validated URLs. Add editing controls in `src/ui/blocks.tsx` and insertion in `writer.tsx`. Check Markdown conversion, link traversal and plain-text search. Test save, publish, history and export followed by import. A block containing links also needs a move test.
- **A feature**. Add its title, description and initial state in `src/content/features.ts`. Guard its controls and server behavior. Check old deep links, disabled search, team preview and logged-out rendering. Authorization lives in server operations.
- **A file provider**. Implement `Files` in `src/platform/types.ts`. Include byte ranges and the maximum file size. Support abort and retry when implementing multipart storage. Register it in the host factory and the storage cases in `test/files.test.ts`. Keep the CLI export path connected to the same store.
- **A host**. Implement runtime bindings under `src/platform`, add the build target in `vite.config.ts`, implement setup and deployment in `cli/hosts`, and test the built bundle in isolation.
