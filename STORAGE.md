# Multiple private storage connections

Use a named connection when you need more than one S3-compatible or Cloudflare R2 bucket. You can keep old files where they are, choose a destination for new uploads in **Media library**, or [transfer existing attachments offline](#transfer-existing-attachments). The original `local`, `s3`, `r2` and `disabled` settings still work without a connections file.

## Configure the server

1. Provision private buckets. Disable public access and website hosting. Restrict each service credential to its bucket and key prefix. Each named connection uses `<name>/vaultcms/<vault-id>/<media-id>`. The older drivers continue to use `vaultcms/<vault-id>/<media-id>`. Use separate credentials from your backup and publishing accounts.
2. Create `storage-connections.json` as UTF-8 without a byte order mark **outside the checkout, vault, build context and web roots**. Give only the operator and service user read access. This is a secret file. Do not upload it to GitHub, paste it in support requests or print it during builds. Replace the placeholders below privately:

   ```json
   [
     {
       "name": "store-images",
       "kind": "s3",
       "region": "us-east-1",
       "bucket": "replace-images-bucket",
       "accessKeyId": "<scoped-access-key>",
       "secretAccessKey": "<scoped-secret>",
       "quotaMiB": 500,
       "allowUploads": true
     },
     {
       "name": "store-audio",
       "kind": "r2",
       "account": "<32-lowercase-hex-characters>",
       "bucket": "replace-audio-bucket",
       "accessKeyId": "<scoped-access-key>",
       "secretAccessKey": "<scoped-secret>",
       "quotaMiB": 250,
       "allowUploads": true
     }
   ]
   ```

   - Use 1–16 entries, at most 64 KiB in total. Names start with `store-` followed by a lowercase letter and up to 30 lowercase letters, digits or hyphens. Use neutral names: the owner sees them and they appear in object keys and upload requests.
   - For another S3-compatible service, set `endpoint` to its **bare HTTPS origin** and optionally `forcePathStyle` to `true`. Self-hosted installations can use HTTP on an isolated private network, for example `http://minio:9000`. Cloud connections require HTTPS.
   - `quotaMiB` is a positive integer up to 1,048,576. `allowUploads` defaults to `false`. Disabling uploads on a connection removes it from the picker and prevents transfers into it. Existing attachments still support reads and deletion, so retain get and delete permissions and check pending cleanup before retiring the credential.
3. Set `STORAGE_CONNECTIONS_FILE` to the absolute file path and `STORAGE_DRIVER` to the default for new writes, for example `store-images`. A named default requires `allowUploads: true`. You can keep an existing default like `local` on self-hosted systems. `disabled` turns off **all** browser uploads. The Cloud profile defaults to `disabled` when no driver is set. Keep [upload scanning](SELF-HOSTING.md#uploads-and-scanning) enabled.
4. With Compose, use the host path in the private `.env` and include the secret overlay for **every** app invocation. Ensure the unprivileged container user can read the mounted secret. Validate privately:

   ```sh
   docker compose -f docker-compose.yml -f ops/storage.compose.yml config --quiet
   ```

   Native Node and managed hosts need the file mounted at the configured runtime path. Provide the same settings to every replica and maintenance command. Avoid deploying credentials in image layers. Restart to apply changes. If you used the development default for local uploads, set `LOCAL_STORAGE_PATH` to the absolute path of your existing `.vaultcms/media` directory before switching the default away from `local`.
5. Check **Media library → Storage across all workspaces**. With disposable content, try an upload to each destination, preview, download and delete it. Verify that direct anonymous access to the bucket fails and that private attachments remain unavailable on the reader. Test actual credentials, storage and restores before committing production content.

### Changing settings

The server stores a digest of each named connection's name, kind, bucket, region, endpoint and addressing mode with the file reference. R2 account selection determines its endpoint. Rotating credentials, changing the quota or disabling new uploads preserves the binding. Renaming a connection or repointing it to a different bucket changes the binding. Startup refuses missing bindings, including those needed by pending cleanup and retained accounts. Add a **new name** and transfer first. Keep the same service location and bucket ownership when rotating credentials.

The original `local`, `s3` and `r2` references retain their existing behavior. Never repoint a legacy driver without verifying the entire replacement. When [restoring backups](SELF-HOSTING.md#backup-restore-and-upgrades), retain the named mapping and isolate all endpoints. If a restore uses a different bucket or endpoint, restore the original logical mapping on an isolated network first; use the reviewed transfer to change locations. Avoid connecting an isolated rehearsal to production storage.

### What counts toward a quota

- A connection's limit covers the owner's committed attachments on that connection across all vaults and workspaces. The server checks usage under the same renewable lease as the total account quota. File size, vault size, file count and account limits still apply. Reducing a quota preserves reads of existing files.
- Usage reflects file references in MongoDB. Provider billing can also include retained originals, object versions, failed transfers, unreferenced objects, requests and egress. Keep provider budgets and alerts enabled. Extra connections do not increase the account limit.
- **Upload destination** applies to uploads in the open Media library. The library checks whether a batch fits before sending files. The server checks each file again, so a concurrent upload or later failure can still leave part of a batch saved. Imports and drops directly onto the editor use the server default. Changing a selection leaves existing files in place. The selected file shows its storage name. Public snapshots and site packages omit connection information.

## Transfer existing attachments

To move the entire owner's content to a fresh installation, see [Portable encrypted backups](BACKUPS.md). The transfer below changes storage within the same installation.

The operator command transfers **every attachment on the selected source belonging to the active owner**, including files referenced by published snapshots. No production transfer runs automatically. The command reads full objects multiple times and may incur provider fees. Budget for duplicate storage on both sides and private temporary space for the largest individual attachment.

1. Verify a consistent [backup of MongoDB and all storage](SELF-HOSTING.md#backup-restore-and-upgrades). Finish pending publications, uploads and cleanup. Block traffic, drain requests and stop **all** replicas, scheduled jobs and other writers to both stores. Keep the database and required storage services running. The command checks for active jobs; it cannot enforce downtime against other processes.
2. Keep both connections configured and the correct `MFA_KEY` in the operator environment. A local-to-cloud transfer runs on the self-hosted installation with the original local root mounted. The destination must permit reads, new writes and conditional creation (`If-None-Match: *` for object stores). Missing keys must be distinguishable from permission errors; some S3 policies require scoped listing rights. Confirm support on disposable storage first.
3. From the repository root with the built app and private runtime environment, inspect the **read-only** plan:

   ```sh
   node apps/api/dist/transfer.js local store-images
   ```

   In Compose, use `docker compose -f docker-compose.yml -f ops/storage.compose.yml run --rm --no-deps app node api/dist/transfer.js local store-images` instead. Review the names, vault and file counts, bytes, existing identical copies, destination usage and quota. The SHA-256 confirmation binds the database, owner, mappings, vault revisions, metadata and object checksums. Keep the report private.
4. Only after review, run the same command with `--confirm` followed by the exact confirmation value. Type `TRANSFER` at the prompt. The command recomputes the plan, stages one file at a time, refuses different existing bytes and reads back every destination file to verify its size and SHA-256. It starts changing database references only after all copies verify.
5. Each affected vault switches in one revision-checked update. Pending previews and approvals expire. Attachment IDs, paths, existing published snapshots and public URLs stay unchanged. Updates across different vaults can complete separately. If interrupted, keep both stores configured, investigate the failure and inspect a fresh dry run. Identical copies can be reused. A mismatched object needs separate operator investigation. Never bulk-delete a prefix to retry.
6. Review a final dry run for remaining files. Change the default driver separately if desired. Restart the app and check private downloads, Range reads, public media, draft isolation, a new upload and a fresh Studio preview. Back up the new mapping and verified data. A reverse transfer follows the same process and covers **all** files on its source, including files that were already there.

**Original objects remain in the source store**, even if you later delete the migrated attachment in VaultCMS. Retain or retire those copies under your backup and privacy policy after independent verification. Cleanup of unreferenced transfer copies is manual. Other owners' quarantined data and pending cleanup can still require the old backend. Keep it configured while any references remain.
