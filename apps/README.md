# VaultCMS browser workspace

Use [the installation guide](../SELF-HOSTING.md) for production, recovery and upgrades. Each server has one owner. Workspaces organize separate projects.

## Run locally

Use Node 24, native MongoDB 8 and local media storage. Docker Desktop and WSL are optional. For development on a single-user Windows machine, start MongoDB in a separate PowerShell window using a **new, private** data directory:

```powershell
$data = Join-Path $env:LOCALAPPDATA 'VaultCMS\dev-db'
New-Item -ItemType Directory -Force -Path $data | Out-Null
mongod --bind_ip 127.0.0.1 --port 27018 --dbpath "$data" --wiredTigerCacheSizeGB 0.25
```

This sets the WiredTiger cache to 256 MiB. MongoDB uses additional memory outside that cache. This local instance has no authentication: use only disposable development content on a trusted machine. On a shared machine, configure authenticated MongoDB instead. Stop the API first, then press Ctrl+C in the MongoDB window when finished. The development directory persists across restarts.

From the repository root:

1. Create a trusted local TLS certificate covering both `admin.localhost` and `read.localhost` (for example with mkcert). Resolve both to 127.0.0.1. Keep private keys outside the repository.
2. Copy `apps/api/.env.example` to `apps/api/.env` on a fresh checkout. Set absolute DEV_CERT and DEV_KEY paths, independent random SESSION_SECRET and MFA_KEY values and a dedicated database. Never reuse production credentials.
3. Run `npm ci --prefix apps --ignore-scripts`, then `npm run build --prefix apps`. From `apps/api`, run `node --env-file=.env dist/admin.js create-admin`. Complete the authenticator challenge and store the one-time output.
4. Back at the root, run `npm run dev:serve --prefix apps` to reuse the compiled files. After code changes, run `npm run dev --prefix apps` to rebuild and start. Open the saved HTTPS address. Development uses the same protected bundles, session and MFA checks as production. The dev entry point requires development mode, loopback TLS and no proxy. It is excluded from the runtime image.

Keep `CLAMAV_DISABLED=false`. You can leave clamd stopped while writing and reviewing notes. Start it before uploading media, using the [scanner settings](../SELF-HOSTING.md#uploads-and-scanning). Uploads fail closed while the scanner is unavailable. The default local storage driver needs no MinIO process.

## Find your work

- **Home** shows totals, recent notes, vaults and live sites for the selected workspace. **Quick actions** opens the selected vault's note form, media library, graph or Site Studio. On smaller screens use the menu at the top left to switch workspaces.
- Press **Ctrl/Cmd + K** on the dashboard to search vault names, note paths and website titles. Use the arrow keys and Enter to open a result. In the editor, the same shortcut opens the command palette.
- **Recent** sorts by the last time a note was saved, imported or restored. Notes from older vaults have no individual timestamp until you save them. Star a note here or in the editor to add it to **Favorites**. A star does not change the vault revision or publish anything.
- **Home** and **Recent** show seven days of updates in your local time. Each note counts once, on its most recent update. Select a day to filter the list and **Clear day** to reset it. Older notes without timestamps remain in the unfiltered list.
- **Unpublished** lists notes missing from the current live snapshot. A note that has been edited since publication still has a live version. Review changes in **Websites → Site Studio** before publishing an update.
- The appearance selector beside the account menu switches between **System**, **Light** and **Dark**. Your theme and favorites are stored privately in MongoDB and available on other devices. The website theme is independent. Use the panel buttons in the editor to hide or show the explorer and note details.

## RSS Reader

Open **Dashboard → RSS Reader → Add feed**. Enter a public HTTPS RSS or Atom feed, or a website that advertises one. Enter a folder name to group subscriptions. Choose a subscription to move it or unsubscribe. Unsubscribing removes cached articles and stars for that feed; saved Markdown notes stay in the vault.

- **All articles**, **Unread**, and **Starred** apply to all feeds, a folder, or one subscription. Opening the original article marks it read. Use **Mark unread** to revisit it later.
- Search titles, summaries and feed names within the selected scope, then sort newest or oldest first. Expand **Read summary** for longer excerpts. On small screens, open the subscription picker above the list to change sources. During refresh, read and star changes appear immediately and save between feed requests. Keep the reader open until the refresh finishes.
- **Save as note** copies the title, summary and original link to `RSS/<name>.md` in a vault you choose. The new note is private until explicitly selected and published. Check the summary and source URL before sharing.
- **Refresh feeds** checks for updates immediately. The reader checks for stale feeds on opening, on returning to the tab and every 15 minutes while visible. There is no server job while the reader is closed. Each workspace can follow 20 feeds and keeps 30 recent articles per feed plus up to 100 starred articles across feeds.

Subscriptions, read status, stars and summaries are stored in the private `rssInboxes` MongoDB collection. Include it in private backups. The API fetches feeds without your browser credentials. Publishers see the server's requests. Avoid URLs containing tokens. The fetcher accepts public HTTPS hostnames on port 443, checks DNS answers and redirects, pins the connection to a checked address and limits each response to 1 MiB. It requests uncompressed content. If discovery fails, paste the direct feed URL. Self-hosters should also restrict outbound network access to public destinations.

### Publish a reading list

In **Site Studio → RSS & Feeds**, **Publish RSS feed** offers your own listed notes at `/s/<path>/rss.xml`. Choose a custom path in **Address** first. **Show my selected feeds publicly** is an independent opt-in. Name the collection, choose individual subscriptions and check each source URL and article excerpt in **Review articles**. Visitors can search the collection, open the original articles, copy feed URLs and download the subscription list as OPML.

Only choose sources intended for public distribution. The server excludes URLs with credentials, query strings or suspected tokens; it cannot identify every private URL. Up to five eligible articles per source are copied to the draft. The collection excludes inbox folders, stars, read flags and account information. Refresh your subscriptions privately, then use **Reload sources → Use latest articles in draft**, preview and publish to update the collection. Unsubscribing in Dashboard does not withdraw an existing snapshot. Remove the source in Studio and publish again to withdraw it. Visitors can retain previously downloaded copies.

## Write and publish in the browser

1. Choose **Create vault** to start empty, or **Import vault** to review the files in a folder, ZIP or Markdown selection before upload.
2. In the explorer, choose **New note**. A path such as `Guides/Start.md` creates the folder as part of the path. Notes autosave as you type. **Split** shows a live preview; `[[Other note]]` and `[[Folder/Note|label]]` link to other notes in the vault.
3. Open **Site Studio → Content**, choose a title and select the files to include. **Design** controls the theme. Settings autosave privately after a short pause, including incomplete selections. Press Ctrl/Cmd+S to save immediately. A valid draft renders in the original reader. **Preview website** explicitly prepares the current revision for publication. Review both paths and content, including link text. Notes marked `draft: true` or `publish: false` cannot be included. Raw YAML frontmatter is removed. Optional metadata is described below.
4. Click **Publish website**, then **View site**. Visitors can open that URL without an account. A `*.localhost` link works only on your computer. For internet access, configure the [public reader hostname](../SELF-HOSTING.md#https-and-login-privacy) and keep the administration hostname private.
5. Further edits and deletions affect the private vault only. Preview and **Publish update** to replace the live snapshot, or use **Unpublish site** to remove it. Each vault has one live snapshot. **Deployment history** keeps up to five replaced or unpublished snapshots privately for 30 days from archival. These copies can include previously published notes even after purging the private originals. Historical media are references: deleting the attachment prevents restoring the affected snapshot. **Review deployment** opens a private preview. Confirm **Republish deployment** to change the live site at its existing URL. Private edits and Studio settings are preserved.

This version supports up to 300 UTF-8 Markdown notes per vault, 256K characters per note and 2 MiB of serialized note data. ZIP input is capped at 32 MiB and 2,000 entries. A browser worker checks paths, counts, declared sizes, actual decoded lengths and checksums. Use unencrypted stored or deflated entries. If the archive fails validation or exceeds the one-minute processing limit, extract it locally and use **Choose folder**. Import skips hidden and underscore-prefixed paths, `session-*.md` transcripts and plugins. Check **Include supported media** before choosing files to import attachments too. **Export vault** saves active notes, current Canvas and Base files and all library files in a ZIP. If another tab saves first, copy any unsaved file source and export your local Markdown edits before reloading.

In **Read** or **Split**, the cards below each note open the previous or next Markdown note in Explorer order, across folders. Temporary searches and collapsed folders do not change that order. The first and last notes only show the available direction. Previews and published articles follow the same order for listed notes, even when display titles differ from filenames. A single note or an unlisted article has no neighboring links in the public reader.

### Organize a vault

**Explorer → All files** shows Markdown, Canvas, Base and supported attachments together. Use search or the file type filter to narrow the tree. Select a filename to open it directly. **Collapse all folders** makes root files easier to reach. Closed folders are remembered for this browser tab.

- Drop an item in the middle of a folder to move it inside, between rows to reorder, or on the **Explorer** heading to return it to the root. Use **…**, right-click or long-press for **Move up**, **Move down**, rename, destination, cut, copy and duplicate. **Select files** or Ctrl/Cmd-click lets you move several items together. Paste from a destination folder’s menu or use **Paste at root**.
- Use **New folder** to create an empty folder. Trashing a folder sends notes to the note trash and boards and Bases to their own trash. Empty folders are removed. Move attachments out before trashing or copying a folder that contains them. Copy individual attachments with **Duplicate**; permanently delete them in **Media library**. Live attachments must first be removed from the site.
- Moves preserve note and attachment IDs and update recognized wiki links, inline Markdown links, Canvas files and backgrounds, simple Base path filters and Studio destinations. Review ambiguous names, plugin-specific data, complex queries and unusual Markdown manually. Disconnect Obsidian before moving a linked board or rewriting its references. Normal history limits still apply.
- A lock indicates a private path, a clock indicates a pending selection, recent edit or exclusion, and a globe indicates a live path. Hover for details. These indicators describe paths and recent changes; **Site Studio → Content** controls publication. The website receives only the order of listed paths and their folders. Empty folders, searches and collapsed states stay private.

### Update an existing vault

Use **My vaults → Import files**, the upload icon beside **Explorer**, or **Canvas → Files → Import files**. You can also drop files onto Explorer. Choose the vault root and select your entire Obsidian folder to preserve the folder structure, or choose an existing destination folder before selecting individual files. Review the paths before importing a ZIP, especially if it contains an extra top-level folder.

Unchanged files are skipped. Changes default to **Skip**; use **Compare source**, then **Replace** to keep the existing path and note ID, or **Keep both** to provide a new path. References are not rewritten for copies. Unsupported Canvas or Base structures can be kept privately as source for repair. Review missing embeds and Canvas references. **Import selected** writes all documents together, preserves omitted files and records previous versions within history limits. If the vault changed, reload and compare again. Replacing a linked board requires an extra confirmation.

Attachments are optional and uploaded individually after documents. Existing media names are skipped. If an upload fails, completed files remain saved. Retry missing attachments through **Media library**. New files start private, and replacements retain their previous draft selections. When you replace a selected live document, Explorer immediately shows a clock for **Live path · unpublished changes**. Visitors keep seeing the last published version until you review and publish again.

### Optional GitHub exchange

On a [connected vault](../GITHUB.md#private-document-exchange), use **Import files → Compare GitHub files**. All remote files start skipped. To send edits, preview the current selection in Studio and open **Static sites & exports → GitHub · private documents**. Inspect the differences and confirm replacements before approving one commit. Omitted files stay in the repository. The export excludes attachments, frontmatter and private Canvas fields. Use **Keep both** when importing if the original contains extra data.

### Edit Canvas and Base files

Select a connection to edit its arrow direction, endpoints and routing. **Straight when facing** falls back to an elbow when cards face away from one another. The editor, published reader and image exports share the path calculation. Double-click a connection to edit its label. For local `.canvas` editing and manual transfers see the [desktop plugin instructions](obsidian/README.md).

Open **Canvas** in the vault toolbar or **Explorer → Boards**. Enter a file name and choose **New Canvas** or **New Base**. Use the file name in the header to switch files. Open **Files** (the folder icon) to create more files, edit source, review history or restore deleted files. The editor saves after a one-second pause, including changes to raw JSON and YAML. **Ctrl/Cmd + S** saves immediately. **Done** (the check mark) saves and returns to the vault. Changes invalidate a Studio preview and leave the published snapshot untouched.

The file switcher searches folders and filenames. Recent paths and Canvas pan/zoom positions are remembered in the current tab. On a transient save failure the editor retries twice. Keep the tab open until **Saved** appears. If the error persists, copy your changes before leaving. There is no persistent offline queue.

If a Canvas opens as source because of invalid dimensions, **Repair sizes** is available when resizing alone would produce a valid board. It adjusts the affected cards to the supported size range, keeps links and custom fields, and autosaves the result. For a previously saved board, the original is available under **Files → File history**. No repair happens just by opening a board.

- Choose **Add a card** or **Templates** on an empty board. The bottom toolbar adds text, files, links and groups. If several vault files are available, choose **File** and search by name. File cards preview linked notes or supported media for the owner. Check vault-relative references after moving files.
- Choose **Select** (`V`) to move cards or drag a selection rectangle. Choose **Pan** (`H`) to move around without moving cards. Scroll to zoom, or use **Fit board**, the minimap and **Fullscreen**. Double-click empty space to add a text card. Double-click a text card to edit Markdown inline. On a phone, tap a card and choose **Edit** or use its three-dot menu.
- Drag between dots to connect cards, then select a curve to label it or change arrowheads. Drag a card to move it or resize with its handles. Moving a group also moves cards fully inside it. Shift-drag a selection, then use the toolbar to align or recolor it. **Snap to grid** uses 20-pixel increments.
- Right-click or long-press a card, connection, selection or the background. Drop a connection on empty space to add a connected card. Select a connection to reconnect it or press **Shift + R** to reverse it. **Guides** snaps nearby left and top edges when grid snapping is off. **Ctrl/Cmd + G** frames the selection. Locks and read-only mode are editing conveniences; anyone with edit access can still change the source.
- Use **Ctrl/Cmd + K** for commands and **?** for shortcuts. **Library** (`/`) lists components, templates and vault files. Drag an item onto the board or click to add it. A Markdown file card accepts `#Heading` and `#^block` in its inspector. **Convert to Markdown file** saves a text card as a private note and replaces the card with a file reference. The path is included in Obsidian exchange. Bringing a card to the front or sending it back also changes its position in the lesson order.
- Use **Ctrl/Cmd + A** to select all, **C** and **V** with the same modifier to copy and paste inside this board, **D** to duplicate, **Z** to undo and **Shift + Z** to redo. Copies include connections within the selection. Undo retains up to 60 steps for the active file and resets on file switches or merged remote changes.
- Expand **Lesson step** to add a title, description and optional question with its answer. To add a branch, connect a main-path card to another card, then fill in **Optional branch choice**. Each destination must be unique, cannot be the first card and cannot have branches of its own. Use up to 12 choices per step. The lesson fields are VaultCMS extensions in the private Canvas JSON. In Studio, enable both the guided walkthrough and **Publish authored lessons** to publish these fields. This includes answers, even when the reader initially hides them.
- For a Base, choose table, list or cards, then edit columns, row limit, sort and filter. Try `file.name, file.tags` and `file.hasTag("guide")`. Use **Edit source** for compound YAML filters or unsupported fields. Visual changes can reformat JSON or YAML. Unedited files keep their original text. Search narrows the current results without changing the saved filter. The editor shows private vault notes. Review the public subset in Studio; the reader's **Files** view uses only listed notes and their published metadata.

**File history** lets the owner inspect and restore earlier saves. The newest 100 earlier versions or 1 MiB, whichever fills first, are shared across Canvas and Base files in a vault. **Delete file** moves the saved file into **File trash** (50 entries or 600 KiB per vault), removes it from Studio selection and revokes editing access. Restoring a file requires its original path to be free. **Delete forever** removes the trashed copy and its earlier versions. Export a ZIP for a separate backup. Live sites and deployment history have separate retention.

### Architecture diagrams

**Library** includes 19 components, nine templates and vertical or horizontal automatic layout. Components are standard Markdown text cards. Changing the name, technology stack or description updates the generated text until you customize it. This text and connection labels are visible on published boards. Studio strips private architecture metadata, such as owner, capacity, story and protocol settings. Review the actual card text, especially after importing infrastructure files.

- Choose a protocol in the connection inspector. Use **Checks** for disconnected services, missing technologies, traffic and latency estimates. Enter capacity per instance, instance count, throughput on incoming connections and latency on synchronous connections. These figures describe your inputs. Complex cyclic paths may be skipped.
- **Practice** has six exercises with live checklists, hints and reference designs. **Present** (`P`) follows non-group cards in file order. Use the arrow keys and Escape.
- **Import** accepts architecture JSON or Docker Compose (up to 100 services and 300 dependencies). Review the resulting source before applying. **AI edits** prepares a local prompt containing the architecture. Review the prompt before sharing it with your chosen assistant. Paste back a complete design and review any deletions. No AI service is called by VaultCMS.
- **Export** offers the private `.canvas`, architecture-only JSON, Mermaid and simplified SVG/PNG diagrams. Diagram exports show text and filenames and omit linked private previews. Image dimensions are capped at 4096 pixels on each axis.

The architecture tools adapt [System Design Canvas](https://github.com/ozers/system-design-canvas) under its [MIT license](web/src/design/upstream/LICENSE). `scripts/vendor-canvas.mjs` records the pinned revision and local adaptations. The application builds offline from those sources once dependencies are installed.

### Link Obsidian

Open the board, choose **Obsidian → Generate Obsidian code** and follow the [companion instructions](obsidian/README.md). The code allows manual read/write exchange of this entire board, including private paths and lesson answers. Disconnect to end access. Keep exported copies private.

## Knowledge Explorer

**Publish website** updates the VaultCMS server. For a standalone site, choose **Preview website → Static sites & exports**. Inspect and approve a separate package for each destination. **History → Manage external sites** shows Cloudflare deployments and withdrawal controls. See [manual hosting options](../HOSTING.md#publish-a-static-site) and [independent publishing](../SELF-HOSTING.md#independent-publishing) for prerequisites and limits.

The default homepage offers folder shortcuts when folder navigation is enabled. On articles, follow folder breadcrumbs to browse related files. In **Files**, use **Gallery** to view listed images, then open a thumbnail and use the arrow keys, **Zoom** or Escape. **Full screen** expands a board; **Fit board** restores the complete drawing after panning or zooming.

In **Site Studio → Content**, check resolved Canvas references and **Live paths omitted** before previewing. Re-select an omitted file only if you still intend to publish it. A listed board appears on the live site after **Preview website → Publish website**. The selected media and publication snapshot remain independent of subsequent private moves.

Open **Map** while editing to trace connections without leaving the note. Search for a destination to see a shortest path; arrows show which note contains each link. Choose a step to open it, pin a destination, inspect the reading trail, or return to the first note. The map shows up to 24 nodes at once. The private map also lists unlinked notes. Use **Site Studio → Navigation → Floating knowledge graph** to enable it for listed notes on your website. Choose the starting depth, dock side and expanded state. Private and unlisted notes cannot be intermediate steps in the public map.

For a rendered Mermaid diagram, use **−**, **+**, **Fit**, or the percentage button to reset zoom. **Expand** opens a larger viewer and **PNG** downloads the visible diagram variant at up to 4096 pixels per axis. Large diagrams can scroll independently. These controls work in Studio previews and published notes.

The **Preview website** and **View site** actions both load the `vol1` Knowledge Explorer v3.1 document. It owns its navigation, responsive styles, fonts, reading settings, bookmarks, search, graph, code views, file browser and note links. Editor **Split** and **Read** remain private Markdown views.

- **Content** searches note, Canvas, Base and media paths. A folder checkbox acts on its visible eligible files at that moment. New files remain excluded. **Excluded references** suggests linked files for individual review. All selected attachments are public, even if no note uses them.
- **Saved rules** remembers up to 600 folder and file choices privately. The closest matching path wins, including file exceptions. Check the proposed changes, deselect anything to skip, then **Apply to draft**. This review covers the entire vault even if the content tree is filtered. Adding or removing a rule leaves the selection unchanged. Adding a file under a saved rule never selects it automatically.
- **Unlisted notes and files are public.** The library, directory, search results, graph, Base rows and sitemap omit them. Anyone with the site URL can still obtain them through the site API. Links and embeds in published text can also reveal their paths. Only listed files can supply branding, the homepage, project references and shortcuts. To remove public access, exclude the file, review and publish the update. Already downloaded copies cannot be revoked.
- **Canvas display settings** in Content sets a title, summary and guide preference for a selected board. The site walkthrough and authored lesson switches control what can be published. Choose **Cards only** or **No guide** to omit that board's lesson fields, including answers. Text written directly on cards remains public. Excluding a board resets its display settings.
- **Design** controls the headline, introduction, cover, logo, independent favicon, fonts, spacing, transitions and diagrams. New sites start with Alpine dusk. Select images in **Content** first. Old Forest sites use a custom palette on Midnight.
- **Presets** stores up to ten named layouts per vault (1 MiB combined). Save after the private draft finishes syncing. You can rename, update or delete a preset without changing the live site or its publication review. **Review preset** shows the layout and selection changes. Applying it restores the title, profile, theme, homepage, navigation and links to the private draft. File choices and folder rules each require separate opt-in. Notes and media match by ID; Canvas and Base files match by current path. Missing or locked files are skipped. Check the current contents of any reused paths. The address, indexing, metadata permissions, projects and board settings stay with the vault. Presets retain custom block text and references, including hidden blocks, until updated or deleted. Back up the private `studioPresets` collection along with the vaults.
- **Identity** controls the public profile, document language, description, footer and palette. Language sets the HTML `lang` attribute. **Links** adds public HTTP(S) destinations. **Homepage** offers overview layouts, note or Canvas start pages, featured content and six Markdown blocks of up to 8,000 characters each. **Add homepage block** adds up to eight more blocks: top-level folders, a folder collection, a tag collection, a PDF viewer or a link button. Choose listed content or an HTTP(S) link without embedded credentials. Drag sections or use the arrows. Hidden and unavailable blocks are omitted on publication. A note or Canvas start page disables the overview blocks.
- **Navigation** controls primary links, directory labels and shortcuts to listed notes, folders, tags, Canvas boards, Bases and media. Choose a sidebar, header or footer position. Hybrid adds shortcuts to automatic navigation. Manual omits automatic folder and Explore groups. **Import bookmarks** copies listed notes from a chosen collection into sidebar shortcuts. Review the group name and labels before adding them: they become public when you publish. Hiding a sidebar entry does not restrict access to it.
- **Projects** supports ten case studies with up to four sections of 2,000 characters each, six links and optional listed images, notes and Canvas boards. Choose a **Project cover** from images selected under Content. New and imported projects start private. Enable **Include project in website** for each one you want to release. Sections require a heading. Included projects remain public even when the homepage gallery is hidden. Projects derived from optional note metadata are controlled separately in Content.
- **Content → Canvas display settings → Lesson order and evidence** appears when the walkthrough and **Publish authored lessons** are enabled and the board uses site defaults. Choose a card, move it earlier or later and optionally add one listed note, Base or attachment as evidence. A PDF can open at a specified page. A file card keeps its own reference; choosing the same file customizes its label or page. The guide starts with a main-path card. The board’s drawing order stays unchanged. Review the step list after adding or deleting cards. Guides support 1–60 cards per board, with 256 KiB combined for custom step lists. Turning off authored lessons omits these lists and evidence from the release.
- **Transfer** reads a separate `_Site.md` YAML header, Studio v1 settings JSON, or a `portfolio-theme` JSON export up to 512 KiB. The vault ZIP importer skips `_Site.md`. Review supported fields before applying them. Selection, unlisted matches, saved rules and project replacement each require opt-in. Import resolves visibility against current files; drafts stay excluded. Newly selected boards in a transfer or preset restore start with guides off. Settings exports include concrete selected paths, supported profile and appearance fields, active homepage blocks, grouped shortcuts, directory labels, listed Canvas display settings and included projects. Cloud project note and cover paths can be restored on reimport; desktop projects may need relinking. Private presets and rules, project drafts, custom CSS, image data, note bodies, authored lessons, custom step lists and unsupported navigation types are omitted. Keep exports private.
- **Address** can reserve a unique `/s/<path>` on first publication with that path. Use 3–48 lowercase letters, digits and single internal hyphens. Preview checks availability. The reservation is permanent for this vault, including while offline. Listed and unlisted notes can be opened at `/s/<path>/n/<note-id>`. Only the live snapshot supplies HTML titles, descriptions, canonical and Open Graph metadata. Configure the proxy to forward `/s/` alongside `/reader/` and `/api/v1/sites/`. A loopback URL works locally; internet access needs a deployed server with DNS and HTTPS.
- **Address → Search engines** can request `noindex`, allow indexing (default), or opt into a sitemap for a custom path. Publish the change to activate it. `/s/<path>/sitemap.xml` contains the live homepage and listed note URLs only. It returns 404 when disabled or offline. Unlisted clean note URLs and public API responses request `noindex`. Search engines can ignore these requests; use the content selection to control public access.
- **Address → Publish RSS feed** is off by default and requires a custom path. Preview and publish to expose `/s/<path>/rss.xml` on the publishing host. **Subscribe via RSS** in the reader sidebar opens the feed; **Copy** copies its address. RSS 2.0 items use listed live notes only, with a stable note link, title, public summary or short excerpt, and the date the note entered the listing. An edit keeps that date and link. Existing sites begin tracking these dates on their next publication. Presets do not change the RSS setting. To withdraw a feed, turn it off and publish the change, or unpublish the site. Feed apps may retain earlier copies.
- **Publish reader metadata** is off by default. It allows `title`, `tags`/`tag`, `aliases`/`alias`, `summary`, `date`, `project`, `writeup`/`category`, selected `writeup_canvas`, and `prerequisites` and `relationships` between selected notes. Use vault-relative paths such as `Guides/Start.md`. Relationship headings and explanations (`why`) are public. Inline tags are derived from the published Markdown itself.
- **Canvas & Bases** accepts up to 50 `.canvas` and `.base` files (256 KiB each, 512 KiB serialized total). Select them along with at least one note. Standard Canvas supports up to 500 cards and 1,000 edges. File cards and backgrounds must point to selected vault paths. Bare attachment names resolve to unique selected media in the snapshot. An explicit folder path must match the attachment's actual location. The optional walkthrough follows up to 60 non-group cards in file order by default. File cards provide evidence links. Base table, list and card views use the reader's supported filters and sort fields over selected notes. Formulas, grouping and summaries cannot be published.
- **Review public content** lists the snapshot settings, note and resource text, media filenames, types and sizes. Inspect media contents separately in the preview.
- **Publishing health** runs inside the signed-in preview. Check unresolved references (up to 100), unlinked notes, duplicate bodies and unused files. These are review aids; inspect the selection for sensitive information yourself. Selected text, file paths, card contents and query definitions can be read by anyone after publishing.
- Use the desktop (1280px), tablet (768px), mobile (390px), fullscreen or new-tab controls. Preview URLs require an owner session and expire on the next vault revision. Visitors can open `/reader/index.html?site=<id>` on the public host and copy links to notes or steps. Replace old `#/site/<id>` bookmarks with the **View site** address. Preferences and bookmarks are local to the browser and scoped separately to each site or preview revision.

The web build assembles `apps/web/public/reader/` from `studio/reader-files.json` and the root `dist/` engine. Rebuild after changing the engine or adapter. The reader bundle omits demo content, site configuration, static attachments and local vault recovery. `PUBLIC_ORIGIN` is required and serves published sites on a separate hostname. Repository details and embedded videos contact GitHub, YouTube or Bilibili only on reader interaction.

## Media library

If the operator has configured [named storage connections](../STORAGE.md), choose **Upload destination** before selecting files. **Storage across all workspaces** shows usage and quotas. A file's **Stored on** label shows where it is saved. Your choice applies in the open library; imports and drops into the editor use the server default. Existing files stay in place.

1. Open **Media library** in the explorer or drop files onto the editor. Select a file to preview, download, delete or **Insert into note**. In write and split modes this replaces the current selection; in read mode it appends to the note.
2. Use **Split** or **Read** to see embeds such as `![[Media/diagram.png]]` or `![Diagram](Media/diagram.png)`. Audio and video use browser playback controls. PDFs include an **Open PDF** link for browsers without inline PDF support.
3. In **Site Studio → Content**, select files under **Media**, preview and publish. Every selected file is public, including unlisted files. Publishing a note alone does not grant access to its attachments. The note text itself, including any filenames or labels in it, is public.
4. To withdraw a file, deselect it, preview and publish the update, or unpublish the site. Files still on the live site cannot be deleted. Deleting a library file is permanent and leaves any Markdown references in place.

Supported formats: PNG, JPEG, GIF, WebP, PDF, MP3, WAV, M4A, MP4, WebM and Samsung Notes (`.sdocx`). Default limits: **25 MiB per file**, **200 files and 250 MiB per vault**. The API checks file signatures or archive structure against extensions. Use unique filenames across all folders. New individual uploads default to `Media/`. ZIP and folder imports retain attachment paths, and exports use the current Explorer paths. During import the vault is created first; if a file fails, open the created vault and upload the remaining files from the library.

**Samsung Notes (experimental).** Upload original `.sdocx` files through Media or import with supported media enabled. The server accepts unencrypted archives with `note.note`, 1–200 `.page` entries, at most 1,000 entries and 48 MiB expanded. The private viewer uses [samsung-notes](https://github.com/leivorn/sdocx) in a browser worker. It limits rendering to 500,000 stroke points and 25 seconds per page request. Ink, text, shapes and supported images may differ from Samsung Notes. Embedded PDF backgrounds are omitted. Check against the original before sharing. Password-protected notes, OCR and stroke editing are unsupported.

Use `![[Media/Sketch.sdocx]]` or `![[Media/Sketch.sdocx#page=2]]` in private Markdown. On Canvas, add a handwriting file and set `#page=2` in the inspector. Use the thumbnails or arrows, zoom and pan, or download the current page as PNG or a raster PDF. The original is available through **Download** and vault ZIP export. **Save page to Media** creates a separate private PNG. To publish, embed the PNG in the note or swap the Canvas file to it, select that PNG in Studio, preview, then publish. Originals cannot be selected for publication. Filenames written in published Markdown remain part of the source.

See [private storage and scanning](../SELF-HOSTING.md#private-storage) for local, R2, S3 and MinIO settings. Media library shows the limits configured by this installation.

## Navigate a vault

- Open notes in tabs from Explorer. Click a folder to collapse it. **Rename or move** also works with the keyboard and creates folders from paths. See [Organize a vault](#organize-a-vault) for supported link updates.
- Use **Ctrl/Cmd + K** for commands, **Ctrl/Cmd + O** to switch notes, and **Ctrl/Cmd + S** to save immediately. Use **Focus mode** to hide the sidebars and **Esc** to bring them back. Drag the sidebar dividers or focus one and use the arrow keys.
- Use the formatting toolbar or type `/` at the start of a line. The **Write-up (draft)** template creates a draft with headings for steps, evidence and takeaways. Remove `draft: true` before selecting it for publication. **Rename vault** in the command palette preserves the website title and link.
- In the explorer and graph, combine quoted phrases, excluded terms (`-draft`), `path:Guides`, `tag:work`, `property:status=open`, `is:favorite`, `is:linked` and `is:orphan`. **Searches & bookmarks** stores up to 40 named searches and collections privately per vault. Orphan checks use the entire saved vault.
- If a second tab or device changes the list first, choose **Refresh saved items** in the dialog. Your search expression and name stay in the form. Review the other changes, then save or repeat the bookmark action. Refreshing alone never applies the failed change. Your notes and current website review stay intact.
- **Note details** shows YAML properties, tags, a clickable heading outline and links between saved notes. Click a tag or search for `#tag` to filter the explorer. **Graph view** maps the vault or just the current note's neighbors. Drag the background to pan and select a node to open it.
- Create a note in `Templates/` and choose it when creating another note. `{{title}}` expands to the filename without its extension and `{{date}}` to today's local date. **Daily note** opens or creates `Daily/YYYY-MM-DD.md`, using `Templates/Daily.md` when present.

## Recover changes

**Revision history** shows previous saves of a note. **Compare with current text** highlights line additions and deletions; large differences can exceed the comparison limit. Restoring text saves a new version at the current path. History retains up to 20 versions per note, with a shared limit of 500 versions or 4 MiB per vault, newest first.

Deleted notes move into **Trash** (up to 300 notes or 2 MiB per vault). Restore to the original path or choose a new path. A permanent deletion also removes that note's history. Restored notes are not selected for publishing. Neither trash nor history is included in Markdown exports or site snapshots. If a deleted note was already live, publish an updated selection or unpublish the site.

## Record a separate static build

1. Build and review your site in Vault Site Studio, then export it. The CLI workflow (`npm run review` followed by `npm run approve:vault` after inspection) also works.
2. From this repository, create a report for the site's `dist/` directory. For the demo or the CLI build in this checkout, use:

   ```sh
   node apps/export-release.mjs dist vault-release.json
   ```

   For a Studio export, replace `dist` with the path to its `dist/` folder. Choose a new output filename on subsequent exports.
3. Under **Imported releases**, enter a label and select the new JSON file. An identical build is recorded once per workspace.

The manifest contains a SHA-256 fingerprint of the site's files and four aggregate counts. It does not include filenames, Markdown, attachments, or the private review report. It records a build you reviewed locally; it does not attest to approval or deploy the build. Publish the site using the normal [Cloudflare instructions](../RELEASE.md).

## Build and serve

See [self-hosting](../SELF-HOSTING.md) for configuration, HTTPS, owner recovery, backups and upgrades. The account menu lists browser devices, remaining recovery codes and recent activity. Save edits before signing out everywhere.

## Verify

### Lightweight native checks

After building, run `npm run test:native --prefix apps` for the security smoke tests. The runner looks for `mongod` on PATH or an absolute executable path in `MONGOD_PATH`. It starts a temporary loopback database on a free port with a 256 MiB WiredTiger cache, runs one test file at a time and removes its database on exit. It ignores `TEST_MONGODB_URI` and never loads `apps/api/.env`. You can stop the development database before testing.

Run additional suites separately as needed:

| Command | Requirements |
| --- | --- |
| `npm run test:native --prefix apps -- api` | Full API suite, including a 256 MiB stream and lease recovery. Set `TEST_CLAMD_PORT` only for a dedicated loopback test scanner configured for 256 MiB and EICAR testing. |
| `npm run test:native --prefix apps -- access` | [Owner access and sessions](#owner-access-and-sessions) on disposable MongoDB and in-memory SQLite. Includes simultaneous MFA attempts, failed writes, session expiry and revocation. |
| `npm run test:native --prefix apps -- storage` | Named connections and offline transfers with a disposable local S3 test service. |
| `npm run test:native --prefix apps -- publishing` | Reviewed site packages, remote publication history and [Worker + D1](../D1.md#local-verification) using simulated provider responses and in-memory SQLite. The optional workerd rehearsal runs separately. |
| `npm run test:native --prefix apps -- rss` | RSS/Atom parsing, private subscriptions, simultaneous refreshes and article updates, public feed filtering and rollback. Uses synthetic feeds. |
| `npm run test:native --prefix apps -- drafts` | Workspace and vault creation, editor loading, Explorer, imports, Markdown, Canvas, Bases, preferences, media metadata, reviewed publishing and recovery on disposable MongoDB and in-memory SQLite. Includes concurrent edits and simulated write failures. See [private draft storage](#private-draft-storage). |
| `npm run test:native --prefix apps -- backup` | [Encrypted backup](../BACKUPS.md), in-memory SQL compatibility and isolated restore, including failed reads, scanner rejection, storage conflicts and publication review. Uses disposable keys and loopback services. |
| `npm run test:native --prefix apps -- setup` | [Browser owner enrollment](../SELF-HOSTING.md#browser-owner-setup), one-use claims, concurrent requests and existing data protection. The browser suite checks the HTTPS handoff. |
| `npm run test:native --prefix apps -- browser` | Playwright Chromium and OpenSSL 3 for the managed HTTPS test (PATH or the standard Git for Windows installation) |
| `npm run test:native --prefix apps -- obsidian` | Playwright Chromium and `npm run build:obsidian --prefix apps` |

The default smoke tests require neither Chromium nor clamd. Browser and Obsidian tests use separate disposable databases. Rebuild after code changes so the checks exercise the current revision.

For a focused rerun, append a test-name pattern, for example `npm run test:native --prefix apps -- browser "unified Explorer|independent Cloudflare"`. The publishing tests use local files, isolated browser requests and simulated provider responses. Never supply live publishing tokens to a test run.

### Owner access and sessions

Existing installations keep their owner account, sign-in address, authenticator, recovery codes and MongoDB session store. No configuration change is required. Use **Account menu → Account security** to review signed-in devices and revoke one. **Sign out everywhere** ends all sessions, including the one you are using. Save any drafts first.

The [shared sign-in checks](api/src/ownerAccess.ts) verify the password and a fresh authenticator or recovery code. The [MongoDB adapter](api/src/mongoOwner.ts) records the device and consumes the code in one write. If two attempts use the same code, at most one succeeds. If the later browser session save fails, the server revokes the device. The accepted code stays spent. See [owner recovery](../SELF-HOSTING.md#recovery) if you lose your authenticator.

The server checks the owner, session version, device, 24-hour inactivity limit and seven-day maximum on private requests. The account retains up to 25 devices. Account changes recheck the requesting device when writing. Uploads, reviewed static publishing and GitHub exchange recheck access during processing.

The [private SQL adapter](api/src/sqlOwner.ts) is for disposable tests only. It stores a digest of each random session handle with its device. Revoking or evicting that device also removes its session. The tests use generated credentials and a separate local database. Never install private tables in the public reader database or grant the reader access to private tables. Installed editors still use Express and MongoDB for browser sessions. Owner creation, CLI recovery, migrations and restore also require MongoDB.

### Private draft storage

**MongoDB remains the only active editor database.** No installation changes or migration are needed. The [public D1 reader](../D1.md) still receives only separately approved snapshots. Never give that Worker access to private data.

The [workspace catalog](api/src/catalog.ts) checks ownership before it allows vault creation, dashboard listing or renaming. A new vault starts with an empty publication selection. The dashboard can list note paths, edit dates and favorites without loading note bodies or recovery records. Renaming a vault advances its revision and leaves the website title and live snapshot alone.

The [private editor view](api/src/editorView.ts) loads files, preferences, folder order and trash summaries from one consistent database snapshot. The browser receives the paths of live files and linked boards. Recovery text, Obsidian credentials and attachment storage locations stay out of this response.

The [Explorer interface](api/src/explorerDraft.ts) handles folder creation, moves, copies, ordering, trash and [reviewed document imports](#update-an-existing-vault). A single revision check covers the files, rewritten links, recovery records, order and selection changes. On a conflict, reload the vault and compare the files again. The MongoDB adapter changes only the name and path of a moved attachment, preserving the stored object and its provider.

The editor now uses [a shared note interface](api/src/noteDraft.ts) for ordinary Markdown creation, editing, deletion, restore, purge and history reads. The owner and workspace checks run before the editor calls this interface. The [MongoDB adapter](api/src/mongoNotes.ts) loads the draft, history, trash, settings and paths needed for conflict checks. Each successful save advances the expected revision, clears preview and external review state and leaves published content untouched. Moving a note to a private path also removes it from the draft selection. A conflicting save returns HTTP 409.

[Canvas and Base edits](api/src/resourceDraft.ts) use the same vault revision as Markdown. Converting a text card to a Markdown file saves the new note and the board link together. If the path conflicts or another edit wins, neither change is applied. Deleting a linked board revokes its Obsidian link. After restoring the board, issue a fresh link if you want to reconnect it. The portable editing code sees only device paths and expiry dates.

Favorites, saved searches and bookmark collections use the same interface. A star requires an active note and survives moving the note to trash and restoring it. Permanent purge removes its star. The searches and collections have their own version, so two concurrent changes to the same list cannot silently overwrite one another. None of these preference updates advance the content revision or invalidate publication approval.

The [SQL catalog](api/src/sqlCatalog.ts) and [draft adapter](api/src/sqlNotes.ts) support compatibility checks and an [offline archive rehearsal](../BACKUPS.md#optional-sql-compatibility-check). They store Markdown, Canvas and Base content across rows, verify the count, ordering and checksum on read, and update the dashboard summary and draft in a single conditional batch. A generation identifier prevents a losing writer from deleting the winner's rows or favorites. Every content save or vault rename rewrites the draft and its bounded recovery data. Updating preferences skips those rows. The checksum detects inconsistent data; it provides no encryption or authorization.

[Release records and Studio presets](api/src/workspaceRecords.ts) belong to the authorized workspace. Repeating a release fingerprint returns the original label and timestamp. Presets have a separate version per vault. Saving a layout checks the draft revision and excludes the address, author feed, boards, projects and publication permissions. Preset changes leave approved previews and published sites alone.

### Private feeds, attachments and publishing

The [RSS inbox](api/src/feedInbox.ts) belongs to one authorized workspace and has its own version. When an article is starred or marked as read during a refresh in another tab, the stale refresh cannot overwrite that change. Studio checks newly selected articles against the workspace’s [public feed choices](api/src/authorReader.ts). Refreshing or removing a subscription leaves the previously selected articles and published site unchanged.

The [attachment interface](api/src/mediaDraft.ts) checks file names, paths, vault limits and revisions. The database stores attachment metadata. File contents stay with the configured storage provider. Adding or removing a file invalidates pending reviews. An attachment used by the live site must be removed from the publication before it can be deleted.

The [upload store](api/src/uploadStore.ts) allows one upload at a time per owner. The server checks total and per-connection usage across the owner’s workspaces while holding a renewable lease. It rechecks the session after scanning and after storing the file. If a write or deletion fails, cleanup retries against the original storage connection and checks for draft and live references before deleting anything.

[Studio](api/src/studioDraft.ts) keeps autosaves private. Review the current selection before publishing, including after any edit. Studio and GitHub Pages use the same [snapshot builder](api/src/siteSnapshot.ts) to filter the selected content. Restoring a deployment requires a separate review and confirmation. The [SQL test adapter](api/src/sqlStudio.ts) stores reviewed site content separately from drafts, checks the snapshot parts on read, and updates the live copy, history and dashboard together. A withdrawn site keeps its permanent address. History lists at most five snapshots from the last 30 days.

The SQL tests use synthetic content, attachment metadata and a fresh schema. They simulate lease expiry, quota checks and failed cleanup without connecting to object storage. The adapter refuses to organize or publish drafts with unresolved external paths. The running editor still uses Node.js for scanning and feed downloads and MongoDB for private data, upload coordination, Obsidian grants, external deployment records and backups. There is no private SQL deployment, dual write, automatic migration or runtime database switch.

For an optional local D1 check, build the apps and use the temporary Miniflare installation described in [local verification](../D1.md#local-verification). From the repository root:

```sh
node apps/test/rehearseDrafts.mjs "/absolute/temp/worker-tools"
```

The test runs owner access, vault editing, RSS, attachment metadata and publication operations in Node against an isolated local D1 binding. A second disposable binding checks the [SQL rehearsal](api/src/sqlRehearsal.ts) with synthetic records. Its temporary Worker returns 404 on every route. It needs no account, network database, operator token or real vault. It does not test the Node authentication libraries inside a Worker, a deployed editor, provider limits or the performance of a full vault.

### Private Worker editor rehearsal

The [Fetch handler](api/src/sqlEditor.ts) runs the existing browser editor against a disposable private database. To check enrollment, editing, attachments and recovery on Node 24 with in-memory SQLite, build the apps and run this from the repository root:

```sh
node --test --test-concurrency=1 apps/api/test/sqlSetup.test.mjs apps/api/test/editor.test.mjs apps/api/test/inspection.test.mjs apps/api/test/sqlMedia.test.mjs
```

These tests include competing setup requests, expiry during owner creation, a lost enrollment response, a failed session binding after MFA, rate limits across handler instances and a delayed request whose session is revoked before the write.

To run authentication and editing inside local workerd, use the same [temporary Miniflare installation](../D1.md#local-verification) as above. Choose one command:

```sh
node apps/test/rehearseEditor.mjs "/absolute/temp/worker-tools"
node apps/test/rehearseEditor.mjs "/absolute/temp/worker-tools" --browser
```

The [runner](test/rehearseEditor.mjs) builds separate setup and editor Workers in memory, blocks outbound requests and discards local D1 and R2 on exit. Requests go through a loopback test service with a random ingress credential. It generates all credentials for this run. `--browser` also runs [Playwright](test/editorBrowser.mjs) with Chromium or the executable in `TEST_BROWSER_PATH`. It intercepts the test HTTPS origin, enrolls the owner, clears the setup screen, signs in, creates and reloads a Markdown note, uploads and displays a private image, opens the private Studio preview and verifies that signing out closes access to the image. Remove the temporary tools directory when finished.

The [temporary setup service](api/src/sqlSetup.ts) starts with a new private schema and checks that it is still empty before creating the owner. The setup token must be independent and expire within 30 minutes. A successful claim binds a secure cookie and CSRF token for at most ten minutes. The database enforces 20 claim attempts and five MFA attempts across handler restarts. The setup grant is removed in the transaction that creates the owner. The private login address and eight recovery codes are returned once. Setup creates no editor session. The runner replaces the entire setup Worker and its temporary configuration before sign-in.

The editor requires a private login address, password and MFA. It checks the HTTPS origin and CSRF token before accepting changes. A database check in the same transaction as each workspace write verifies the owner, workspace, device, session handle and expiry. A failed check rolls back the batch. Only the same-origin editor may frame the private reader preview. Tests of publication and withdrawal change snapshot rows inside the disposable database; no public site is served.

The [attachment routes](api/src/sqlMedia.ts) use one dedicated, private R2 binding. The test driver creates a random marker in an empty bucket and pins its SHA-256 digest in D1. A missing or mismatched marker blocks object access. Uploads use a renewable owner lease and the usual limits: 25 MiB per file, 250 MiB and 200 files per vault, 1,024 MiB across workspaces. The Worker buffers a single bounded upload and sends its bytes and expected media type to a private [Node inspection handler](api/src/mediaInspection.ts). It omits filenames, vault paths and session headers. The handler checks file signatures, streams the bytes to clamd and validates Samsung archives. Only a clean response matching the media type and checksum permits a create-only R2 write.

The [test daemon](test/scanFixture.mjs) implements the clamd streaming protocol and accepts only a specific synthetic PNG. **It provides no malware detection.** The rehearsal tests failure handling and byte integrity. A real installation would require an independently secured scanner service, a maintained antivirus engine and verified private networking. Never expose the scanner, bucket or setup service to the public reader.

Private downloads support single byte ranges. The editor checks the stored size and R2 checksum against the private draft. Uploads and deletions expire review, and a live reference blocks deletion. After an uncertain write or failed removal, a later upload retries due cleanup jobs after checking draft and live references. There is no scheduled cleanup service in the rehearsal.

For [offline recovery](api/src/sqlRecovery.ts), the runner closes the editor routes and uses a local Node process. Rotating the login address, resetting the password or replacing MFA increments the account version, revokes all devices and records a security event in one transaction. A competing recovery using an older version fails. The test checks the original vault and starts the editor again to sign in with the new credentials. With `--browser` it also retrieves the original private image and compares every byte. Neither Worker includes the recovery module.

**Local tests only.** There is no supported SQL installation, persistent recovery command or production migration. Use the [installed editor's setup instructions](../SELF-HOSTING.md#browser-owner-setup) for a real owner. The runner supplies test assets and a fixed client bucket. S3, named connections, feed downloads, Obsidian grants and external publishing remain unavailable in the Worker. The RSS inbox is read-only. Some controls in the shared UI still require the installed editor. These checks do not establish production ingress security, live memory, CPU or database limits, or free-tier suitability. Keep the [public D1 Worker](../D1.md) entirely separate.

### Complete release checks

From the repository root, `npm test` runs the desktop reader and Studio tests. `python3 scripts/check-packages.py` builds both ZIPs in a temporary directory and checks profile isolation. `node scripts/check-repository.mjs` checks for local files that should stay out of Git.

After building both workspaces, `npm test --prefix apps` compiles the API and runs its tests. Locally, database tests are skipped without `TEST_MONGODB_URI`. CI requires the database. Run the full suite against a disposable loopback MongoDB instance dedicated to tests:

```sh
npm ci --prefix apps --ignore-scripts
npm audit --prefix apps --audit-level=high
npm run typecheck --prefix apps
npm run build --prefix apps
npm run build:obsidian --prefix apps
npm exec --prefix apps -- playwright install chromium
TEST_MONGODB_URI=mongodb://127.0.0.1:27017 node --test apps/obsidian/test.mjs
TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm run test:integration --prefix apps
```

In PowerShell, set `$env:TEST_MONGODB_URI = 'mongodb://127.0.0.1:27017'` before running `npm run test:integration --prefix apps`. To use an existing Chromium-based browser, set `TEST_BROWSER_PATH` to its executable instead of installing Chromium. Tests use random database names, disposable local media directories and a local S3 test server. They never load `apps/api/.env`. Live R2 and deployment checks are separate.

The GitHub Actions workflow runs these checks and scans the branch history with Gitleaks. The separate `containers` job builds the image and starts a disposable Compose project with MongoDB and ClamAV. It verifies owner login, private probes, a scanned upload, a byte-range download and denial of unpublished media. It removes the job's temporary volumes on exit. No local container engine or cloud credentials are required. A hosted run and branch protection settings must be verified on GitHub before release.
