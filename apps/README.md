# VaultCMS MERN dashboard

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

## Write and publish in the browser

1. Choose **Create vault** to start empty, or **Import vault** to review the files in a folder, ZIP or Markdown selection before upload.
2. In the explorer, choose **New note**. A path such as `Guides/Start.md` creates the folder as part of the path. Notes autosave as you type. **Split** shows a live preview; `[[Other note]]` and `[[Folder/Note|label]]` link to other notes in the vault.
3. Open **Site Studio**, choose a title and theme, and select the notes to include. **Preview website** saves these settings and returns a private preview. Review both paths and content, including link text. Notes marked `draft: true` or `publish: false` cannot be included. YAML frontmatter is removed from published notes.
4. Click **Publish website**, then **View site**. Visitors can open that URL without an account. The link points to the running application: a `localhost` link is local to your computer. To share over the internet, host the app and API on your public HTTPS origin.
5. Further edits and deletions affect the private vault only. Preview and **Publish update** to replace the live snapshot, or use **Unpublish site** to remove it. Each vault has one live snapshot.

This version supports up to 300 UTF-8 Markdown notes per vault, 256K characters per note and 2 MiB of serialized note data. ZIP input is capped at 32 MiB; extract larger ZIPs and use **Choose folder**. Import skips hidden and underscore-prefixed paths, Canvas, Bases and plugins. Check **Include supported media** before choosing files to import attachments too. **Export vault** saves active Markdown files and all library files in a ZIP. If another tab saves first, export your local edits before reloading to resolve the conflict.

## Media library

1. Open **Media library** in the explorer or drop files onto the editor. Select a file to preview, download, delete or **Insert into note**. In write and split modes this replaces the current selection; in read mode it appends to the note.
2. Use **Split** or **Read** to see embeds such as `![[Media/diagram.png]]` or `![Diagram](Media/diagram.png)`. Audio and video use browser playback controls. PDFs include an **Open PDF** link for browsers without inline PDF support.
3. In **Site Studio**, select files under **Public attachments**, preview and publish. Every selected file is listed on the public site. Publishing a note alone does not grant access to its attachments. The note text itself, including any filenames or labels in it, is public.
4. To withdraw a file, deselect it, preview and publish the update, or unpublish the site. Files still on the live site cannot be deleted. Deleting a library file is permanent and leaves any Markdown references in place.

Supported formats: PNG, JPEG, GIF, WebP, PDF, MP3, WAV, M4A, MP4 and WebM. Limits: **25 MiB per file**, **200 files and 250 MiB per vault**. The API checks file signatures against extensions. Media is matched by filename, ignoring case and folders, so use unique names. Exports collect attachments under `Media/` and preserve your Markdown verbatim. For portable links use `Media/` or a bare filename. During import the vault is created first; if a file fails, open the created vault and upload the remaining files from the library.

### Configure private Cloudflare R2 storage

Development works without a Cloudflare account. With the R2 fields empty, the API stores bytes under `~/.vaultcms/media` on the API host. MongoDB holds file metadata and publication selections. Back up both locations. Production uploads require R2.

1. In Cloudflare R2, create a private bucket. Leave public access disabled. Create R2 S3 credentials with **Object Read & Write** permission scoped to this bucket.
2. In `apps/api/.env` (or the API host's environment), set `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Use the account ID and S3 access key pair, not the Cloudflare dashboard token. Restart the API. **Media library** should show **Cloudflare R2**.
3. Upload and download a test file. The server proxies reads, including byte ranges, and writes to `vaultcms/<vault-id>/<file-id>`. No browser R2 credentials, public bucket URL or bucket CORS rules are needed. Allow 25 MiB uploads through the reverse proxy.

Enabling R2 affects new uploads. Development can still read local files from the original API host. Before moving to production, export local vaults and import their ZIPs with media enabled on the R2-configured server, then review and republish as needed. Production does not read the development media directory.

## Navigate a vault

- Open notes in tabs from the explorer. Click a folder to collapse it. Drag a note onto a folder or onto **Explorer** for the root. **Rename or move** also works with the keyboard and creates folders from paths. Moving a note does not rewrite links in other notes.
- Use **Ctrl/Cmd + K** for commands, **Ctrl/Cmd + O** to switch notes, and **Ctrl/Cmd + S** to save immediately. Use **Focus mode** to hide the sidebars and **Esc** to bring them back. Drag the sidebar dividers or focus one and use the arrow keys.
- **Note details** shows YAML properties, tags, a clickable heading outline and links between saved notes. Click a tag or search for `#tag` to filter the explorer. **Graph view** maps the vault or just the current note's neighbors. Drag the background to pan and select a node to open it.
- Create a note in `Templates/` and choose it when creating another note. `{{title}}` expands to the filename without its extension and `{{date}}` to today's local date. **Daily note** opens or creates `Daily/YYYY-MM-DD.md`, using `Templates/Daily.md` when present.

## Recover changes

**Revision history** shows previous saves of a note. Restoring text saves a new version at the current path. History retains up to 20 versions per note, with a shared limit of 500 versions or 4 MiB per vault, newest first.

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

This build supports self-registration with email and password. The first version does not verify email addresses or handle password resets. The existing static site and both Obsidian ZIPs can be used without the dashboard or database.

## Verify

- `npm test` runs the existing reader and Studio checks from the repository root.
- `npm test --prefix apps` compiles the API and checks the manifest exporter, storage configuration and signed S3 requests against a local test server. Set `TEST_MONGODB_URI` to also test accounts, vaults, file access, recovery and publishing. The test creates and removes its own uniquely named database and temporary media directory.
