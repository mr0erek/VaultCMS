# VaultCMS Cloud

The optional React workspace lets you write Markdown in the browser, import notes from Obsidian, and publish selected notes through Site Studio. The Express API stores private vaults and published snapshots in MongoDB. Each account can own several workspaces, each with multiple vaults.

## Run locally

1. Install Node.js 22.13 or newer and start MongoDB. Use a local MongoDB service, an Atlas database, or, if you have Docker, a local test instance:

   ```sh
   docker run --rm --name vaultcms-mongo -p 127.0.0.1:27017:27017 mongo:8
   ```

2. Copy `apps/api/.env.example` to `apps/api/.env`. Set `SESSION_SECRET` to a random value. Generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Set `MONGODB_URI` if you're using a different MongoDB address.
3. From the repository root:

   ```sh
   npm ci --prefix apps
   npm run dev --prefix apps
   ```

4. Open <http://localhost:5173> and sign up or sign in. New accounts get a **Personal** workspace automatically. Vite proxies `/api` to Express at `127.0.0.1:3001`.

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
4. Click **Publish website**, then **View site**. Visitors can open that URL without an account. The link points to the running application: a `localhost` link is local to your computer. To share over the internet, host the app and API on your public HTTPS origin.
5. Further edits and deletions affect the private vault only. Preview and **Publish update** to replace the live snapshot, or use **Unpublish site** to remove it. Each vault has one live snapshot. **Deployment history** keeps up to five replaced or unpublished snapshots privately for 30 days from archival. These copies can include previously published notes even after purging the private originals. Historical media are references: deleting the attachment prevents restoring the affected snapshot. **Review deployment** opens a private preview. Confirm **Republish deployment** to change the live site at its existing URL. Private edits and Studio settings are preserved.

This version supports up to 300 UTF-8 Markdown notes per vault, 256K characters per note and 2 MiB of serialized note data. ZIP input is capped at 32 MiB and 2,000 entries. A browser worker checks paths, counts, declared sizes, actual decoded lengths and checksums. Use unencrypted stored or deflated entries. If the archive fails validation or exceeds the one-minute processing limit, extract it locally and use **Choose folder**. Import skips hidden and underscore-prefixed paths, `session-*.md` transcripts and plugins. Check **Include supported media** before choosing files to import attachments too. **Export vault** saves active notes, current Canvas and Base files and all library files in a ZIP. If another tab saves first, copy any unsaved file source and export your local Markdown edits before reloading.

In **Read** or **Split**, the cards below each note open the previous or next Markdown note in Explorer order, across folders. Temporary searches and collapsed folders do not change that order. The first and last notes only show the available direction. Previews and published articles follow the same order for listed notes, even when display titles differ from filenames. A single note or an unlisted article has no neighboring links in the public reader.

### Organize a vault

**Explorer → All files** shows Markdown, Canvas, Base and supported attachments together. Use search or the file type filter to narrow the tree. Select a filename to open it directly. **Collapse all folders** makes root files easier to reach. Closed folders are remembered for this browser tab.

- Drop an item in the middle of a folder to move it inside, between rows to reorder, or on the **Explorer** heading to return it to the root. Use **…**, right-click or long-press for **Move up**, **Move down**, rename, destination, cut, copy and duplicate. **Select files** or Ctrl/Cmd-click lets you move several items together. Paste from a destination folder’s menu or use **Paste at root**.
- Use **New folder** to create an empty folder. Trashing a folder sends notes to the note trash and boards and Bases to their own trash. Empty folders are removed. Move attachments out before trashing or copying a folder that contains them. Copy individual attachments with **Duplicate**; permanently delete them in **Media library**. Live attachments must first be removed from the site.
- Moves preserve note and attachment IDs and update recognized wiki links, inline Markdown links, Canvas files and backgrounds, simple Base path filters and Studio destinations. Review ambiguous names, plugin-specific data, complex queries and unusual Markdown manually. Disconnect editors and Obsidian before moving a shared board or rewriting its references. Normal history limits still apply.
- A lock indicates a private path, a clock indicates a pending selection, recent edit or exclusion, and a globe indicates a live path. Hover for details. These indicators describe paths and recent changes; **Site Studio → Content** controls publication. The website receives only the order of listed paths and their folders. Empty folders, searches and collapsed states stay private.

### Update an existing vault

Use **My vaults → Import files**, the upload icon beside **Explorer**, or **Canvas → Files → Import files**. You can also drop files onto Explorer. Choose the vault root and select your entire Obsidian folder to preserve the folder structure, or choose an existing destination folder before selecting individual files. Review the paths before importing a ZIP, especially if it contains an extra top-level folder.

Unchanged files are skipped. Changes default to **Skip**; use **Compare source**, then **Replace** to keep the existing path and note ID, or **Keep both** to provide a new path. References are not rewritten for copies. Unsupported Canvas or Base structures can be kept privately as source for repair. Review missing embeds and Canvas references. **Import selected** writes all documents together, preserves omitted files and records previous versions within history limits. If the vault changed, reload and compare again. Replacing a shared or linked board requires an extra confirmation.

Attachments are optional and uploaded individually after documents. Existing media names are skipped. If an upload fails, completed files remain saved. Retry missing attachments through **Media library**. New files start private, and replacements retain their previous draft selections. Review in Studio before publishing again.

### Edit Canvas and Base files

Select a connection to edit its arrow direction, endpoints and routing. **Straight when facing** falls back to an elbow when cards face away from one another. The editor, published reader and image exports share the path calculation. Double-click a connection to edit its label. For local `.canvas` editing and manual transfers see the [desktop plugin instructions](obsidian/README.md).

Open **Canvas** in the vault toolbar or **Explorer → Boards**. Enter a file name and choose **New Canvas** or **New Base**. Use the file name in the header to switch files. Open **Files** (the folder icon) to create more files, edit source, review history or restore deleted files. The editor saves after a one-second pause, including changes to raw JSON and YAML. **Ctrl/Cmd + S** saves immediately. **Done** (the check mark) saves and returns to the vault. Changes invalidate a Studio preview and leave the published snapshot untouched.

The file switcher searches folders and filenames. Recent paths and Canvas pan/zoom positions are remembered in the current tab. On a transient save failure the editor retries twice. Keep the tab open until **Saved** appears. If the error persists, copy your changes before leaving. There is no persistent offline queue.

If a Canvas opens as source because of invalid dimensions, **Repair sizes** is available when resizing alone would produce a valid board. It adjusts the affected cards to the supported size range, keeps links and custom fields, and autosaves the result. For a previously saved board, the original is available under **Files → File history**. No repair happens just by opening a board.

- Choose **Add a card** or **Templates** on an empty board. The bottom toolbar adds text, files, links and groups. If several vault files are available, choose **File** and search by name. File cards preview linked notes or supported media for the owner. Check vault-relative references after moving files.
- Choose **Select** (`V`) to move cards or drag a selection rectangle. Choose **Pan** (`H`) to move around without moving cards. Scroll to zoom, or use **Fit board**, the minimap and **Fullscreen**. Double-click empty space to add a text card. Double-click a text card to edit Markdown inline. On a phone, tap a card and choose **Edit** or use its three-dot menu.
- Drag between dots to connect cards, then select a curve to label it or change arrowheads. Drag a card to move it or resize with its handles. Moving a group also moves cards fully inside it. Shift-drag a selection, then use the toolbar to align or recolor it. **Snap to grid** uses 20-pixel increments.
- Right-click or long-press a card, connection, selection or the background. Drop a connection on empty space to add a connected card. Select a connection to reconnect it or press **Shift + R** to reverse it. **Guides** snaps nearby left and top edges when grid snapping is off. **Ctrl/Cmd + G** frames the selection. Locks and read-only mode are editing conveniences; anyone with edit access can still change the source.
- Use **Ctrl/Cmd + K** for commands and **?** for shortcuts. **Library** (`/`) lists components, templates and vault files. Drag an item onto the board or click to add it. A Markdown file card accepts `#Heading` and `#^block` in its inspector. **Convert to Markdown file** saves a text card as a private note and replaces the card with a file reference. Its path remains visible on shared boards. Bringing a card to the front or sending it back also changes its position in the lesson order.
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

### Share a Canvas

1. The recipient signs in, opens **Dashboard → Account menu → Shared canvases** and chooses **Create recipient code**. Send that code directly to the owner.
2. The owner opens the saved board, selects **Share**, enters a private label and the recipient code, then chooses **Grant edit access**. Check the code with the recipient first. The label is for the owner's records. The limit is 30 grants across all boards in one vault.
3. The recipient reopens **Shared canvases** and selects the file. Editing access includes the entire `.canvas` source, including paths, plugin fields, answers and later edits. Review those contents before sharing. The recipient cannot access linked file contents, history, trash, Studio or other vault files through this grant.
4. Visible idle boards check for changes every four seconds. Independent edits to different cards and connections merge. If edits overlap, compare both sources and choose which version of each conflicting file to keep. Copy any text you want from the other version first. The selection applies to the whole conflicting file.
5. Use **Share → Revoke** to stop further access. Existing copies held by a recipient cannot be recalled. Review shared content before publishing. There are no live cursors or offline synchronization.

## Knowledge Explorer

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
- Use the desktop (1280px), tablet (768px), mobile (390px), fullscreen or new-tab controls. Preview URLs require workspace access and expire on the next vault revision. Visitors can open `/reader/index.html?site=<id>` and copy links to notes or steps. Existing `#/site/<id>` URLs redirect there. Preferences and bookmarks are local to the browser and scoped separately to each site or preview revision.

The web build assembles `apps/web/public/reader/` from `studio/reader-files.json` and the root `dist/` engine. Run the web build or restart Vite after changing the engine or adapter. The cloud bundle omits demo content, site configuration, static attachments and local vault recovery. Readers share the app origin unless `PUBLIC_ORIGIN` is set. Repository details and embedded videos contact GitHub, YouTube or Bilibili only on reader interaction.

## Media library

1. Open **Media library** in the explorer or drop files onto the editor. Select a file to preview, download, delete or **Insert into note**. In write and split modes this replaces the current selection; in read mode it appends to the note.
2. Use **Split** or **Read** to see embeds such as `![[Media/diagram.png]]` or `![Diagram](Media/diagram.png)`. Audio and video use browser playback controls. PDFs include an **Open PDF** link for browsers without inline PDF support.
3. In **Site Studio → Content**, select files under **Media**, preview and publish. Every selected file is public, including unlisted files. Publishing a note alone does not grant access to its attachments. The note text itself, including any filenames or labels in it, is public.
4. To withdraw a file, deselect it, preview and publish the update, or unpublish the site. Files still on the live site cannot be deleted. Deleting a library file is permanent and leaves any Markdown references in place.

Supported formats: PNG, JPEG, GIF, WebP, PDF, MP3, WAV, M4A, MP4, WebM and Samsung Notes (`.sdocx`). Limits: **25 MiB per file**, **200 files and 250 MiB per vault**. The API checks file signatures or archive structure against extensions. Use unique filenames across all folders. New individual uploads default to `Media/`. ZIP and folder imports retain attachment paths, and exports use the current Explorer paths. During import the vault is created first; if a file fails, open the created vault and upload the remaining files from the library.

**Samsung Notes (experimental).** Upload original `.sdocx` files through Media or import with supported media enabled. The server accepts unencrypted archives with `note.note`, 1–200 `.page` entries, at most 1,000 entries and 48 MiB expanded. The private viewer uses [samsung-notes](https://github.com/leivorn/sdocx) in a browser worker. It limits rendering to 500,000 stroke points and 25 seconds per page request. Ink, text, shapes and supported images may differ from Samsung Notes. Embedded PDF backgrounds are omitted. Check against the original before sharing. Password-protected notes, OCR and stroke editing are unsupported.

Use `![[Media/Sketch.sdocx]]` or `![[Media/Sketch.sdocx#page=2]]` in private Markdown. On Canvas, add a handwriting file and set `#page=2` in the inspector. Use the thumbnails or arrows, zoom and pan, or download the current page as PNG or a raster PDF. The original is available through **Download** and vault ZIP export. **Save page to Media** creates a separate private PNG. To publish, embed the PNG in the note or swap the Canvas file to it, select that PNG in Studio, preview, then publish. Originals cannot be selected for publication. Filenames written in published Markdown remain part of the source.

### Configure private Cloudflare R2 storage

Development works without a Cloudflare account. With the R2 fields empty, the API stores bytes under `~/.vaultcms/media` on the API host. MongoDB holds file metadata and publication selections. Back up both locations. Production uploads require R2 and a configured scanner.

Install ClamAV, maintain its signature database and set `CLAMSCAN_PATH` to the absolute path of the `clamscan` executable. Production rejects new uploads if scanning is unavailable. Development skips scanning when no path is configured. Existing media are not retroactively scanned. The API streams fixed-length uploads into a private temporary directory, checks the file signature, scans the file and only then stores it. Allow sufficient private temporary storage. Interrupted processes may leave temporary files; include stale staging directories in operational cleanup.

The default account allowance is 1 GiB across workspaces (`ACCOUNT_MEDIA_MIB=1024`). One upload runs per account across API instances, with four concurrent uploads per process. A crashed writer's lease expires after ten minutes. The API retries unreferenced object cleanup from `mediaRemovals` every minute for due jobs. Keep the same storage configuration across replicas.

1. In Cloudflare R2, create a private bucket. Leave public access disabled. Create R2 S3 credentials with **Object Read & Write** permission scoped to this bucket.
2. In `apps/api/.env` (or the API host's environment), set `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Use the account ID and S3 access key pair, not the Cloudflare dashboard token. Restart the API. **Media library** should show **Cloudflare R2**.
3. Upload and download a test file. The server proxies reads, including byte ranges, and writes to `vaultcms/<vault-id>/<file-id>`. No browser R2 credentials, public bucket URL or bucket CORS rules are needed. Allow 25 MiB uploads through the reverse proxy.

Enabling R2 affects new uploads. Development can still read local files from the original API host. Before moving to production, export local vaults and import their ZIPs with media enabled on the R2-configured server, then review and republish as needed. Production does not read the development media directory.

## Navigate a vault

- Open notes in tabs from Explorer. Click a folder to collapse it. **Rename or move** also works with the keyboard and creates folders from paths. See [Organize a vault](#organize-a-vault) for supported link updates.
- Use **Ctrl/Cmd + K** for commands, **Ctrl/Cmd + O** to switch notes, and **Ctrl/Cmd + S** to save immediately. Use **Focus mode** to hide the sidebars and **Esc** to bring them back. Drag the sidebar dividers or focus one and use the arrow keys.
- Use the formatting toolbar or type `/` at the start of a line. The **Write-up (draft)** template creates a draft with headings for steps, evidence and takeaways. Remove `draft: true` before selecting it for publication. **Rename vault** in the command palette preserves the website title and link.
- In the explorer and graph, combine quoted phrases, excluded terms (`-draft`), `path:Guides`, `tag:work`, `property:status=open`, `is:favorite`, `is:linked` and `is:orphan`. **Searches & bookmarks** stores up to 40 named searches and collections privately per vault. Orphan checks use the entire saved vault.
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

Use `npm run build --prefix apps` to build both apps. To serve the dashboard and API from one Node.js process behind HTTPS, set `NODE_ENV=production` and set `APP_ORIGIN` to the public HTTPS origin (no path). Then use `npm start --prefix apps`. If a trusted reverse proxy terminates TLS, set `TRUST_PROXY_HOPS` to the exact number of proxies between the process and browser. It starts on port `3001` unless `PORT` is set.

### Access during beta

For production, set `PUBLIC_ORIGIN` to a separate HTTPS hostname, preferably on another registrable domain. Route both HTTPS hosts to the API and preserve the exact `Host` header. The publishing host serves only reader files, public site snapshots and published media. It has no sign-in or private workspace routes. Legacy site links redirect to the publishing origin. Keep caches disabled for API routes and verify withdrawal on the actual proxy. `/api/v1/health` checks the process; `/api/v1/ready` also checks MongoDB on the app host.

`REGISTRATION` defaults to `closed` in production and `open` in development. Production requires SMTP to open registration. Keep beta signup behind a private access gateway. Existing accounts can still sign in when registration is closed.

- Set `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM` together. `SMTP_PORT` defaults to 465 (implicit TLS); other ports require STARTTLS. With mail configured, new users complete signup by following an emailed link and setting a password. Existing users can request verification in **Account menu → Account security**. Signup and verification links last one hour. **Forgot password?** sends a 20-minute link only for verified accounts. Resetting revokes all sessions and preserves two-factor authentication. Without SMTP, development supports direct signup and has no email recovery.
- Set `MFA_KEY` to an independent, random 32-byte key encoded as 64 hex characters. Store it securely with backups, identically on every replica. Avoid changing it without migrating enrolled secrets. Production requires it for enrollment. Development derives a fallback from `SESSION_SECRET`; configure a persistent key before enrolling long-lived accounts. Enter the setup key in a time-based authenticator and confirm a six-digit code within ten minutes. Save all eight single-use recovery codes offline. Enabling or disabling MFA signs out other devices.
- **Account security** lists signed-in browsers and lets you revoke a device. The newest 25 sessions are retained. Activity events expire after 30 days. MongoDB stores shared 15-minute rate limits for authentication, email, sensitive account actions and creation requests. All replicas need the same `SESSION_SECRET`.

Sessions expire after 24 hours of inactivity or seven days from sign-in, whichever comes first. Sessions issued before this upgrade require another sign-in. Passwords and vaults are unchanged. Open the account menu at the top right of the dashboard to **Sign out** or **Sign out everywhere**. The latter revokes existing sessions across API replicas on their next protected request. Save unsynced edits first. To suspend an account administratively, set `disabled: true` and increment its `sessionVersion` in one MongoDB update. This blocks login and private access. Public snapshots remain available until unpublished.

The API can read vault contents to support editing and publication. Keep production databases, R2 credentials and backup access restricted. Existing static sites and desktop ZIPs work independently of the cloud service.

## Verify

From the repository root, `npm test` runs the desktop reader and Studio tests. `python3 scripts/check-packages.py` builds both ZIPs in a temporary directory and checks profile isolation. `node scripts/check-repository.mjs` checks for local files that should stay out of Git.

For a quick cloud check, `npm test --prefix apps` compiles the API and runs its tests. Locally, database tests are skipped without `TEST_MONGODB_URI`. CI requires the database. Run the full suite against a disposable loopback MongoDB instance, for example the Docker instance above:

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

The GitHub Actions workflow runs these checks and scans the branch history with Gitleaks. It requires no cloud credentials. A hosted run and branch protection settings must be verified on GitHub before release.
