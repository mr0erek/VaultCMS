# VaultCMS — Independent publishing (unreleased)

Site Studio can now export a reviewed website as a static ZIP. Choose **Preview website → Static sites & exports → Review package**, inspect the public content and approve the download. The website runs independently of the editor.

- [Hosting options](HOSTING.md) include manual ZIP exports for Netlify, Vercel and Render Static Sites, plus experimental private editor templates for Render and Railway. The templates need a trusted HTTPS proxy, an enrolled owner and a reviewed image digest. Live provider verification is pending.

- Optional Cloudflare Pages and Workers Static Assets destinations support deployment history, status checks, reviewed rollback and withdrawal. Both integrations are experimental and tested with fixtures. No live provider deployment is included.
- The experimental [Worker + D1 reader](D1.md) serves one reviewed text snapshot with clean links, RSS and sitemap support. It requires a dedicated Worker and database, accepts up to 1 MiB of JSON and excludes attachments. Local workerd tests cover conditional updates and withdrawal. Live provider verification is pending.
- `INSTALL_PROFILE=cloud` selects managed Node hosting with MongoDB, private R2/S3 or disabled uploads. The existing self-hosted defaults and desktop workflows remain available.
- [Workspace and vault management, private edits, presets and release records](apps/README.md#private-draft-storage) now share storage interfaces. Markdown, Canvas and Base edits use one vault revision. Converting a Canvas card saves the note and its board link together. MongoDB remains authoritative.
- The offline [SQL compatibility check](BACKUPS.md#optional-sql-compatibility-check) verifies a trusted encrypted archive and reads back its content in temporary in-memory SQLite. It leaves the installation and published sites unchanged. Private SQL deployment and production migration remain unavailable.
- A [local Worker editor rehearsal](apps/README.md#private-worker-editor-rehearsal) enrolls a synthetic owner with MFA, replaces setup with the private editor, and checks editing, Studio previews, session revocation and offline recovery. It now exercises private R2 uploads and ranged downloads with a simulated clamd daemon. This development test uses disposable D1 and R2, provides no malware detection and serves no public site.
- Private vault loading, Explorer organization and [document imports](apps/README.md#update-an-existing-vault) now use shared storage interfaces. Replacing a selected live document immediately marks it as having unpublished changes. The published version stays available until you approve an update.
- [RSS inboxes, attachments and Studio publishing](apps/README.md#private-feeds-attachments-and-publishing) now use shared storage interfaces. Local compatibility tests cover concurrent feed refreshes, upload quotas, interrupted writes, attachment moves, reviewed updates, rollback and withdrawal. The editor continues to use MongoDB and existing object storage.
- If another tab changes **Searches & bookmarks**, choose **Refresh saved items** to review the latest list without reopening the vault. The dialog keeps the search expression and name you typed.
- [Named storage connections](STORAGE.md) add an upload destination picker, usage and quota checks, and a reviewed offline copy command. Existing storage settings work unchanged. Transfers retain source objects. Live bucket verification is pending.
- [Portable encrypted backups](BACKUPS.md) include active-owner content and attachments. An offline CLI verifies archives and restores to an empty installation with fresh MFA. Sites require a new publication review. Keep full installation backups for exact rollback.
- [Browser owner setup](SELF-HOSTING.md#browser-owner-setup) is an optional, short-lived service for a fresh installation. It requires an operator token, private HTTPS and MFA. The normal editor keeps registration closed.
- [Owner sign-in](apps/README.md#owner-access-and-sessions) now records the device and consumes its MFA code in one database write. The server rechecks device access before changing account settings and after scanning uploads. MongoDB remains the active session store. Private SQL tests use synthetic accounts only.
- [GitHub integration](GITHUB.md) adds opt-in private document exchange and a manual Actions template for text-only sites. Both are experimental. The template requires a publicly available revision with the builder; live GitHub verification is pending.
- [Installation choices](README.md#choose-an-installation) · [Security, limits and operator setup](SELF-HOSTING.md#independent-publishing)

The pinned revision, CI results and desktop ZIP instructions below cover earlier releases.

# VaultCMS — Single-Admin Self-Hosted Beta

**January 1, 2027** · [Source at `eab42ce`](https://github.com/mr0erek/VaultCMS/tree/eab42cef402a8e86d7507e18541c2040d37ba37e) · [Changes since `ed30a65`](https://github.com/mr0erek/VaultCMS/compare/ed30a65...eab42ce) · [Verification results](https://github.com/mr0erek/VaultCMS/actions/runs/53019521077)

VaultCMS now supports one owner per installation. Keep research in private Markdown vaults, organize notes and diagrams in Knowledge Explorer, and publish selected content to a separate reader website. You control the database, media storage and access to the editor.

| What would you like to do? | Start here |
| --- | --- |
| Try the browser app on a Windows laptop | [Local setup without Docker](#local-setup-without-docker) |
| Host a new installation on a server | [Docker Compose setup](#docker-compose-setup) |
| Upgrade an existing account database | [Migration and breaking changes](#migration-and-breaking-changes) |
| Publish a website from the browser | [Publish your first site](#publish-your-first-site) |
| Edit Canvas boards in Obsidian | [Obsidian Canvas companion](#obsidian-canvas-companion) |
| Use a desktop release ZIP or deploy a static site to Cloudflare | [Obsidian Vault Template v3 and Vault Site Studio 2.0](#obsidian-vault-template-v3-and-vault-site-studio-20) |

> **Upgrading?** Stop all writers and verify a backup before migration. You must explicitly select the owner. Other accounts retain their data, but their published sites go offline.

## What's changed

- **Owner access.** Create the sole administrator from a private terminal. A password and TOTP authenticator are required. Setup displays a random 256-bit login address once and issues eight single-use recovery codes. The database stores a digest of the address.
- **Private administration.** The login page loads independently of Studio. Anonymous requests to `/`, `/admin`, `/login` and private application assets return 404. A successful sign-in replaces the private address with `/`. HTTPS-only, HttpOnly, SameSite Strict cookies, server-side revocation, origin checks and rate limits protect sessions.
- **Reviewed publishing.** Studio autosaves drafts privately. Editing a draft invalidates its approval and leaves the published snapshot unchanged. The reader hostname serves published content and reader assets.
- **Private media.** Choose local storage, Cloudflare R2, Amazon S3 or MinIO. The server validates file types, generates storage keys, scans new uploads with ClamAV and supports byte-range downloads. An interrupted upload releases its slot after the renewable lease expires.
- **Existing workflows.** Keep multiple workspaces and vaults, Markdown editing, file history, Canvas, Bases, knowledge maps, RSS and the desktop publishing tools. The browser app can exchange a single board with the Obsidian companion.

Public registration, signup tickets, email verification, SMTP recovery and cross-account Canvas sharing have been removed. Use separate installations for independent owners.

## Get the self-hosted source

Use a fresh checkout for either setup below. The desktop ZIPs contain the static publishing tools. The browser server and its dependencies live in the source repository.

```sh
git clone --branch feature/single-admin-self-hosted --single-branch https://github.com/mr0erek/VaultCMS.git
cd VaultCMS
git checkout --detach eab42cef402a8e86d7507e18541c2040d37ba37e
```

The last command pins the revision covered by these notes. Run the remaining commands from this checkout unless a step specifies another directory.

## Local setup without Docker

Install [Node.js 24](https://nodejs.org/), [MongoDB Community Server 8](https://www.mongodb.com/try/download/community), [Git](https://git-scm.com/) and [mkcert](https://github.com/FiloSottile/mkcert). Have a TOTP authenticator ready. For media uploads, also install and configure [ClamAV](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md#uploads-and-scanning).

### 1. Start a dedicated development database

In a separate PowerShell window, use a fresh, private directory on a trusted single-user computer:

```powershell
$data = Join-Path $env:LOCALAPPDATA 'VaultCMS\dev-db'
New-Item -ItemType Directory -Force -Path $data | Out-Null
mongod --bind_ip 127.0.0.1 --port 27018 --dbpath "$data" --wiredTigerCacheSizeGB 0.25
```

Leave this window open. The 256 MiB setting limits the WiredTiger cache; MongoDB uses additional memory. This example has no database authentication. Use only development data, and configure database authentication on shared machines. The directory persists across restarts.

### 2. Build the app and prepare local HTTPS

In a second PowerShell window, from the checkout:

```powershell
npm ci --prefix apps --ignore-scripts
npm run build --prefix apps

$certs = Join-Path $env:LOCALAPPDATA 'VaultCMS\certs'
New-Item -ItemType Directory -Force -Path $certs | Out-Null
mkcert -install
mkcert -cert-file "$certs\dev.crt" -key-file "$certs\dev.key" admin.localhost read.localhost
Copy-Item apps/api/.env.example apps/api/.env
```

`mkcert -install` adds a development certificate authority to your local trust store. Protect its private key. Both hostnames must resolve to `127.0.0.1`. Keep certificates and keys outside Git.

### 3. Configure the development environment

Edit `apps/api/.env`. Keep the defaults below for the local database. Replace `YOUR_USERNAME` with your Windows profile name, or use the actual absolute paths from the previous step.

```dotenv
NODE_ENV=development
PORT=3001
INTERNAL_PORT=3002
APP_ORIGIN=https://admin.localhost:3001
PUBLIC_ORIGIN=https://read.localhost:3001
DEV_CERT=C:/Users/YOUR_USERNAME/AppData/Local/VaultCMS/certs/dev.crt
DEV_KEY=C:/Users/YOUR_USERNAME/AppData/Local/VaultCMS/certs/dev.key
MONGODB_URI=mongodb://127.0.0.1:27018
MONGODB_DATABASE=vaultcms_dev
SESSION_SECRET=
MFA_KEY=
STORAGE_DRIVER=local
CLAMAV_DISABLED=false
CLAMD_HOST=127.0.0.1
CLAMD_PORT=3310
```

Run this command **twice** in a private terminal. Assign one result to `SESSION_SECRET` and the other to `MFA_KEY`:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Save the two independent values securely. Never commit `.env`, database credentials, authenticator keys, recovery codes or private login URLs.

**Using MongoDB Atlas instead?** Skip the local `mongod` command. Create a dedicated database user with `readWrite` access to a fresh database. Allow only the required source IPs, keep TLS enabled and enter the private connection string in `MONGODB_URI`. Set `MONGODB_DATABASE` explicitly. The bundled Compose service uses its own MongoDB configuration.

### 4. Create the owner and start Studio

On an empty database, run once:

```powershell
cd apps/api
node --env-file=.env dist/admin.js create-admin
cd ../..
```

Enter an email, choose a unique password of 12–128 characters and confirm it. Add the displayed setup key to your authenticator and enter its six-digit code. **Save the private login URL and eight recovery codes before closing the terminal.** Use a fresh authenticator code for the first sign-in.

```powershell
npm run dev:serve --prefix apps
```

Open the saved login URL. Once authenticated, the dashboard is at `https://admin.localhost:3001/`. Published links use `https://read.localhost:3001` and work only on this computer. The development entry point requires loopback HTTPS.

For a low-resource machine, reuse the compiled app with `dev:serve`. After source changes, run `npm run dev --prefix apps` to rebuild and start. You can write and review notes with `clamd` stopped; uploads remain blocked until it is available. To shut down, press Ctrl+C in the app terminal, then in the MongoDB terminal.

## Docker Compose setup

For a fresh server, prepare Docker Engine with Compose v2, two DNS names, valid TLS certificates and a reverse proxy on the same host. Allow memory for MongoDB and ClamAV signatures. Synchronize the server clock for TOTP.

### 1. Configure the server

From the repository root, create a private configuration file:

```sh
umask 077
cp -n .env.example .env
```

Run `openssl rand -hex 32` **four times** in a private terminal. Assign a different result to each blank field below. Replace the example hostnames with your own distinct HTTPS origins, without paths or query strings.

```dotenv
APP_ORIGIN=https://admin.example.com
PUBLIC_ORIGIN=https://docs.example.com
SESSION_SECRET=
MFA_KEY=
MONGO_ROOT_PASSWORD=
MONGO_APP_PASSWORD=
APP_PORT=3001
COMPOSE_PROFILES=scan
CLAMAV_DISABLED=false
STORAGE_DRIVER=local
```

### 2. Build and initialize

```sh
docker compose config --quiet
docker compose build app
docker compose up -d --wait mongo clamav
docker compose run --rm --no-deps app node api/dist/admin.js create-admin
```

The first signature download may take several minutes. Follow the owner enrollment prompts and securely save the login URL and recovery codes. The application requires an enrolled owner before it will start.

### 3. Configure HTTPS and start the app

Follow the [reverse proxy example](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md#https-and-login-privacy). Forward both HTTPS hosts to `http://127.0.0.1:3001`, preserving their exact hostnames. Reject unknown hosts. Disable logging of private paths, request bodies, cookies and authorization headers throughout the proxy chain. Block plaintext admin HTTP requests without redirecting their paths.

```sh
docker compose up -d --wait app
docker compose ps
```

Only the web port binds to host loopback. MongoDB, ClamAV, optional MinIO and internal probes have no published ports. The app runs as a non-root user with a read-only root filesystem.

Open the saved login URL with a fresh MFA code. In a separate signed-out browser, confirm `/`, `/login` and `/admin` return 404 on the admin host. Confirm the reader host cannot access your private drafts.

For native production hosting, see [Without Docker](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md#without-docker). Production uses `apps/api/dist/server.js` behind HTTPS. Keep `/health` and `/ready` on the internal loopback listener at port `3002`. Readiness checks the database and active owner; monitor storage and scanning separately.

## Publish your first site

1. Open a workspace. Choose **Create vault** or **Import vault**.
2. Add a Markdown note and link to another note with `[[Note name]]`.
3. Open **Site Studio → Content**. Select the notes, boards and attachments you intend to publish. Inspect filenames, link labels and any authored lesson answers.
4. Choose a design and a public path under **Address**. Optionally enable RSS or a sitemap.
5. Choose **Preview website**. Check navigation, links, media and omitted paths. Then choose **Publish website → View site**.
6. Test the public link, such as `https://docs.example.com/s/my-knowledge-base`, in a signed-out browser. Confirm a private draft remains inaccessible.

Use **Preview website → Publish update** to replace a live snapshot or **Unpublish site** to withdraw it. Private edits and deletions alone leave the live version intact.

> **Unlisted content is public to anyone with its address.** Leave sensitive notes and attachments out of the publication selection. Search engine preferences cannot enforce privacy.

See the [Knowledge Explorer guide](https://github.com/mr0erek/VaultCMS/blob/eab42ce/apps/README.md#knowledge-explorer) for navigation, maps, presets, RSS and publishing controls.

## Storage and upload limits

| `STORAGE_DRIVER` | Configuration |
| --- | --- |
| `local` | Default. Compose persists the `media` volume. Native production requires a private, writable, absolute `LOCAL_STORAGE_PATH` outside web roots. |
| `r2` | Set `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. |
| `s3` | Set `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Compatible services can also use `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE`. |

Keep buckets private and use scoped credentials. For [MinIO](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md#optional-minio), enable the `scan` and `minio` profiles, provision a private bucket and give the app a dedicated S3 service credential. Reserve root credentials for administration.

Changing drivers affects **new uploads**. Reads and deletions use the backend recorded for each object. Keep previous credentials, mounts and buckets available until you complete and verify an offline migration.

| Environment variable | Default | Maximum |
| --- | ---: | ---: |
| `MEDIA_FILE_MIB` | 25 MiB | 256 MiB |
| `VAULT_MEDIA_MIB` | 250 MiB | 10 GiB |
| `VAULT_MEDIA_FILES` | 200 files | 1,000 files |
| `ACCOUNT_MEDIA_MIB` | 1 GiB | 1 TiB |

Enter positive integers in MiB for byte limits. Keep the individual file limit within the vault limit and the vault limit within the total. Match the proxy and scanner limits. ZIP imports and MongoDB document sizes have separate limits.

ClamAV scans new uploads over private TCP using `INSTREAM`. A failed scan, unavailable scanner or non-clean result blocks the upload. `CLAMAV_DISABLED=true` explicitly disables scanning and produces a startup warning. Existing media are not scanned retroactively. See [scanner settings](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md#uploads-and-scanning) before changing limits.

## Obsidian Canvas companion

With app dependencies installed, build the optional desktop companion:

```sh
npm run build:obsidian --prefix apps
```

Extract `apps/obsidian/dist/vaultcms-canvas.zip` under a test vault's `.obsidian/plugins/` directory. Review the plugin, restart Obsidian and enable **VaultCMS Canvas** under **Settings → Community plugins**. Local editing works offline.

For manual exchange, open a board in the browser and choose **Obsidian → Generate Obsidian code**. In the companion, choose **Cloud exchange** and enter the admin HTTPS **origin only**, without the private login path. Enter the temporary code and compare revisions before pushing or pulling.

The grant covers one board for up to one hour. It provides no publication permission or access to linked notes and attachments. Disconnect or sign out the issuing device to revoke access.

If you restrict admin access, prefer a VPN route for the plugin. It cannot complete an interactive Cloudflare Access challenge. See [gateway routing](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md#obsidian-and-optional-access-controls) and the [companion guide](https://github.com/mr0erek/VaultCMS/blob/eab42ce/apps/obsidian/README.md).

## Administrator recovery

Use a private terminal with the installation's normal configuration. Run **only the command you need**:

```sh
docker compose run --rm --no-deps app node api/dist/admin.js reset-password
docker compose run --rm --no-deps app node api/dist/admin.js reset-mfa
docker compose run --rm --no-deps app node api/dist/admin.js rotate-login-slug
```

For native development, run `node --env-file=.env dist/admin.js reset-password` from `apps/api`, substituting the required operation. Each operation revokes existing sessions and linked devices. Login rotation invalidates the previous URL and displays its replacement once. Resetting MFA requires a new authenticator challenge and issues fresh recovery codes.

If `MFA_KEY` is lost, follow the [key recovery procedure](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md#recovery). Replacing the key alone leaves the existing enrollment unreadable.

## Migration and breaking changes

**Existing databases require offline migration, even with one legacy account.** Rehearse on an isolated restore first. Do not run `create-admin` against an existing user database.

1. Close traffic and stop all legacy application writers, scheduled jobs and cleanup processes. Verify a complete backup. Remove obsolete `REGISTRATION` and `CLAMSCAN_PATH` settings.
2. Identify the intended owner locally in the `users` collection. Set `OWNER_ID` to that account's 24-character ID. Confirm that the CLI points to the correct database and storage.
3. Generate the read-only report:

   ```sh
   docker compose run --rm --no-deps app node api/dist/admin.js migrate-admin "$OWNER_ID"
   ```

4. Review the account, workspaces, published addresses, vault IDs, storage backends and grants. **Every other owner's site goes offline.** Their vaults, drafts, attachments and snapshots remain under their original ownership. Existing public slugs remain reserved.
5. Only after review, set `REPORT_HASH` to the report's `confirmation` value. Run:

   ```sh
   docker compose run --rm --no-deps app node api/dist/admin.js migrate-admin "$OWNER_ID" --confirm "$REPORT_HASH"
   ```

6. Type `MIGRATE` only after verifying the backup and stopped writers. Set a new password, enroll MFA and save the login URL and recovery codes. A changed report requires a fresh review.
7. Start only the new version. Verify the selected owner's workspaces, draft privacy, media and published sites before reopening traffic.

Migration invalidates sessions, account tickets, editor grants, Obsidian devices and outstanding publication approvals. Follow the [migration guide](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md#existing-installations) if interrupted.

## Backup, restore and upgrades

Pause writes and drain uploads. Back up the full database and every media store from the same interval, including retained backends. Record the application revision, storage mappings and configuration. Encrypt backups and keep `MFA_KEY`, database credentials, storage keys and the session secret in separate protected storage. A vault export alone cannot restore the installation.

For a standalone MongoDB server, these Database Tools examples process one collection at a time. Use protected configuration files outside Git, the actual database name and a fresh archive path on encrypted storage:

```sh
mongodump --config=source.yml --db=vaultcms --archive=vaultcms.gz --gzip --numParallelCollections=1
```

Point `restore.yml` at an **empty, isolated server**. Restore matching media copies with no route to live storage:

```sh
mongorestore --config=restore.yml --archive=vaultcms.gz --gzip --numParallelCollections=1 --stopOnError
```

Restore the original MFA key. Change the session secret and rotate the login URL before reopening access. Verify MFA, file counts, range downloads, scanner health, published snapshots and denial of private drafts. For rollback, restore the previous code, database, secrets and media together. `docker compose down -v` removes persistent volumes.

[Full backup, restoration and upgrade procedure](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md#backup-restore-and-upgrades)

## Verification and limitations

| Check at `eab42ce` or during development of this beta | Result |
| --- | --- |
| API tests with real ClamAV and an isolated EICAR test signature | 39 passed |
| Serial, low-cache API run without a scanner | 38 passed; 1 scanner test skipped |
| Chromium browser workflows | 25 passed |
| Desktop Studio tests | 10 passed |
| Native security smoke tests | 3 passed |
| Packaged Obsidian companion in a simulated desktop host | Passed |
| Native MinIO, mixed storage and MongoDB dump/restore | Passed |
| 256 MiB upload scan and interrupted upload recovery | Passed |
| TypeScript, production build and dependency audit | Passed at verification time |
| Gitleaks history scan | Passed with one reviewed documentation-only exception |
| Hosted Docker image build and Compose integration | Passed |

See [GitHub Actions](https://github.com/mr0erek/VaultCMS/actions/runs/53019521077) for the complete hosted run and the current status of its cloud regression job.

To run local checks, build the app first and put `mongod` on `PATH` or set `MONGOD_PATH` to its absolute executable path. Run one suite at a time:

```sh
npm run typecheck --prefix apps
npm run build --prefix apps
npm run test:native --prefix apps
npm run test:native --prefix apps -- api
npm run test:native --prefix apps -- browser
```

The default smoke suite starts a temporary loopback database and needs neither a browser nor antivirus software. The browser suite needs Playwright Chromium. The real scanner test requires a dedicated `TEST_CLAMD_PORT`. See the [test guide](https://github.com/mr0erek/VaultCMS/blob/eab42ce/apps/README.md#verify).

Live R2 and external S3 deployments, physical devices and third-party Obsidian extensions need further testing. Samsung Notes handwriting rendering is experimental. Verify DNS, reverse proxy rules and any access gateway in your own environment. The server can read vault content. This beta has not undergone an independent security audit.

[Self-hosting guide](https://github.com/mr0erek/VaultCMS/blob/eab42ce/SELF-HOSTING.md) · [Browser guide](https://github.com/mr0erek/VaultCMS/blob/eab42ce/apps/README.md) · [License](https://github.com/mr0erek/VaultCMS/blob/eab42ce/LICENSE) · [Notices](https://github.com/mr0erek/VaultCMS/blob/eab42ce/NOTICE.md) · [Report an issue](https://github.com/mr0erek/VaultCMS/issues)

---

## Obsidian Vault Template v3 and Vault Site Studio 2.0

The following instructions cover the standalone desktop ZIPs and static website deployment. They work independently of the self-hosted server.

Publish selected Obsidian notes, attachments, and Canvas boards as a static website on Cloudflare Workers. Choose one ZIP from the release assets:

| ZIP | Use it if you want to |
| --- | --- |
| `Vault-Site-Studio.zip` | Install the Studio plugin in your existing Obsidian vault and publish a reviewed export. |
| `Obsidian-Vault-Template.zip` | Try the demo vault or give Cloudflare Workers Builds the source files to rebuild the site on each push. |

## Vault Site Studio: install in an existing vault

1. Extract `Vault-Site-Studio.zip`. In Obsidian desktop 1.11 or newer, install it by copying the entire `vault-site-settings/` folder, including `engine/`, into your vault's `.obsidian/plugins/` directory. If upgrading an earlier version, disable it and back up its folder and `_Site.md` first. See the included `START-HERE.md` for details.
2. Restart Obsidian, enable **Vault Site Studio** in **Settings → Community plugins**, and run **Open Vault Site Studio** from the command palette (`Ctrl/Cmd + P`).
3. In **Content**, choose what to publish and save your settings. Open **Preview & publish → Build preview** and review the included files. **Unlisted** items are still public to anyone with the link.
4. Choose **Export to Downloads**. The export contains the prebuilt `dist/` and its `wrangler.toml`. Deploy from that export folder, or use the prebuilt option under **Automatic deployment on push** below.

## Full template: open the demo or build from source

1. Extract `Obsidian-Vault-Template.zip`. Open `obsidian-vault-template/vault/` as a vault in Obsidian. Enable **Vault Site Studio** under **Community plugins** and run **Open Vault Site Studio**. The demo already includes the plugin and its engine.
2. You can deploy the packaged `dist/` from `obsidian-vault-template/` to try the demo. After editing the vault or saving new publishing settings, run `npm run build` from `obsidian-vault-template/` to regenerate `dist/`. The source build requires Node.js 22 or newer.
3. For automatic rebuilds, push the contents of `obsidian-vault-template/` to your Git repository, including `dist/`, which contains the reader files the build uses. Use a private repo if the vault contains drafts or private notes.

## Deploy directly to Cloudflare Workers

1. Open the Studio export folder or the extracted template root. Both contain `wrangler.toml` alongside `dist/`.
2. In `wrangler.toml`, set `name` to your Cloudflare Worker name. The supplied config disables `workers.dev` and preview URLs. To use a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), uncomment the sample `[[routes]]` entry and replace `vault.example.com` with a hostname in your Cloudflare zone. Configure [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) before exposing a site that requires sign-in. For an intentionally public `workers.dev` site, set `workers_dev = true` instead.
3. With Node.js 22 or newer, sign in to Cloudflare if needed and deploy:

   ```sh
   npx wrangler login
   npx wrangler deploy
   ```

Wrangler uses the supplied `[assets]` configuration to upload `./dist`. Open the configured URL after deployment and check the homepage, a note, and an attachment.

## Automatic deployment on push

Connect the repository and production branch to your Worker in [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/). Set the **Root directory** to the folder containing `wrangler.toml`, and match its `name` to the Worker you connected.

| Repository contents | Build command | Deploy command |
| --- | --- | --- |
| Full template source (`vault/`, `scripts/`, `dist/`, and `wrangler.toml`) | `npm run build` | `npx wrangler deploy` |
| Prebuilt Studio export (`dist/` and `wrangler.toml` only) | Leave blank | `npx wrangler deploy` |

Use Node.js 22 or newer for the build environment. With the full template, a push rebuilds the site from the vault and deploys the result. With the Studio export, keep your configured `wrangler.toml` in the repository and replace `dist/` with each newly reviewed export before pushing.
