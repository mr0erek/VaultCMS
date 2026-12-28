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
- **Unpublished** lists notes missing from the current live snapshot. A note that has been edited since publication still has a live version. Review changes in **Websites → Site Studio** before publishing an update.
- The appearance selector beside the account menu switches between **System**, **Light** and **Dark**. Your theme and favorites are stored privately in MongoDB and available on other devices. The website theme is independent. Use the panel buttons in the editor to hide or show the explorer and note details.

## Write and publish in the browser

1. Choose **Create vault** to start empty, or **Import vault** to review the files in a folder, ZIP or Markdown selection before upload.
2. In the explorer, choose **New note**. A path such as `Guides/Start.md` creates the folder as part of the path. Notes autosave as you type. **Split** shows a live preview; `[[Other note]]` and `[[Folder/Note|label]]` link to other notes in the vault.
3. Open **Site Studio**, choose a title and theme, and select the notes to include. **Preview website** saves these settings and returns a private preview. Review both paths and content, including link text. Notes marked `draft: true` or `publish: false` cannot be included. Raw YAML frontmatter is removed. Optional metadata is described below.
4. Click **Publish website**, then **View site**. Visitors can open that URL without an account. The link points to the running application: a `localhost` link is local to your computer. To share over the internet, host the app and API on your public HTTPS origin.
5. Further edits and deletions affect the private vault only. Preview and **Publish update** to replace the live snapshot, or use **Unpublish site** to remove it. Each vault has one live snapshot. **Deployment history** keeps up to five replaced or unpublished snapshots privately for 30 days from archival. These copies can include previously published notes even after purging the private originals. Historical media are references: deleting the attachment prevents restoring the affected snapshot. **Review deployment** opens a private preview. Confirm **Republish deployment** to change the live site at its existing URL. Private edits and Studio settings are preserved.

This version supports up to 300 UTF-8 Markdown notes per vault, 256K characters per note and 2 MiB of serialized note data. ZIP input is capped at 32 MiB and 2,000 entries. A browser worker checks paths, counts, declared sizes, actual decoded lengths and checksums. Use unencrypted stored or deflated entries. If the archive fails validation or exceeds the one-minute processing limit, extract it locally and use **Choose folder**. Import skips hidden and underscore-prefixed paths, `session-*.md` transcripts and plugins. Check **Include supported media** before choosing files to import attachments too. **Export vault** saves active notes, current Canvas and Base files and all library files in a ZIP. If another tab saves first, copy any unsaved file source and export your local Markdown edits before reloading.

### Edit Canvas and Base files

Open **Canvas** in the vault toolbar or **Explorer → Canvas & Bases**. Choose a file or enter a path and choose **New Canvas** or **New Base**. The editor saves after a one-second pause, including changes to raw JSON and YAML. **Ctrl/Cmd + S** saves immediately. **Save files** saves and returns to the vault. Check the save status before leaving. Changes invalidate a Studio preview and leave the published snapshot untouched.

- Drag the background to pan, scroll to zoom, or use **Fit board**, the minimap and **Fullscreen**. Double-click empty space to add a text card. Double-click a text card to edit Markdown inline. The card inspector also supports file, link and group cards. File cards preview linked notes or supported media for the owner. Check vault-relative references after moving files.
- Drag between dots to connect cards, then select a curve to label it or change arrowheads. Drag a card to move it or resize with its handles. Moving a group also moves cards fully inside it. Shift-drag a selection, then use the toolbar to align or recolor it. **Snap to grid** uses 20-pixel increments.
- Use **Ctrl/Cmd + A** to select all, **C** and **V** with the same modifier to copy and paste inside this board, **D** to duplicate, **Z** to undo and **Shift + Z** to redo. Copies include connections within the selection. Undo retains up to 60 steps for the active file and resets on file switches or merged remote changes.
- Expand **Lesson step** to add a title, description and optional question with its answer. To add a branch, connect a main-path card to another card, then fill in **Optional branch choice**. Each destination must be unique, cannot be the first card and cannot have branches of its own. Use up to 12 choices per step. The lesson fields are VaultCMS extensions in the private Canvas JSON. In Studio, enable both the guided walkthrough and **Publish authored lessons** to publish these fields. This includes answers, even when the reader initially hides them.
- For a Base, choose table, list or cards, then edit columns, row limit, sort and filter. Try `file.name, file.tags` and `file.hasTag("guide")`. Use **Edit source** for compound YAML filters or unsupported fields. Visual changes can reformat JSON or YAML. Unedited files keep their original text. Review the resulting rows in Studio.

**File history** lets the owner inspect and restore earlier saves. The newest 100 earlier versions or 1 MiB, whichever fills first, are shared across Canvas and Base files in a vault. **Delete file** moves the saved file into **File trash** (50 entries or 600 KiB per vault), removes it from Studio selection and revokes editing access. Restoring a file requires its original path to be free. **Delete forever** removes the trashed copy and its earlier versions. Export a ZIP for a separate backup. Live sites and deployment history have separate retention.

### Share a Canvas

1. The recipient signs in, opens **Dashboard → Account menu → Shared canvases** and chooses **Create recipient code**. Send that code directly to the owner.
2. The owner opens the saved board, selects **Share**, enters a private label and the recipient code, then chooses **Grant edit access**. Check the code with the recipient first. The label is for the owner's records. The limit is 30 grants across all boards in one vault.
3. The recipient reopens **Shared canvases** and selects the file. Editing access includes the entire `.canvas` source, including paths, plugin fields, answers and later edits. Review those contents before sharing. The recipient cannot access linked file contents, history, trash, Studio or other vault files through this grant.
4. Visible idle boards check for changes every four seconds. Independent edits to different cards and connections merge. If edits overlap, compare both sources and choose which version of each conflicting file to keep. Copy any text you want from the other version first. The selection applies to the whole conflicting file.
5. Use **Share → Revoke** to stop further access. Existing copies held by a recipient cannot be recalled. Review shared content before publishing. There are no live cursors or offline synchronization.

## Knowledge Explorer

The **Preview website** and **View site** actions both load the `vol1` Knowledge Explorer v3.1 document. It owns its navigation, responsive styles, fonts, reading settings, bookmarks, search, graph, code views, file browser and note links. Editor **Split** and **Read** remain private Markdown views.

- **Branding & typography** controls the headline, introduction, cover, logo, font, text size and accent. New sites start with Alpine dusk. To use your own images, select them in **Public attachments** first. Old Forest sites use a custom palette on Midnight.
- **Identity & colors** lets you customize your profile, site description, footer and palette. **Homepage & navigation** lets you start at the overview or a selected note, link the original Before/After/Diff example to a note, reorder home sections and choose which primary links to show. Hiding a link does not restrict access to a published item.
- **Publish reader metadata** is off by default. It allows `title`, `tags`/`tag`, `aliases`/`alias`, `summary`, `date`, `project`, `writeup`/`category`, selected `writeup_canvas`, and `prerequisites` and `relationships` between selected notes. Use vault-relative paths such as `Guides/Start.md`. Relationship headings and explanations (`why`) are public. Inline tags are derived from the published Markdown itself.
- **Canvas & Bases** accepts up to 50 `.canvas` and `.base` files (256 KiB each, 512 KiB serialized total). Select them individually, along with at least one note. Standard Canvas supports up to 500 cards and 1,000 edges. File cards and backgrounds must point to selected vault paths, including `Media/` for attachments. The optional walkthrough follows up to 60 non-group cards in file order. File cards provide evidence links. Base table, list and card views use the reader's supported filters and sort fields over selected notes. Formulas, grouping and summaries cannot be published. Desktop `_Site.md` settings are not imported.
- **Review public content** lists the snapshot settings, note and resource text, media filenames, types and sizes. Inspect media contents separately in the preview.
- **Publishing health** runs inside the signed-in preview. Check unresolved references (up to 100), unlinked notes, duplicate bodies and unused files. These are review aids; inspect the selection for sensitive information yourself. Selected text, file paths, card contents and query definitions can be read by anyone after publishing.
- Use the desktop (1280px), tablet (768px), mobile (390px), fullscreen or new-tab controls. Preview URLs require workspace access and expire on the next vault revision. Visitors can open `/reader/index.html?site=<id>` and copy links to notes or steps. Existing `#/site/<id>` URLs redirect there. Preferences and bookmarks are local to the browser and scoped separately to each site or preview revision.

The web build assembles `apps/web/public/reader/` from `studio/reader-files.json` and the root `dist/` engine. Run the web build or restart Vite after changing the engine or adapter. The cloud bundle omits demo content, site configuration, static attachments and local vault recovery. Readers share the app origin unless `PUBLIC_ORIGIN` is set. Repository details and embedded videos contact GitHub, YouTube or Bilibili only on reader interaction.

## Media library

1. Open **Media library** in the explorer or drop files onto the editor. Select a file to preview, download, delete or **Insert into note**. In write and split modes this replaces the current selection; in read mode it appends to the note.
2. Use **Split** or **Read** to see embeds such as `![[Media/diagram.png]]` or `![Diagram](Media/diagram.png)`. Audio and video use browser playback controls. PDFs include an **Open PDF** link for browsers without inline PDF support.
3. In **Site Studio**, select files under **Public attachments**, preview and publish. Every selected file is listed on the public site. Publishing a note alone does not grant access to its attachments. The note text itself, including any filenames or labels in it, is public.
4. To withdraw a file, deselect it, preview and publish the update, or unpublish the site. Files still on the live site cannot be deleted. Deleting a library file is permanent and leaves any Markdown references in place.

Supported formats: PNG, JPEG, GIF, WebP, PDF, MP3, WAV, M4A, MP4 and WebM. Limits: **25 MiB per file**, **200 files and 250 MiB per vault**. The API checks file signatures against extensions. Media is matched by filename, ignoring case and folders, so use unique names. Exports collect attachments under `Media/` and preserve your Markdown verbatim. For portable links use `Media/` or a bare filename. During import the vault is created first; if a file fails, open the created vault and upload the remaining files from the library.

### Configure private Cloudflare R2 storage

Development works without a Cloudflare account. With the R2 fields empty, the API stores bytes under `~/.vaultcms/media` on the API host. MongoDB holds file metadata and publication selections. Back up both locations. Production uploads require R2 and a configured scanner.

Install ClamAV, maintain its signature database and set `CLAMSCAN_PATH` to the absolute path of the `clamscan` executable. Production rejects new uploads if scanning is unavailable. Development skips scanning when no path is configured. Existing media are not retroactively scanned. The API streams fixed-length uploads into a private temporary directory, checks the file signature, scans the file and only then stores it. Allow sufficient private temporary storage. Interrupted processes may leave temporary files; include stale staging directories in operational cleanup.

The default account allowance is 1 GiB across workspaces (`ACCOUNT_MEDIA_MIB=1024`). One upload runs per account across API instances, with four concurrent uploads per process. A crashed writer's lease expires after ten minutes. The API retries unreferenced object cleanup from `mediaRemovals` every minute for due jobs. Keep the same storage configuration across replicas.

1. In Cloudflare R2, create a private bucket. Leave public access disabled. Create R2 S3 credentials with **Object Read & Write** permission scoped to this bucket.
2. In `apps/api/.env` (or the API host's environment), set `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Use the account ID and S3 access key pair, not the Cloudflare dashboard token. Restart the API. **Media library** should show **Cloudflare R2**.
3. Upload and download a test file. The server proxies reads, including byte ranges, and writes to `vaultcms/<vault-id>/<file-id>`. No browser R2 credentials, public bucket URL or bucket CORS rules are needed. Allow 25 MiB uploads through the reverse proxy.

Enabling R2 affects new uploads. Development can still read local files from the original API host. Before moving to production, export local vaults and import their ZIPs with media enabled on the R2-configured server, then review and republish as needed. Production does not read the development media directory.

## Navigate a vault

- Open notes in tabs from the explorer. Click a folder to collapse it. Drag a note onto a folder or onto **Explorer** for the root. **Rename or move** also works with the keyboard and creates folders from paths. Moving a note does not rewrite links in other notes.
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
npm exec --prefix apps -- playwright install chromium
TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm run test:integration --prefix apps
```

In PowerShell, set `$env:TEST_MONGODB_URI = 'mongodb://127.0.0.1:27017'` before running `npm run test:integration --prefix apps`. To use an existing Chromium-based browser, set `TEST_BROWSER_PATH` to its executable instead of installing Chromium. Tests use random database names, disposable local media directories and a local S3 test server. They never load `apps/api/.env`. Live R2 and deployment checks are separate.

The GitHub Actions workflow runs these checks and scans the branch history with Gitleaks. It requires no cloud credentials. A hosted run and branch protection settings must be verified on GitHub before release.
