# Self-hosting VaultCMS

One installation has one owner. Workspaces and vaults are private until you explicitly publish a reviewed snapshot. Anyone can read published data, including unlisted items. Use separate infrastructure for separate owners. The server can read the content; protect the database, object stores, backups and host administrator account accordingly.

## Fresh installation

Use a clean checkout, Docker with Compose v2, a TLS reverse proxy on the same host and two DNS names you control. Reserve memory for MongoDB, ClamAV signatures and the app, and space for backups. Keep clocks synchronized for TOTP. Only the HTTPS proxy needs inbound access. **Existing database?** Follow [the migration procedure](#existing-installations) instead.

1. In a private terminal, run `umask 077` then `cp -n .env.example .env`. Restrict `.env` to the operator. Generate **four independent** values using `openssl rand -hex 32` four times. Set `MFA_KEY`, `SESSION_SECRET`, `MONGO_ROOT_PASSWORD` and `MONGO_APP_PASSWORD`. Keep the database passwords hex for URI safety. Use a secret manager for long-term storage. Do not print resolved Compose configuration or container environments in tickets or logs.
2. Set `APP_ORIGIN` and `PUBLIC_ORIGIN` to distinct HTTPS origins, including any nonstandard port, with no paths, credentials or query strings. Keep `COMPOSE_PROFILES=scan` and the private local media volume for the default installation. Configure the [proxy](#https-and-login-privacy) before opening the login URL.
3. From the repository root (for [browser owner setup](#browser-owner-setup), omit the last command and follow that section in place of step 4):

   ```sh
   docker compose config --quiet
   docker compose build app
   docker compose up -d --wait mongo clamav
   docker compose run --rm --no-deps app node api/dist/admin.js create-admin
   ```

   MongoDB initializes a database-scoped `readWrite` principal only on an empty volume. MongoDB, clamd, MinIO and probes have no published ports. Initial signature downloads may take several minutes. The app runs as an unprivileged user with a read-only root filesystem. Only the web port is published, on host loopback. The app requires the owner before it can start.
4. Enter an email as the login identifier and a unique password of 12–128 characters. Add the displayed setup key to a TOTP authenticator and confirm a six-digit code. Save the eight one-use codes and the random private login URL in protected storage. Avoid terminal recording and scrollback backups. The server retains a digest of the address; it cannot show it again. No shared defaults, signup or email recovery exist. SMTP is unnecessary.
5. Run `docker compose up -d --wait app`. Open the private address over HTTPS. Use a **new** code after enrollment. Confirm that an anonymous browser gets 404 at `/`, `/login` and `/admin` and that the public hostname has no private routes. Create a test draft, upload a small PNG, preview and verify the public site is absent before you approve publication. Check the published link from an independent browser.

### Without Docker

Use Node 24 and MongoDB 8. Run `npm ci --prefix apps --ignore-scripts` and `npm run build --prefix apps`. Supply the same origins, secrets and limits via service environment, plus `NODE_ENV=production`, `MONGODB_URI`, `MONGODB_DATABASE`, `HOST=127.0.0.1`, `PORT=3001`, `INTERNAL_PORT=3002` and `TRUST_PROXY_HOPS=1` for a single local proxy. For local storage, create an absolute, private `LOCAL_STORAGE_PATH` writable only by the service user, outside the repository and all web roots. Configure clamd below. Run `node apps/api/dist/admin.js create-admin`, then supervise `node apps/api/dist/server.js` as this user. The loopback-only probe listener serves `GET /health` and `GET /ready`; readiness checks MongoDB and the active owner. Monitor scanner and object-store availability separately. Development uses [a separate entry point](apps/README.md#run-locally).

## Browser owner setup

Use this optional, temporary service for a **new, empty database**. It creates the same single owner as `create-admin`. You can manage the process through a hosting dashboard that supports private services, secret variables and temporary start commands. The normal editor never starts enrollment. Existing databases require [offline migration](#existing-installations) or [owner recovery](#recovery).

### Prepare a private route

1. Configure the production database, secrets, two hostnames and storage as above. Use `NODE_ENV=production` and `TRUST_PROXY_HOPS=1`. Keep all other writers and the normal editor stopped. Use one setup instance. Restrict access to the intended operator through a private network or VPN.
2. Use the [HTTPS proxy rules](#https-and-login-privacy), including a fixed admin host, one client IP in `X-Forwarded-For`, `X-Forwarded-Proto: https` and no `Forwarded` or `X-Forwarded-Host`. Block direct access to the backend. Disable request, response and error capture throughout the route. Managed installations still require [private ingress](HOSTING.md#run-a-private-editor).
3. Set these **temporary** runtime variables through the private service secret store. Never include them in templates, image layers, URLs, command arguments or source control.

   | Variable | Value |
   | --- | --- |
   | `OWNER_SETUP_TOKEN` | Generate 32 random bytes (64 lowercase hexadecimal characters) in a trusted password manager. Use an independent value once. |
   | `OWNER_SETUP_EXPIRES` | A UTC timestamp in `YYYY-MM-DDTHH:mm:ssZ` format, 15–25 minutes ahead. Startup rejects expired values and deadlines over 30 minutes away. |

4. Temporarily set the start command to `node api/dist/setup.js` in the image (`node apps/api/dist/setup.js` from a built checkout). The service listens on `PORT` until the deadline or operator shutdown. It has no editor routes, reader assets or normal health probes. Run it as a one-off service, with automatic restarts disabled.

   With Compose, supply both temporary variables through the operator shell's protected environment. This invocation publishes the service's configured loopback port and passes variables by name:

   ```sh
   docker compose run --rm --no-deps --service-ports \
     -e OWNER_SETUP_TOKEN -e OWNER_SETUP_EXPIRES app node api/dist/setup.js
   ```

   Use the same storage overlays as the app. Keep MongoDB running. Do not add the temporary variables to the normal service.

### Enroll and start the editor

1. On a trusted browser, open `/setup` on **`APP_ORIGIN`**. Paste the token into **Setup token**. Verify the displayed installation profile, upload status and deadline. Do not refresh or change tabs after verification. A claim consumes the token immediately and binds the next step to a secure browser cookie and a CSRF token.
2. Enter the owner's email identifier and a unique password. Add the displayed time-based key to your authenticator and enter a six-digit code. Complete this step within ten minutes and before the original deadline.
3. Save the private login address and all eight one-use recovery codes offline. The page clears them after five minutes or when you clear the screen. No browser login session is created during setup.
4. Stop the temporary process, **remove both setup variables** and restore the normal start command (`node api/dist/server.js` in the image). The editor refuses startup with leftover setup values. If [restoring a portable backup](BACKUPS.md#4-rehearse-on-an-isolated-target), complete the restore before starting the editor or logging in.
5. Start the editor, check private readiness and confirm `/setup` returns 404. Visit the saved address with a **fresh** MFA code. Check draft isolation and publication as in step 5 of [Fresh installation](#fresh-installation).

**Interrupted setup:** The database remembers the token digest, deadline and claim budget across restarts. It allows 20 claim attempts per token and five failed authenticator codes per claimed session. After expiry, exhaustion, refresh or process loss, stop setup. Check whether an owner already exists. For an empty installation use a new token and deadline. If the owner was created, follow [recovery](#recovery). Never delete users, vault data or claim records to retry. Keep private operator access available for recovery, migration and backups.

## Cloud profile

Set `INSTALL_PROFILE=cloud` for a managed Node 24 installation. The default is `self-hosted`. Both profiles use the same browser workspace, single-owner setup and MongoDB collections. Desktop users can [work directly in Obsidian](STUDIO.md).

For Render or Railway, follow [Run a private editor](HOSTING.md#run-a-private-editor). VaultCMS detects their service environment and requires the matching `MANAGED_HOST`, two independent proxy keys and verified MongoDB TLS. An ordinary public web service will fail startup.

1. Choose a service that runs the Node server or the repository's container, allows private operator commands, supports a private readiness probe, and meets the [HTTPS and login privacy requirements](#https-and-login-privacy). Verify path redaction at every proxy **before** using the owner URL. Two distinct provider-generated HTTPS hostnames can serve `APP_ORIGIN` and `PUBLIC_ORIGIN`. Forward the original host and set `TRUST_PROXY_HOPS` to match the controlled proxy chain. Keep `INTERNAL_PORT` private. A static host alone cannot run this server.
2. Supply a dedicated MongoDB database, restricted credentials, TLS for remote connections, independent keys and the normal production variables from [Without Docker](#without-docker). Use a private secret store. Keep a private, writable temporary directory for uploads and website packages. Cloud mode excludes local media storage, even when a local path is present. Do not switch a database with local media references until those references have been migrated and verified.
3. Choose `STORAGE_DRIVER=disabled` to write Markdown, Canvas and Bases without binary uploads. This is the Cloud default when the variable is absent. **Compose and the example files explicitly default to `local`**, so replace that value. No scanner service is needed for disabled uploads. Existing objects and pending removals still require their recorded storage backends. To enable uploads, use `r2` or `s3` and a private, reachable clamd. Cloud mode rejects a scanner bypass with uploads enabled.
4. Before starting the service, use [browser owner setup](#browser-owner-setup) or run the owner command in a private interactive terminal. Follow the same MFA, backup, recovery and verification steps as for self-hosting. Avoid hosts that retain private console output or request paths. The Cloud profile does not create a provider account, provision resources or run the editor on Workers.

## Independent publishing

For optional [private GitHub document exchange](GITHUB.md#private-document-exchange), connect a dedicated GitHub App to one vault. [Browser-only publishing with Actions](GITHUB.md#browser-only-publishing) has separate setup and approval.

In **Site Studio**, select content and choose **Preview website**. Inspect the private preview. **Publish website** continues to publish on the VaultCMS server. **Static sites & exports** opens the independent destinations. The [Netlify, Vercel and Render packages](HOSTING.md#publish-a-static-site) include hosting configuration in the review. All ZIP downloads work without provider credentials.

1. Choose the destination and **Review package**. Check the hostname, exact public content, paths, attachment list, file sizes and checksums. Review selected notes for confidential text, links and embedded credentials. Everyone can retrieve unlisted files, answer keys and `site.json`.
2. Approve the ZIP download or the external publication. A single-use review lasts 15 minutes and is tied to your session, vault revision, destination, current remote deployment and SHA-256 file fingerprint. Another package review replaces it. A changed attachment, reader build or draft requires a fresh review. The fingerprint covers the file paths and contents, independent of ZIP compression and timestamps.
3. Verify the result with a separate browser. Your server site, the external sites and downloaded copies are independent. Dashboard publication counts and the Address panel refer to the server. Editing, deleting a private attachment, stopping the app or choosing **Unpublish site** on the server leaves external copies available.

### Static ZIP

Extract into a **clean** directory and serve its contents over HTTPS. Keep the directory structure and correct MIME types for JavaScript modules and fonts. A subdirectory works with a trailing slash. Opening `index.html` with `file://` may block modules and JSON requests. Use an atomic replacement or a fresh deployment when updating so old attachments disappear. Set `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `Cache-Control: no-store` on the host. Keep private infrastructure and administrator assets off this origin.

The package contains the shared reader, notices, the selected snapshot and its media. Notes use fragment links. The portable ZIP omits the origin-specific RSS feed and sitemap. Connected Cloudflare sites include `rss.xml` for listed notes when RSS is enabled. Clean paths and per-note sitemaps are available on the server and the [D1 reader](D1.md). A static site is a public copy; use the vault export for editable content and a [full backup](#backup-restore-and-upgrades) for recovery.

To verify a ZIP independently, save the full review fingerprint before approval. From the repository root, point the desktop verification function at the clean extracted folder:

```sh
node --input-type=module -e "import {fingerprint} from './scripts/review-candidate.mjs'; console.log(await fingerprint(process.argv[1]))" "/path/to/extracted-site"
```

Compare all 64 characters before uploading the folder. Extra files, modified bytes and renamed paths will change the result.

VaultCMS allows 256 MiB of uncompressed site files including reader assets. The API stages selected attachments in a private temporary directory, once for review and again for approval. Allow that much free space plus normal upload headroom. One package build runs per API process at a time. The browser receives the ZIP as a Blob. Use smaller selections on low-memory devices.

### Optional Cloudflare destinations

These integrations are experimental. Local tests use simulated provider responses. Start with a disposable account or project and public sample material. Use a **dedicated** destination with no other writers, custom admin domains, deployments from Git or unrelated routes. An external publisher can still race the last provider check. Use separate scoped API tokens for each service and limit them to the intended Cloudflare account. Keep tokens out of browser settings, URLs, Git, build arguments, logs and screenshots.

Obtain the vault ID privately from the editor URL: in `#/vault/<workspace>/<vault>` it is the second 24-character value. Set each group in full in the server environment, or leave the entire group empty. Restart the API. The examples and Compose service support one vault per destination.

| Destination | Prepare in Cloudflare | Server variables |
| --- | --- | --- |
| [Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) | Create an empty project with a production branch and no Git connection. Use an account-scoped Pages Edit token. VaultCMS reads the assigned `pages.dev` address. | `CF_PAGES_ACCOUNT_ID`, `CF_PAGES_PROJECT` (name), `CF_PAGES_API_TOKEN`, `CF_PAGES_VAULT_ID` |
| [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/direct-upload/) | Create a dedicated static-only Worker with a harmless placeholder. Enable `workers.dev`, disable preview URLs and record the current **deployment ID** (not the version ID). Use Workers Scripts Edit access and read access to the account subdomain. | `CF_WORKERS_ACCOUNT_ID`, `CF_WORKERS_SCRIPT` (name), `CF_WORKERS_API_TOKEN`, `CF_WORKERS_VAULT_ID`, `CF_WORKERS_INITIAL_DEPLOYMENT` |

The initial Worker deployment ID authorizes replacing that placeholder only. Later deployments must match VaultCMS history. A Worker update replaces the full asset set; never point this at application code or a Worker with bindings. Both adapters enforce 25 MiB per attachment. Confirm [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) including quotas and billing before publishing. A provider-generated address needs no purchased domain.

For a text-only site with clean URLs, see [Cloudflare Worker + D1](D1.md). This separate destination needs its own Worker, database and six `CF_D1_` settings. The 1 MiB package contains only the selected public JSON. The operator installs the reader code separately. Approval and rollback cover the JSON; withdrawal clears the snapshot and returns HTTP 404 for content routes. The editor continues to use MongoDB.

### Check status, recover or withdraw

Open **Site Studio → History → Manage external sites** and select the destination. Use **Refresh status** after a slow request, timeout or restart. Refresh checks the recorded operation without uploading again. Check the provider dashboard if the result stays uncertain. A staging failure leaves the previous site in place. If submission may have succeeded, check the public address before assuming the old site is live. A stale staging attempt or a submission with no matching operation and an unchanged destination can be marked failed on refresh after 15 minutes.

- **Review rollback** rebuilds a previous public snapshot. Up to five successful content snapshots per destination are retained. Static packages require matching reader files and original media bytes; a missing attachment or changed package prevents exact restoration. Inspect and approve again. The private draft remains unchanged.
- **Review withdrawal** replaces a live static deployment with an offline page after confirmation. Pages additionally removes the previous deployment URL after a successful replacement. During `cleanup`, the new production version is live but a previous URL may still work. Refresh to retry cleanup. Workers may retain earlier versions in your account; keep preview URLs disabled.
- Verify withdrawn paths, earlier URLs and caches independently. Purge caches or remove residual copies in the provider dashboard when necessary. Third-party downloads cannot be revoked. Withdrawing or updating each site is essential before retiring server credentials.
- Back up `staticPublications` with the rest of the database. Keep external publishing credentials out of restore rehearsals. A restored database may disagree with the current remote deployment. Investigate the difference before publishing; VaultCMS refuses to overwrite an unexpected deployment.

## HTTPS and login privacy

The private address is an extra obstacle to discovery. Password, MFA and server-side authorization protect the data. The address reaches the browser and TLS terminator. Use a trusted device and avoid URL sync, telemetry, analytics, request recording and browser extensions with history access. Disable admin access logging and redact paths, bodies, cookies, authorization, referrers and error context throughout the proxy/CDN chain. A TLS provider that cannot suppress these logs should not terminate admin traffic. Never put the address in redirects, robots rules, discovery documents, links or public configuration. Block plaintext admin HTTP at the edge. Do not redirect an admin request to HTTPS with its path intact.

Example Nginx configuration for a host proxy: replace angle-bracket placeholders. Use two explicit TLS virtual hosts, valid certificates and a default server rejecting unknown SNI/Host. Do not use a wildcard proxy. Duplicate the common location in each host, changing only the hostname. A public host must never proxy as the admin host.

```nginx
server {
    listen 443 ssl;
    server_name <exact-hostname>;
    ssl_certificate <certificate-chain-path>;
    ssl_certificate_key <key-path>;
    access_log off;
    error_log /dev/null;
    if ($host != $ssl_server_name) { return 421; }
    client_max_body_size 25m;
    client_body_timeout 900s;
    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Host "";
        proxy_set_header Forwarded "";
        proxy_request_buffering off;
        proxy_send_timeout 900s;
        proxy_read_timeout 1100s;
        proxy_cache off;
    }
}
```

Inspect global/default-server logging too. Use sanitized service metrics in place of raw admin error logs. Trust only the actual number of controlled proxy hops; block bypasses to the backend. Use a fixed-length upload body. Match `client_max_body_size` to `MEDIA_FILE_MIB` (allow at least 3 MiB for JSON imports if your media limit is smaller). Application budgets: 15 minutes to receive, 5 to scan, 10 for a bucket write and 30 seconds for the final database update. Check any CDN body limits and upstream timeouts independently.

The standalone sign-in document has no admin imports and uses `no-referrer` and `no-store`. After successful MFA it replaces the current URL with `/`. The host-only `__Host-` cookie requires HTTPS, HttpOnly and SameSite Strict. A cross-site link may need a same-site reload. Sessions expire after 24 hours idle or seven days total. Account security shows signed-in devices and recent events; up to 25 devices are retained. Session expiry and sign-out never redirect to the private address.

## Recovery

Use a private operator terminal with the normal configuration and database. Run one command at a time:

```sh
docker compose run --rm --no-deps app node api/dist/admin.js reset-password
docker compose run --rm --no-deps app node api/dist/admin.js reset-mfa
docker compose run --rm --no-deps app node api/dist/admin.js rotate-login-slug
```

Each operation revokes all sessions and linked devices. Resetting MFA requires verifying a replacement authenticator before activation; store its new recovery codes. Rotation prints a new URL once and invalidates the old one. If `MFA_KEY` is lost, recover the escrowed key or stop the app, provision a fresh key, run `reset-mfa`, back up again and restart. Changing a key alone makes existing enrollment unreadable.

## Existing installations

1. Stop incoming traffic, **all** legacy writers, schedulers and cleanup jobs. Take and verify a consistent backup as described below. Rehearse on an isolated restore. Ensure new configuration points to the correct database, mounts and buckets. Remove `REGISTRATION` and `CLAMSCAN_PATH`. Keep the previous images and configuration offline. Never run old and new writers together.
2. Identify the intended owner by reviewing `_id` and email locally in `users`. For the bundled MongoDB, open `docker compose exec mongo mongosh -u operator --authenticationDatabase admin -p` and use `db.getSiblingDB("vaultcms").users.find({}, {_id:1,email:1})`. No account is auto-selected, including on a one-user legacy server. For the commands below, set `OWNER_ID` to the chosen 24-character ID.
3. Inspect without writing:

   ```sh
   docker compose run --rm --no-deps app node api/dist/admin.js migrate-admin "$OWNER_ID"
   ```

   Check the database name, selected account, workspaces, each published address and vault ID, backend names and grant counts. **Every other owner's site goes offline.** Their workspaces, drafts, media, IDs and live snapshots stay under their original ownership. Existing public slugs remain reserved. There is no reassignment, merge or bulk deletion. Normal retention policies for activity and historical deployments still apply. Keep the offline backup for archival retention.
4. Only after review, set `REPORT_HASH` to this report's `confirmation` and run:

   ```sh
   docker compose run --rm --no-deps app node api/dist/admin.js migrate-admin "$OWNER_ID" --confirm "$REPORT_HASH"
   ```

   Confirm the backup and stopped writers by typing `MIGRATE`. Choose a fresh owner password, confirm MFA, and save the new login address and codes. A changed report requires review again. Migration invalidates browser sessions, account tickets, recipient codes, editor grants, Obsidian devices and outstanding publication approvals. If interrupted before activation, keep traffic closed, repeat inspection for the same ID and confirm the new report. If activation succeeded but the CLI output was lost, use recovery commands.
5. Start only the new version, verify the selected owner's workspace IDs, media, draft privacy, active publications and offlined addresses before reopening the proxy. Use the backup to recover any other installation separately.

## Private storage

For multiple private S3 or R2 connections, individual quotas, a browser destination picker and reviewed offline transfers, see [Multiple private storage connections](STORAGE.md). The settings below describe the original drivers.

`STORAGE_DRIVER` selects **new writes**. Reads, Range requests, deletes and queued cleanup use each object's recorded backend. An unconfigured referenced driver blocks startup, including references from retained accounts and pending cleanup. This configuration check does not prove credentials, bucket identity, mount identity or object availability. Keep old credentials, bucket names, region and local mounts configured when switching. Changing the target behind the same driver requires a verified offline copy of the entire keyspace first. Keys are generated as `vaultcms/<vault-id>/<media-id>`; filenames never select storage keys.

- `local`: Compose persists `/var/lib/vaultcms/media` in the `media` volume. When using host bind mounts, provision ownership for the container's `node` user. Ensure all replicas share the same storage.
- `r2`: configure `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. Keep the bucket private and scope access to the required objects.
- `s3`: configure `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`; optionally `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE=true`. Use HTTPS except on an isolated private network. Allow object get, put and delete. Disable public ACLs and direct website hosting.

### Optional MinIO

1. Enable the `scan` and `minio` profiles with `COMPOSE_PROFILES=scan,minio`.
2. Generate independent values for `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD`. Keep them out of the app.
3. Start `docker compose up -d minio`. Use a trusted MinIO client on the isolated Compose `objects` network to create a private bucket and a separate scoped service credential.
4. Supply that credential and bucket in the app's S3 settings. Set `S3_REGION=us-east-1`, `S3_ENDPOINT=http://minio:9000`, `S3_FORCE_PATH_STYLE=true` and `STORAGE_DRIVER=s3`. Review image support and security updates before production use.

## Uploads and scanning

| Environment variable | Default | Maximum |
|---|---:|---:|
| `MEDIA_FILE_MIB` | 25 | 256 |
| `VAULT_MEDIA_MIB` | 250 | 10240 |
| `VAULT_MEDIA_FILES` | 200 | 1000 |
| `ACCOUNT_MEDIA_MIB` | 1024 | 1048576 |

Use positive integers with file ≤ vault ≤ total. Lower limits leave stored files readable. Adjust Studio selections to fit before saving. Document, history, ZIP and archive safety limits remain separate. ZIP import allows 32 MiB compressed, 256 MiB expanded and 2,000 entries. Use folder import for larger sets. MongoDB's 16 MiB document ceiling applies independently.

Keep the `scan` profile enabled. The app streams `INSTREAM` frames over private TCP to `CLAMD_HOST:CLAMD_PORT`. clamd has no authentication: never expose it publicly. Recreate both app and scanner after a limit change. For external clamd, remove the `scan` profile and set both `MaxFileSize` and `StreamMaxLength` to the upload maximum in MiB, `MaxScanSize` to twice that plus 64 MiB for decompression, `AlertExceedsMax yes`, `ReadTimeout 300` seconds and `MaxScanTime 300000` milliseconds. Keep definitions current. Scanner failure or a non-clean result blocks the upload. Only `CLAMAV_DISABLED=true` bypasses scanning, with a startup warning. Existing media are not retroactively scanned.

The upload slot lasts 60 seconds, renewed every 15. A crashed worker's slot can be reclaimed on expiry without waiting for TTL deletion. Unreferenced object writes have delayed cleanup intents. Keep temporary staging private; clear orphaned `vaultcms-upload-*` directories only with all workers stopped. Compose uses ephemeral `/tmp`.

## Backup, restore and upgrades

For an encrypted copy of the active owner's content that can move between providers, follow [Portable encrypted backups](BACKUPS.md). It restores into an empty installation with fresh MFA. Keep the following full backup for exact installation recovery, retained accounts and upgrades.

1. Close traffic, drain active uploads and stop every app replica, CLI writer and cleanup worker. Stop any other writers to the buckets. For a cold backup, stop MongoDB and MinIO cleanly too. Do not use `docker compose down -v`. Record image versions, project name, backend mappings and timestamp.
2. Snapshot the entire stopped `mongodb` and `media` volumes, plus `minio` if enabled, with permissions preserved. Alternatively use database-native backups while MongoDB is running with application writers stopped. Capture every R2/S3 bucket or immutable object version set from the same interval. Include the entire database, including presets, inboxes, deployments and cleanup jobs. A vault export alone is insufficient. Keep checksums, object inventory and the matching configuration. Encrypt backups. Escrow **`MFA_KEY`**, database credentials, session secret and storage keys separately with restricted access. Resume traffic only after all snapshots are complete.
3. Rehearse restoration on an isolated network with empty volumes, matching versions and no route to live storage. Restore the database and all objects from one set, restore ownership, the exact MFA key and configuration, and verify checksums. Point every backend at the restored copy. Start dependencies first. Change the session secret and rotate the login slug to invalidate restored sessions and bearer grants before reopening. Verify a fresh MFA login, workspace and file counts, a Range read, scanner health, public snapshots, private previews, RSS and draft denial. Never point a rehearsal cleanup job at a live bucket.
4. For upgrades, review release notes and image security updates, take a consistent backup, build the reviewed revision, apply any required offline migration, then start dependencies and app. Check readiness, sign-in, uploads and publishing boundaries. To roll back, close traffic, stop the new version and restore the previous code, database, secrets and media together. Reconcile newer writes before reverting. Rehearse rollback before production changes.

### Native backup rehearsal on a small machine

MongoDB Database Tools can process one collection at a time. For a standalone server, stop application writes as above, use a fresh archive path on encrypted storage and supply credentials through a protected Database Tools configuration file. For example:

```sh
mongodump --config=source.yml --db=vaultcms --archive=vaultcms.gz --gzip --numParallelCollections=1
```

Copy the matching media and configuration while writers remain stopped. You can shut down the source database before starting the isolated target. Configure `restore.yml` for an **empty, separate** database server. Check the target address before restoring:

```sh
mongorestore --config=restore.yml --archive=vaultcms.gz --gzip --numParallelCollections=1 --stopOnError
```

Use the actual database name in the dump command. Keep both YAML files outside Git and restrict their permissions. Follow the verification and credential rotation steps above before opening access. Gzip compression alone does not encrypt the archive.

## Obsidian and optional access controls

Local board editing works offline. To exchange one board, sign in with MFA, open **Obsidian → Generate Obsidian code**, then enter the admin origin and temporary code in the companion. `GET`, `PUT` and `DELETE /api/v1/obsidian/canvas` use `Authorization: Bearer …` without browser cookies. The server checks the token digest, expiry, board, owner, issuing device and session version. Grants last one hour; pushing requires the current revision. Disconnect, sign out the issuing device or revoke all devices to invalidate access.

Limit the admin virtual host to a VPN, trusted IP ranges or Cloudflare Access. With VPN or IP rules, route the plugin device through the permitted network, resolve private DNS and trust its TLS certificate. The plugin cannot complete a browser Access challenge. Prefer a private VPN route; alternatively exempt only the **exact exchange path** from interactive Access, restrict methods and source IPs, and retain application token checks and rate limits. Never exempt `/api` or forward an edge token in place of the application bearer token. Authenticate to the gateway on `/` first (an application 404 is expected) so the identity-provider redirect does not carry the private login path. Reauthenticate before expiry. Keep the public hostname independent.
