# VaultCMS

Write Markdown, organize Obsidian vaults and publish selected notes, diagrams and media. Choose where you edit and where readers visit. You control your files and hosting accounts.

[Install and secure VaultCMS](SELF-HOSTING.md) · [Migrate existing accounts](SELF-HOSTING.md#existing-installations) · [Run locally](apps/README.md#run-locally) · [Publishing guide](apps/README.md#knowledge-explorer) · [Obsidian desktop](STUDIO.md)

## Choose an installation

| Workflow | Private content | Publishing |
| --- | --- | --- |
| [Desktop / Obsidian](STUDIO.md) | Local vault and attachments | Desktop review, static site and Wrangler tools |
| [Self-hosted](SELF-HOSTING.md) | Browser editor, Node and MongoDB; local disk, S3, MinIO or R2 | Server reader, static ZIP or connected Cloudflare site |
| [Cloud](SELF-HOSTING.md#cloud-profile) | Same browser editor on a managed Node host, MongoDB and private S3/R2 or text only | Same destinations as self-hosted |

Both browser profiles require a single owner, MFA, operator access and two separate HTTPS hostnames. On a fresh installation you can [enroll the owner in a browser](SELF-HOSTING.md#browser-owner-setup) with a temporary setup service. A managed host can provide the hostnames if it satisfies the [login privacy requirements](SELF-HOSTING.md#https-and-login-privacy). Cloudflare can host the public site on its own HTTPS address while the editor is asleep. Provider accounts, quotas and costs depend on your choices. No central VaultCMS sign-in is required.

[Private storage](STORAGE.md) supports multiple named S3 and R2 connections, per-connection quotas and reviewed offline transfers. Choose a destination for new attachments in **Media library**.

[Portable encrypted backups](BACKUPS.md) move the owner's workspaces, drafts, history and media to a fresh browser installation. Restored websites stay private until reviewed and published again.

**Independent publishing is in development.** [Download a reviewed site for Netlify, Vercel or Render](HOSTING.md#publish-a-static-site) without giving VaultCMS provider credentials. A plain ZIP works with other static hosts. Connected Cloudflare Pages and Workers integrations have local fixture coverage; verify them with a disposable project before relying on them. See [configuration and limits](SELF-HOSTING.md#independent-publishing).

The experimental [Cloudflare Worker + D1 reader](D1.md) serves a reviewed text site with clean note URLs, optional RSS and a sitemap. It accepts up to 1 MiB of public JSON without attachments. Private editing and owner authentication remain on Node and MongoDB.

The experimental [Render and Railway editor templates](HOSTING.md#run-a-private-editor) require private networking, a separately operated HTTPS proxy and a pre-enrolled owner. Public provider domains are suitable for reviewed static sites. Keep the private editor off provider HTTP endpoints that record request paths.

**GitHub workflows (experimental):** [Exchange reviewed documents with a private repository](GITHUB.md#private-document-exchange) from the browser editor, or [build a text-only site in GitHub Actions](GITHUB.md#browser-only-publishing) with a separate approval for GitHub Pages. The Actions template needs a published source revision containing the new builder. Neither workflow has been tested against a live GitHub installation.

## Beta update · Explorer, Obsidian, Canvas, knowledge maps, and RSS

- **Organize a whole vault.** [Explorer](apps/README.md#organize-a-vault) shows notes, folders, Canvas boards, Bases and attachments. Drag to reorder, use the row menu to move or rename, or select multiple items. The reviewed order carries through to the published directory and note navigation.
- **Check Canvas attachments before publishing.** Studio resolves unique bare image names against selected media, flags missing files and lists live paths omitted from the draft. The website adds full-screen boards, linked folder breadcrumbs and an image gallery.
- **Update an existing vault.** Choose **Import files** in Explorer, review new and changed files, and replace or keep both versions of Markdown, Canvas and Base documents. Replacements keep history. Nothing goes live until you publish.
- **Route Canvas arrows.** Choose smooth, straight or right-angle connections, adjust endpoints and reverse arrows. The editor, reader and image exports share the routing logic.
- **Open a board in Obsidian.** The [desktop companion beta](apps/obsidian/README.md) edits local `.canvas` files and supports manual, board-scoped push and pull.
- **Explore connections.** Open **Map** in the editor to find the shortest link path between notes. Enable the public version under **Site Studio → Navigation**.
- **Curate an external reading list.** Choose subscriptions under **Site Studio → RSS & Feeds**. Review and publish article links, original XML addresses and an OPML download independently of site updates.
- **Find recent work.** Select a day on Home or Recent to see notes last updated that day. The seven-day view uses your local calendar.
- **Previous and Next** cards show your position in the note explorer and follow it across folders in Read, Split, website previews, and published articles. Public navigation skips private and unlisted notes.
- **Publish a feed** from **Site Studio → Address**. Choose a custom path, turn on RSS, then preview and publish. Readers can subscribe at `/s/<path>/rss.xml` or copy the link from the sidebar.
- **Follow websites** from **Dashboard → [RSS Reader](apps/README.md#rss-reader)**. Search articles, sort by date, group subscriptions into folders, and save summaries as private Markdown notes. You can mark articles as read and star them during a refresh.

## Release notes · December 30, 2026

**Restricted beta** · [`5138d04`](https://github.com/mr0erek/VaultCMS/commit/5138d0461670e0b2378f8b0e11794259069328e4) · [Compare with the previous beta](https://github.com/mr0erek/VaultCMS/compare/bc8c80b...5138d04)

You can now save a site layout, try a different homepage, and switch back without changing the live site. Studio autosaves drafts privately. Signed-in previews and published sites use the same Knowledge Explorer v3.1 reader.

### Site Studio

- **Private presets.** Save up to ten layouts per vault. Review changes before applying a preset. Restoring file selections and folder rules requires separate approval.
- **Homepages and projects.** Arrange folder collections, tag shelves, PDF viewers, buttons, and Markdown blocks. Add project covers and choose which projects to publish.
- **Navigation and addresses.** Link directly to notes, folders, tags, boards, Bases, or media. Reserve a permanent `/s/<path>` when you publish, choose indexing preferences, and optionally generate a sitemap. Existing reader links still work.
- **Settings transfer.** Review supported settings from `_Site.md`, Studio JSON, or theme JSON before applying them. Imported projects start as private drafts.

### Canvas, Bases, and diagrams

- **Canvas editing.** Find vault files from the board, reconnect cards, align groups, and present a diagram. The [architecture library](apps/README.md#architecture-diagrams) includes 19 components, nine templates, and six practice exercises.
- **Guided lessons.** Change the reading order without moving cards. Attach a listed note, Base, or file to a step, including a specific PDF page. Publishing authored lessons also publishes their answers.
- **Saving and recovery.** Canvas and Base editors retry temporary save failures. **Repair sizes** can correct invalid card dimensions while preserving connections and custom fields.
- **Reading.** Search and sort Base results in table, card, or list views. Zoom into Mermaid diagrams, open them fullscreen, or download a PNG.

### Samsung Notes · Experimental

Open `.sdocx` files in the [media library](apps/README.md#media-library) and embed individual pages in private notes or Canvas cards. Originals stay private. To share a page, save it as a PNG and select that image in Studio. Check the result first: embedded PDF backgrounds are skipped, and some handwriting or shapes may render differently.

## Before you publish

1. In **Site Studio → Content**, select the notes and attachments to share. Saved folder rules suggest changes for review. New files stay private until selected.
2. Choose **Preview website**. Check the desktop, tablet, and phone layouts, then expand **Review public content** to inspect the files and settings.
3. Choose **Publish website** or **Publish update** for the VaultCMS server. For another host, choose **Static sites & exports → Destination → Review package**, inspect the content and checksums, then approve that package.

> [!WARNING]
> **Unlisted content is public.** Anyone with access to a published site can retrieve it. Update or withdraw each destination separately. Downloaded copies cannot be recalled.

## Owner access

Create the owner through the [server CLI](SELF-HOSTING.md#fresh-installation) or the temporary [browser setup service](SELF-HOSTING.md#browser-owner-setup). Enroll an authenticator and save the private sign-in address and recovery codes offline. Public registration and account sharing have been removed. Review the migration report before upgrading an existing installation.

Check [Release safeguards](https://github.com/mr0erek/VaultCMS/actions/workflows/verify.yml) for the exact revision you plan to deploy. The cloud job reports API, packaged Obsidian companion and browser test results separately.

The [desktop plugin](STUDIO.md) and [static publishing workflow](RELEASE.md) remain available independently of VaultCMS Cloud.

---
<!--
# Obsidian Vault Template v3

A static site for Obsidian notes, projects, and canvases. The example vault contains the source for every demo page. Read it on the website, or open the same Markdown and `.canvas` files in Obsidian.

## Download and get started

Choose one of these ZIPs from the [latest GitHub release](https://github.com/mr0erek/VaultCMS/releases/latest). Both include the desktop renderer. Use Obsidian desktop 1.11 or newer.

| Download | Use it to |
| --- | --- |
| [Vault-Site-Studio.zip](https://github.com/mr0erek/VaultCMS/releases/latest/download/Vault-Site-Studio.zip) | Add Studio to an existing vault and publish selected content. |
| [Obsidian-Vault-Template.zip](https://github.com/mr0erek/VaultCMS/releases/latest/download/Obsidian-Vault-Template.zip) | Open the demo vault with Studio already installed, or start a new site from the template. |

### Use your existing vault

1. Extract `Vault-Site-Studio.zip` and copy the entire `vault-site-settings/` folder, including `engine/`, into your vault's `.obsidian/plugins/` folder.
2. Restart Obsidian, enable **Vault Site Studio** under **Settings → Community plugins**, and run **Open Vault Site Studio** from the command palette (`Ctrl/Cmd + P`).
3. Choose what to publish under **Content**, save, then use **Preview & publish → Build preview**. Once you've reviewed the site, choose **Export to Downloads** to get `dist/` and `wrangler.toml`.

### Try the demo vault

1. Extract `Obsidian-Vault-Template.zip` and open `obsidian-vault-template/vault/` as a vault in Obsidian.
2. Enable community plugins and run **Open Vault Site Studio** from the command palette. The template also includes a prebuilt demo site in `dist/`.
3. Open `_bases/Home.base` or press **Ctrl/Cmd + M** to browse Notes, Write-ups, Drafts, Canvases, and Media. Use Obsidian's Canvas editor to explore the example board.

See the [Studio quick start](STUDIO.md) for more on selecting content and the [release guide](RELEASE.md#deploy-directly-to-cloudflare-workers) for manual and automatic Cloudflare Workers deployment.

The source repository also includes an optional MERN workspace for private Markdown vaults, browser editing, a media library with Cloudflare R2 support, and publishing selected notes and files through Site Studio. See `apps/README.md` in a source checkout for setup. The two ZIPs and Cloudflare publishing do not require MongoDB.

## Example content

| Example                                                       | What to try                                                                                                                      |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [Markdown syntax](vault/Examples/Markdown%20syntax.md)        | Headings, emphasis, quotes, tasks, ordered and nested lists, links, tables, images, footnotes, and KaTeX                         |
| [Callouts and media](vault/Examples/Markdown%20extensions.md) | Five admonition types, custom titles, GitHub alerts, folded callouts, repository cards, videos, and PDF embeds                   |
| [Code blocks](vault/Examples/Code%20blocks.md)                | Syntax colors, ANSI, editor and terminal frames, filename comments, wrap and indentation, folds, line numbers, and copy          |
| [Code changes and diffs](vault/Examples/Code%20changes.md)    | Before and after, plain and aligned diffs, unified patches, language hints, labeled line ranges, literal text, and regex markers |
| [Obsidian features](vault/Examples/Vault%20features.md)       | Wikilinks, transclusion, files, Mermaid, Bases, Dataview, guided Canvas, learning paths, and case studies                        |
| [Publishing guide](vault/Workspace/Publishing%20guide.md)     | Open the vault, customize the site, preview a release, and approve it                                                            |

The demo includes the [Vault CMS](https://docs.vaultcms.org/) dashboard, Astro Composer, Obsidian Git, and Home Base. The template uses a standalone Node build, so the bundled profile leaves the optional Astro setup wizard off.

## Write and publish a write-up

Create a note in `Write-ups/` and run **Templates: Insert template** in Obsidian. Pick an architecture review, finding report, detection analysis, incident analysis, or lab journal. The templates start as drafts and appear in the vault dashboard. Any published note with a `writeup` text property appears in the website archive, regardless of its folder. Use the same format name across similar notes and add tags for the topic filter.

```yaml
writeup: Architecture review
summary: Review where a web request crosses a trust boundary.
tags: [architecture, web-security]
draft: true
writeup_canvas: Canvases/Sample canvas.canvas
```

The optional `writeup_canvas` property takes a vault-relative Canvas path. When that board has a walkthrough, its card opens the first step. A note with `prerequisites` also offers a Learning path. Use Markdown wikilinks and embeds in the note itself for supporting sources, images, and PDFs.

Keep working evidence in `_private/` and link a redacted copy from the write-up when ready. Set `draft` to `false`, publish the Write-ups folder under **Content**, and review the included files under **Preview & publish**. Add **Examples** as a built-in navigation item to link the write-up archive, where readers can filter by format, topic, and text.

## Explore the demo

- **Overview** shows the six most recent notes, a clickable graph, the first published Canvas and a live Before / After / Diff example. Hover or keyboard-focus a note to see its connections. The overview map uses up to 18 recent notes, their internal links, selected headings and tags. **Graph view** opens the complete published graph.
- **Notes** filters by folder, title, alias, description and tag. Use **Bookmarks** to keep a reading list. Bookmarks and reading preferences are specific to the current browser and website. They update across open tabs and never modify a vault file.
- **Examples** collects published notes with a write-up format. Open **Code changes and diffs** to compare a complete before and after example, a Git patch, named ranges and inline highlighting.
- **Canvas** opens the board. Select **Start walkthrough** to see the guided steps. At the first junction choose the project notebook or the lower diff card. Press **Return to main path** to explore the other branch.

Use **Ctrl/Cmd + K** or **/** to search, **Alt + B** for navigation, **Alt + F** for focus mode on notes, graphs and canvases, **Esc** to leave focus mode, and **?** for shortcuts.

## Themes and reading layout

Use **Reading settings** in the website header to preview a different palette, adjust the reading width, select fonts, or reduce motion. **Apply settings** saves those choices for the browser. **Reset to site default** restores the author's settings when applied. Theme JSON exports contain appearance settings only. To make one the site default, open Studio → Appearance → Import theme. Save settings and rebuild.

The default palette is Alpine dusk (`dusk`). The header’s sun or moon button switches between light and dark, remembering your last palette for each. On a compact screen, open **Reading settings** for the full list. Site defaults live in `_Site.md`. Theme IDs include `dusk`, `daylight`, `noir-light`, `noir-dark`, `midnight`, `synthwave`, `paper`, `contrast`, and `system`. A reader who chooses a preset sees that preset’s colors on their device.

Open **Images** to select a cover, logo and browser icon. Choose homepage sections under **Homepage**. Automatic and hybrid menus follow the published directory. The legacy page and homepage arrays are used for sites that have no Studio configuration. The diff card needs a note with the ID `code-changes`.

Use **Browse notes** and **Note details** to manage the reading panels. The **Evidence** tab lists linked attachments and PDF page references. Use **Back to note** from a file preview to resume reading. Search covers published notes, headings, attachments, canvases, and projects. Each heading result has its own shareable link.

## Author a Guided Canvas

For the visual editor, open **Vault Site Studio → Canvas** and choose a board. To edit advanced branch mappings manually, open `_Site.md` in Source mode. Under `canvases`, add an ordered `walkthrough` list to the entry for the board’s vault-relative path. Use a stable step `id` and copy the matching card’s `id` from the `.canvas` JSON into `node`. Include a title and a short explanation.

```yaml
canvases:
  Canvases/Sample canvas.canvas:
    id: sample-canvas
    title: Publishing workflow
    walkthrough:
      - id: vault
        node: start
        title: Find your way around
        description: Open the starter note for a tour of the vault.
        evidence:
          - label: Getting started
            file: Workspace/Getting started.md
```

Evidence is optional. Use a vault-relative `file` path, an optional `heading` for a Markdown section, or a numeric `page` for a PDF. The build flags missing cards, files, and note headings. Step links use `#canvas/<board-id>/<step-id>`. In guided mode, use **Previous** and **Next** or press **[** and **]**. On a phone, tap **Step details** to read the explanation and open evidence. The walkthrough lives in the website settings, so a standard Canvas export remains portable.

## Build a Canvas lesson and a Learning Path

On a walkthrough step in `_Site.md`, add `trace.edge` with the Canvas connection ID and `trace.caption` with a short explanation. Add a `check` with a `question` and an `answer` to create a Predict and reveal prompt. Readers can replay a trace or advance one step at a time. Reduced motion keeps the connection highlighted.

To offer an optional branch, add `branches` to a step on the main path. Each choice has a `label` and a `step` ID pointing to another walkthrough entry. Give that destination a `trace.edge` directed from the junction card to the branch card. At the junction, the reader shows the next main step and the named branch.

Set the optional `title` property to change a Canvas display name without renaming the source file. Start the **Publishing workflow** walkthrough and choose **Review the example diff**. Hover or keyboard-focus a branch to preview its destination. At a junction, **]** moves focus to the choices. Use **Tab** and **Enter** to select one. On phones, tap the named route. **View options** (the sliders icon in the walkthrough toolbar) contains the available scenarios and layers. Edit the cards and connections in Obsidian Canvas and the choices in `_Site.md`. The generated website renders the guided controls and trace animations.

Under the same canvas entry, `lesson.boundaries` lists Canvas group IDs and `lesson.evidenceCards` lists file or link card IDs. Each optional scenario has an `id`, `title`, `description`, `step`, and `edge`. Selecting a scenario takes readers to that step and shows the alternate behavior on the same board. See the Sample canvas entry in `_Site.md` for a complete example.

Use note frontmatter for the Graph. Each prerequisite can be a quoted wikilink or a map with `note`, `why`, and an optional source `heading`.

```yaml
prerequisites:
  - note: "[[Code blocks]]"
    why: File names and language hints help the reader compare code changes.
    heading: Before and after
relationships:
  - note: "[[Markdown extensions]]"
    type: related
    why: The extensions page demonstrates another type of Markdown fence or embed.
```

Relationship types are `example`, `evidence`, and `related`. Select an edge or a relationship in the inspector to see why the notes connect and open the source. **Learning path** orders only authored prerequisites and provides a tappable list. The release review flags missing notes, missing headings, and prerequisite cycles.

## Fuwari-style Markdown

The same syntax works in notes and Markdown Canvas cards.

```md
:::note[Review context]
Explain the decision and link to your evidence here.
:::

::github{repo="saicaca/fuwari"}
```

In code fences, use `title="example.js"`, `frame="code"`, `frame="terminal"`, or `frame="none"`. Use `wrap` or `wrap=false` to control wrapping and `preserveIndent=false` to remove the continuation indent. Highlight lines with `{2-4}` or use `ins={2}` and `del={3}`. Inline markers accept quoted text or simple regular expressions, such as `/ye[sp]/`. Use the `ansi` language for terminal color and formatting. GitHub cards show a link immediately and load public metadata when selected.

Use a `diff lang="js"` fence for additions and removals together. The **Code changes and diffs** example shows plain, aligned, syntax-colored, and unified-patch variants, along with line and text markers. A YouTube or Bilibili iframe becomes a click-to-load player. GitHub cards fetch public metadata on request.

The Markdown examples follow the syntax demonstrated by Fuwari. Syntax colors, HTML handling, and heading navigation use this template’s renderer. Use GFM pipe tables and write typographic punctuation directly. General iframes are shown as text, and complex DataviewJS or Bases formulas remain Obsidian authoring features.

## Optional command-line build and publish

The rules in Studio apply to the build. The sample explicitly publishes Examples, Workspace, Media and Canvases. Only selected content is eligible for the table below. Use a private source repository. Export the reviewed reader if you want to avoid committing vault files.

From the extracted `obsidian-vault-template/` folder, use Node.js 22 or newer to rebuild the site after editing the vault. There are no npm packages to install.

```sh
npm run build
python3 scripts/serve.py
```

To preview the site included in the ZIP, run the Python command by itself. On Windows use `py scripts/serve.py`. Open [http://localhost:8000](http://localhost:8000).

On a Git connected static host, configure **`npm run build`** as the build command and **`dist/`** as the publish directory. Set the Git remote at the project root and then run **Git: Commit-and-sync** in Obsidian (**Ctrl/Cmd + Shift + S**). That pushes the files so the host can rebuild. Automatic pushes are off.

| Vault content | Published behavior |
| --- | --- |
| Markdown in regular folders | Renders with wikilinks, callouts, code, backlinks, and search. `draft: true` and `publish: false` exclude the note. |
| `.canvas` in regular folders | Interactive reader with pan, zoom, note cards, and image exports. Use the native Canvas editor for changes. |
| `.base` in regular folders | Uses the site's supported Bases renderer. |
| Attachments in regular folders | Copied as separate static files with original vault paths in the Files view. Supported browser media, including PDFs, open inline. Other formats, including original SVG, can be downloaded. |
| Paths starting with `_` or `.` | Excluded from published content. `_private/` is also Git ignored for new files. |

Keep draft-only attachments, boards, and notes together in `_private/`. Use a private Git source repository if it contains drafts. A note's draft property controls the website build. Files already committed to a public repository remain readable there.

Existing seed links use the `id` note property and the optional `canvases` map in `_Site.md`. New files automatically get a stable URL from their vault path. Set an explicit ID before moving a page if it needs to keep a fixed URL.

## Review a vault release

Run this from the project root before syncing changes from Obsidian.

```sh
npm run review
python3 scripts/serve.py --review 8010
```

Open [Vault Publish Review](http://localhost:8010). It lists the candidate files, includes a preview link, and shows added, changed, renamed, and removed files against the current `dist/vault-content.json`. To compare with a saved deployment manifest, pass it with `npm run review -- --baseline /path/to/vault-content.json`. Use `npm run review -- /path/to/vault` to stage a different vault.

The report flags broken Markdown links, missing headings, and Canvas card references. Invalid guided walkthrough entries appear as build errors. The build excludes media referenced only from notes or canvases marked as drafts. To intentionally include one, list its exact vault-relative path under `publishAttachments` in `_Site.md`. Keep private attachments with their notes under `_private/`, since ordinary unreferenced vault files can appear in Files.

When you are ready, stop the local preview and run `npm run approve:vault`. It verifies the candidate and promotes those exact files to `dist/`. Deploy that folder using your existing host workflow. The report and private-path list stay in the ignored `.vault-review/` folder. Review and approval operate locally.

Files previews CSV, TSV, and UTF‑8 text up to 64 KiB, with the full file still available for download. The local launcher serves byte ranges so browsers can request only the PDF sections they need.

## Recover an earlier workspace

Open `#recover` on the **same browser profile and URL** that you used before. Select a vault and export an Obsidian ZIP. Extract it and copy the files you want to publish to `vault/`, keeping their relative paths. The browser copy remains available for recovery.

Portable template ZIPs reset the old storage prefix to a neutral value. If migrating a custom pre-template workspace, copy its original prefix (the part before `-workspace-v1`) to `dist/legacy-namespace.js` before opening recovery or importing older extended boards. Current Obsidian files and standard Canvas files need no migration.

For a large vault, export documents without attachments and download the individual files you still need, or copy them from the original vault. The workspace backup also retains the old workspace's profile, project edits, and extended canvas data for reference.

## Package

For maintainers preparing a release from the source tree:

> [!NOTE]
> Contributors should work on a separate branch. Keep `main`, `master`, `vol0`, and `vol1` for their existing workflows.

```sh
python3 scripts/package-template.py Obsidian-Vault-Template.zip --plugin Vault-Site-Studio.zip
```

On Windows, use `py` in place of `python3`. Node.js 22 or newer must be on your PATH. Attach both ZIPs to the release and use [`RELEASE.md`](RELEASE.md) for the release description.

-->
