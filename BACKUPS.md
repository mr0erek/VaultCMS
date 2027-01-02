# Portable encrypted backups

Use this offline operator tool to move the active owner's content between Self-hosted and Cloud installations, or to rehearse recovery on a separate machine. You can change the storage provider, database, owner credentials and HTTPS origins. The source server needs only the public encryption recipient. The private key can stay offline until verification or recovery.

**Keep a [full installation backup](SELF-HOSTING.md#backup-restore-and-upgrades) as well.** Use that procedure for exact rollback, historical accounts, server configuration and external deployment management. For an editable Obsidian copy of individual files, use the vault export.

| Portable archive includes | Stays with the source installation |
| --- | --- |
| Owner workspaces, vaults, Markdown, Canvas, Bases, Explorer organization, private history and trash | Other owners' workspaces, quarantined records, account details, sign-in addresses, MFA, sessions and device grants |
| Referenced attachments from all configured stores, IDs, filenames and vault paths | Storage credentials and bindings, unreferenced objects, provider versions, pending deletion jobs |
| RSS inboxes, Studio drafts and presets, release records, current server sites and retained server deployment history | Pending approvals, previews, external publication records, GitHub configuration, provider tokens and security logs |

Treat everything in the archive as private. Text, media and feed URLs may themselves contain secrets. Existing websites and external deployments stay where they are. **Restoring does not publish anything.**

## Prepare the operator environment

- Use the same reviewed VaultCMS revision for creation and recovery. Keep its source, lockfile and build instructions with your recovery records. From the repository root, use Node 24, `npm ci --prefix apps --ignore-scripts` and `npm run build --prefix apps`. The examples assume a private terminal and absolute paths. On Windows substitute absolute Windows paths and quote paths containing spaces.
- Provision private directories outside Git, vaults, public roots and image build contexts. Restrict permissions to the operator, including Windows ACLs. Use encrypted disks for keys, archives and temporary files. Keep credentials out of command lines, shell history, build logs and tickets. `create` and `restore` read the API environment of the respective installation. The CLI never automatically loads `.env`.
- Budget for an uncompressed archive, backup retention, provider operations and egress. Verification and restore each need temporary space for an encrypted copy of the entire archive. Restore also stages one plaintext attachment at a time. Point `TMPDIR` (Windows: `TEMP` and `TMP`) at private storage with enough space. A hard stop can leave private temporary files there.

## 1. Generate an independent backup key

Run once on a trusted recovery machine. No database, app environment or provider account is required:

```sh
node apps/api/dist/backup.js keygen /offline/vaultcms.key /offline/recipient.pub
```

The command writes a private age identity and its public recipient to new files without printing either. Keep protected offline copies of `vaultcms.key` separate from the archive. Losing the identity makes recovery impossible. Copy only `recipient.pub` to the source operator's `/private/recipient.pub`. Verify the file against the original over an independent channel and protect it from replacement. For rotation, generate a new pair with new filenames and keep old identities until their archives expire.

## 2. Create a consistent archive

1. Finish uploads, cleanup and pending deployments. Close traffic, drain requests and stop all app replicas, scheduled processes and other writers to MongoDB and media. Leave the database and storage services running. The tool checks active uploads, publications and vault revisions. Only the operator can guarantee a consistent interval.
2. Supply the **source** runtime configuration, including its `MFA_KEY`, database and all referenced [storage connections](STORAGE.md). Run:

   ```sh
   node apps/api/dist/backup.js create /backups/research-001.age /private/recipient.pub
   ```

3. Require a successful exit and inspect the counts, byte totals, largest file and largest vault. Record the reported `sha256`, creation time, app revision and inventory in a separate trusted recovery record. Protect this record from changes by anyone with access to the archive store. Never reuse an output filename. Discard incomplete output after interruption.
4. Transfer the encrypted archive to independent storage. Keep multiple generations and test recovery regularly. Resume writers after all coordinated copies are complete. Before any destructive maintenance, complete a verified rehearsal first.

## 3. Verify independently

Run on the trusted recovery machine. Use the `sha256` value from step 2 in place of `ARCHIVE_SHA256`. This command needs no database or storage configuration.

```sh
node apps/api/dist/backup.js verify /backups/research-001.age /offline/vaultcms.key ARCHIVE_SHA256
```

**Use the digest recorded at creation.** Anyone with the public recipient can encrypt another archive. Computing a fresh digest from a downloaded file cannot establish who created it. Only restore your own trusted backups.

Require `verified: true` and compare the inventory with the source. Verification checks the encrypted file against the trusted digest, decrypts the entire age stream, checks the format, parent references, sizes, individual attachment checksums and final inventory. This proves the bytes can be read. A rehearsal additionally checks the destination database, scanner, quotas and storage.

### Optional SQL compatibility check

To test how a trusted archive maps to the experimental private SQL schema, run this offline on a private recovery machine with Node 24:

```sh
node apps/api/dist/backup.js rehearse-sql /backups/research-001.age /offline/vaultcms.key ARCHIVE_SHA256
```

The command first performs the full verification above. It then reads the verified copy into a fresh **in-memory SQLite database**. It checks workspaces, release manifests, private drafts, recovery data, saved items, RSS inboxes, Studio presets and archived sites. It verifies the attachment streams and checks metadata and byte totals without writing attachment files. It creates no accounts, logins, device grants or publication approvals. Previously live sites become private history candidates in memory.

Require exit status zero and `sqlVerified: true`. Compare the counts with the original inventory. `liveSites` counts sites in the source archive. `candidates` counts distinct private snapshots, including those already past their review window. `duplicates` counts identical copies of a live revision already present in history. The command discards the database on exit. It accepts no database address, output path or `--confirm` option.

Allow temporary space for the encrypted archive copy and enough RAM for SQLite, decoded records and the Node process. The SQLite database is capped at 128 MiB, excluding process overhead. Protect swap and temporary storage. A failure during a named collection can indicate an older record format, conflicting identifiers, inconsistent data or a size limit. Keep the archive unchanged and test ordinary recovery separately. A successful check covers the data mapping only. It does not test a deployed database, malware scanning, target quotas or object storage. **MongoDB remains the editor database.** Continue with step 4 for an actual recovery rehearsal.

## 4. Rehearse on an isolated target

1. Provision an **empty, separate** database, fresh credentials and a dedicated empty storage directory or bucket. Block access to source services. Keep all app replicas stopped. Leave publication integrations unconfigured. Enroll the owner using [create-admin](SELF-HOSTING.md#fresh-installation) or [browser setup](SELF-HOSTING.md#browser-owner-setup) with new secrets, MFA and recovery codes. Stop setup and remove its temporary variables. **Do not log in yet**: the first login creates workspace data.
2. Supply only the **target** environment. Restore places all attachments on its default `STORAGE_DRIVER`. For local storage, explicitly set `LOCAL_STORAGE_PATH` to the existing private directory. For S3/R2, verify conditional creation with `If-None-Match: *` on disposable storage first. Enable scanning and start the configured ClamAV service. Cloud requires scanning for uploads. A text-only archive can use `disabled`.
3. Run a dry run. It verifies the archive, checks ownership, target emptiness and media limits, and performs no database or bucket writes:

   ```sh
   node apps/api/dist/backup.js restore /backups/research-001.age /offline/vaultcms.key ARCHIVE_SHA256
   ```

4. Review the inventory, destination and scanner setting. Independently check the target host, database, bucket or mounted directory. The report omits sensitive locations. Use the returned `confirmation` as `PLAN_SHA256` below. This second digest binds the archive to the target owner, database name, origins, storage selection, scanner and limits.

   ```sh
   node apps/api/dist/backup.js restore /backups/research-001.age /offline/vaultcms.key ARCHIVE_SHA256 --confirm PLAN_SHA256
   ```

5. Type `RESTORE` only after checking isolation and downtime. The tool repeats verification, locks the owner during writes, applies configured scanning, creates objects without overwriting, checks full stored bytes and reads back inserted documents. Require `restored: true`. Keep the private key off the running service.
6. Start the isolated app. Sign in with the new address and MFA. Check vaults, draft history, RSS, presets, private downloads and media seeking. Verify anonymous access to old site paths and media returns 404. The previous live server snapshot is available privately in **Site Studio → History → Deployment history**. Review it before choosing **Republish deployment**. Normal retention applies: up to five snapshots for 30 days. Older archives retain their original expiry; references to deleted media can prevent review.
7. Check links to old origins, feeds and Obsidian devices. Reconnect devices and integrations separately. Keep the original installation available for external site management until you reconcile each provider. Take a fresh backup before switching traffic.

### If recovery stops

Before writes begin, correct the cause and repeat the dry run. After the restore lock is taken, failure can leave a partial database and private objects. Startup refuses an incomplete restore. Keep that target isolated. Never edit the lock, run owner migration to bypass it, or point cleanup at the original bucket. Investigate, then repeat with a **new empty target**. Retire failed resources separately after checking their ownership. The command never removes source data.

### Compose and managed services

The image runs from `/srv/apps`; use `node api/dist/backup.js` there. For example, with the source app stopped and dependencies already running:

```sh
docker compose run --rm --no-deps \
  -v /private/recipient.pub:/private/recipient.pub:ro \
  -v /backups:/backups \
  app node api/dist/backup.js create /backups/research-001.age /private/recipient.pub
```

Include your usual Compose files, including `-f docker-compose.yml -f ops/storage.compose.yml` for named connections, before `run`. Ensure the unprivileged container user can read the recipient and write the output directory. For recovery use the isolated target project, mount the archive and identity read-only for that invocation, and mount a private writable scratch directory with `-v /private/scratch:/scratch -e TMPDIR=/scratch`. The default Compose `/tmp` is limited to 512 MiB. Never bake identities into images or mount them on the editor.

On managed hosts use a trusted private maintenance machine or one-off job with adequate storage. Keep the archive outside ephemeral deployments. Never run recovery in a build hook or over an HTTP endpoint.

### Format and compatibility

The `age-encryption` library writes a binary age file using its native hybrid recipient. Inside is a `vaultcms-content-1` BSON stream. A header precedes typed records; each vault record is followed by its attachment bytes in metadata order, each with a BSON SHA-256 record. An inventory ends the stream. See [archive reader and writer](apps/api/src/backupArchive.ts) and [restore rules](apps/api/src/restoreBackup.ts). Keep the matching VaultCMS code to interpret the contents. Do not feed the decrypted stream to `mongorestore`.
