# VaultCMS Cloud (restricted beta)

Write Markdown in the browser, import Obsidian vaults and publish selected notes and media through Site Studio. Each account can own several workspaces. The Express API stores private vaults and published snapshots in MongoDB.

On **Home**, jump back into recent notes, star favorites, check which sites are live or open a vault’s graph and media library. Use **Ctrl/Cmd + K** to search the workspace. The dashboard and editor follow your system appearance or your saved light or dark theme.

**Site Studio** uses the `vol1` Knowledge Explorer v3.1 reader for both signed-in previews and published websites. Review the selection at desktop, tablet or phone widths, check unresolved links and unused files, then publish. The reader includes search, graph filters, bookmarks, code and diff views, and support for selected Canvas and Base files. [Cloud publishing and import limits](./apps/README.md#knowledge-explorer).

Studio autosaves private drafts. Save a named layout in **Presets**, review folder rules, add project covers, arrange folder and tag collections, embed PDFs, and customize Canvas lesson order and evidence. **Transfer** exchanges supported settings with `_Site.md`. **Address** offers permanent `/s/<path>` links, indexing preferences and an optional sitemap. Existing reader URLs continue to work. **Preview website** prepares a revision for explicit publication. Unlisted notes, boards, Bases and media are public by direct link and through the site API.

In the private editor, use the Markdown toolbar or type `/` on a new line. Save searches, bookmark notes, compare revisions and author Canvas lessons and Base views. In Site Studio you can inspect exactly what will be public and review previous deployments before republishing.

Open **Canvas** from the vault toolbar to arrange Markdown, file and link cards, connect them with arrows and edit groups on a zoomable board. Canvas and Base files autosave with history and trash. [Share a single Canvas](./apps/README.md#share-a-canvas) with another signed-in editor while keeping linked files and publishing controls private.

Right-click a card or the board for actions. Open **Library** for [architecture diagrams](./apps/README.md#architecture-diagrams), templates, design checks and practice exercises. Press `?` for shortcuts. For handwritten notes, upload a Samsung Notes `.sdocx` in **Media library** and embed a page with `![[Media/Sketch.sdocx#page=2]]`. The experimental viewer keeps originals private. To publish a page, save it to Media as a PNG and select the PNG in Site Studio.

See the [cloud setup and verification guide](./apps/README.md). Production registration defaults to closed. Configure SMTP for verified signup and recovery, a persistent MFA key for authenticator enrollment, ClamAV for production uploads and a separate publishing hostname for public sites. Keep beta deployments access-controlled until staging and recovery drills pass.

For the desktop workflow, see [Vault Site Studio](STUDIO.md). Run `npm run studio` to generate the local plugin. Tests and releases use `template/obsidian/` instead of your personal Obsidian settings. The full template ZIP includes editable notes, including drafts in ordinary folders. Only package a clean demo checkout.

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
