import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { mediaPath,pathsConflict } from '../../vault-paths.mjs';
import type { Inventory,Receiver } from './backupArchive.js';
import type { WorkspaceStore } from './catalog.js';
import { file,validateNotes,type DraftKey } from './noteDraft.js';
import { resources } from './publication.js';
import { sqlCatalog } from './sqlCatalog.js';
import { checksum,split } from './sqlChunks.js';
import { draftRows,draftSchema,sqlNotes,type Database,type Stored } from './sqlNotes.js';
import { ownerSchema } from './sqlOwner.js';
import { releaseEntry } from './sqlRecords.js';
import { library,settings,siteSlug,title } from './vaultSchema.js';
import type { Site } from './vaults.js';

// No login, provider or public reader is ever configured in a rehearsal.
// The CLI uses an in-memory database; local D1 tests use synthetic records.
export const rehearsalVersion=1;
const id=z.string().regex(/^[a-f0-9]{24}$/);
const revision=z.int().positive();
const note=file.extend({id:z.uuid()});
const recovery=note.extend({savedAt:z.date(),revision});
const archivedFile=z.strictObject({path:z.string(),text:z.string(),id:z.uuid(),at:z.date(),revision});
const media=z.strictObject({id:z.uuid(),name:z.string().min(1).max(150),path:z.string().max(240).optional(),
  mime:z.string().min(1),size:z.int().positive()});
const content=z.strictObject({
  revision,updatedAt:z.date(),notes:note.array().max(300),settings,
  editedAt:z.record(z.uuid(),z.date()).optional(),history:recovery.array().max(500).optional(),
  trash:recovery.array().max(300).optional(),folders:z.string().array().optional(),order:z.string().array().optional(),
  resources:resources.optional(),fileHistory:archivedFile.array().max(100).optional(),fileTrash:archivedFile.array().max(50).optional(),
  media:media.array().max(1000).optional(),favoriteIds:z.uuid().array().optional(),library:library.optional(),
  publicSlug:siteSlug.optional(),listedSince:z.record(z.uuid(),z.date()).optional(),
});
const invalid=()=>Error('Private SQL rehearsal failed.');
function check(value:unknown):asserts value {
  if(!value) throw invalid();
}
function equal(actual:unknown,expected:unknown) {
  check(isDeepStrictEqual(actual,expected));
}
async function install(db:Database) {
  // Check emptiness in the same transaction as all schema changes. On a
  // nonempty or public reader database even the marker creation rolls back.
  const schema=[
    `CREATE TABLE private_rehearsal (
      version INTEGER PRIMARY KEY CHECK(version=${rehearsalVersion}),
      state TEXT NOT NULL CHECK(state IN ('loading','verified'))
    ) STRICT`,
    `INSERT INTO private_rehearsal SELECT CASE WHEN EXISTS(
      SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name NOT IN ('private_rehearsal','_cf_KV')
    ) THEN -1 ELSE ${rehearsalVersion} END,'loading'`,
    ...ownerSchema,...draftSchema,
  ];
  const results=await db.batch(schema.map(sql=>db.prepare(sql)));
  check(results.length===schema.length && results.every(r=>r.success));
}

// Only the archive reader can supply these records. Compare the imported
// values through the private adapters, including recovery text and dates.
export async function rehearseContent(db:Database,load:(receiver:Receiver)=>Promise<Inventory>) {
  await install(db);
  const owner=randomBytes(12).toString('hex');
  const catalog=sqlCatalog(db),store=sqlNotes(db);
  let workspace:WorkspaceStore|null=null;
  let candidates=0,duplicates=0,bytes=0;
  let current:DraftKey|undefined;
  let lastRevision=0,hasLive=false;
  const stmt=(sql:string,...params:(string|number|null)[])=>db.prepare(sql).bind(...params);
  async function query(sql:string,...params:(string|number|null)[]) {
    const result=await stmt(sql,...params).all();
    check(result.success);
    return result.results;
  }
  async function batch(statements:ReturnType<typeof stmt>[]) {
    const results=await db.batch(statements);
    check(results.length===statements.length && results.every(r=>r.success));
  }
  async function archive(key:DraftKey,version:number,site:Site,published:Date,archived:Date) {
    const ids=[key.workspaceId,key.vaultId,revision.parse(version)];
    check(version<=lastRevision && typeof site.title==='string' && Array.isArray(site.notes));
    const body=JSON.stringify(site),digest=await checksum(body),parts=split(body);
    const rows=await query(`SELECT body FROM private_site_parts
      WHERE workspace=? AND vault=? AND revision=? ORDER BY position`,...ids);
    if(rows.length) {
      // An interrupted publish can have archived the exact live revision.
      check(hasLive && version===lastRevision);
      equal(JSON.parse(rows.map(r=>r.body).join('')),site);
      duplicates++;
      return;
    }
    await batch(parts.map((part,i)=>stmt(`INSERT INTO private_site_parts
      (workspace,vault,revision,position,parts,published_at,archived_at,title,notes,media,checksum,body)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,...ids,i,parts.length,published.toISOString(),archived.toISOString(),
      site.title,site.notes.length,site.media?.length??0,digest,part)));
    const saved=await query(`SELECT body,checksum,published_at,archived_at FROM private_site_parts
      WHERE workspace=? AND vault=? AND revision=? ORDER BY position`,...ids);
    check(saved.length===parts.length && saved.every(row=>row.checksum===digest &&
      row.published_at===published.toISOString() && row.archived_at===archived.toISOString()));
    equal(JSON.parse(saved.map(r=>r.body).join('')),site);
    candidates++;
  }
  const report=await load({
    async attachment(_vault,_file,stream) {
      // Consume every byte so the archive reader verifies its checksum.
      // The rehearsal never stages plaintext or accesses object storage.
      for await(const part of stream) bytes+=part.length;
    },
    async document(type,row) {
      const recordId=id.parse(String(row._id));
      if(type==='workspaces') {
        const name=title.parse(row.name);
        equal(name,row.name);
        equal(row.nameKey,name.toLowerCase());
        await query('INSERT INTO private_workspaces(id,owner,name,name_key) VALUES(?,?,?,?)',recordId,owner,name,row.nameKey);
        workspace=await catalog.open(owner,recordId);
        check(workspace);
        current=undefined;
        return;
      }
      check(workspace);
      const workspaceId=workspace.id;
      equal(type==='rssInboxes'?recordId:String(row.workspaceId),workspaceId);
      if(type==='rssInboxes') {
        const {version,feeds}=row;
        revision.parse(version);
        const generation=crypto.randomUUID();
        check(Array.isArray(feeds) && feeds.length<=20);
        const [updated]=await query(`UPDATE private_workspaces SET inbox_generation=?,inbox_version=?,feed_count=?
          WHERE id=? AND owner=? AND inbox_version=0 RETURNING id`,generation,version,feeds.length,workspaceId,owner);
        check(updated);
        if(feeds.length) await batch(feeds.map((feed,i)=>{
          const body=JSON.stringify(feed);
          check(Buffer.byteLength(body)<=1500000);
          return stmt('INSERT INTO private_feeds(workspace,generation,position,body) VALUES(?,?,?,?)',workspaceId,generation,i,body);
        }));
        equal(await workspace.inbox.read(),{version,feeds});
        return;
      }
      if(type==='releases') {
        const {label,createdAt,fingerprint,version,counts}=row;
        const [saved]=await query(`INSERT INTO private_releases(id,workspace,label,created_at,fingerprint,version,counts)
          VALUES(?,?,?,?,?,?,?) RETURNING *`,recordId,workspaceId,label,createdAt.toISOString(),fingerprint,version,JSON.stringify(counts));
        equal(releaseEntry(saved),{id:recordId,label,createdAt,fingerprint,version,counts});
        return;
      }
      if(type==='vaults') {
        const {_id,workspaceId:parent,name,nameKey,live,publishedAt,...source}=row;
        equal(title.parse(name),name);
        equal(nameKey,name.normalize().toLowerCase());
        const parsed=content.parse(source);
        equal(parsed,source);
        const {media=[],favoriteIds=[],library:preferences={version:0,entries:[]},publicSlug,listedSince,...fields}=parsed;
        check(!validateNotes(fields.notes) && !pathsConflict([...fields.notes.map(n=>n.path),
          ...(fields.resources??[]).map(f=>f.path),...media.map(mediaPath)],fields.folders));
        check(new Set(fields.notes.map(n=>n.id)).size===fields.notes.length);
        check(Number.isSafeInteger(fields.revision+1));
        const key={workspaceId,vaultId:recordId};
        current=key;
        lastRevision=fields.revision;
        hasLive=!!live;
        const draft:Stored={...fields,revision:lastRevision+1,otherPaths:[],
          media:media.map(f=>({...f,backend:'store-rehearsal'})),
          publication:{previewed:false,publishedAt:null,publicSlug,listedSince}};
        const {digest,parts,overview,usage}=await draftRows(draft);
        const generation=crypto.randomUUID();
        await batch([
          stmt(`INSERT INTO private_note_heads(workspace,vault,revision,name,name_key,updated_at,public_slug,
            overview,generation,parts,checksum,media_usage,library_version,entries) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            workspaceId,recordId,draft.revision,name,nameKey,draft.updatedAt.toISOString(),publicSlug??null,
            overview,generation,parts.length,digest,usage,preferences.version,JSON.stringify(preferences.entries)),
          ...parts.map((part,i)=>stmt(`INSERT INTO private_note_parts(workspace,vault,generation,position,body)
            VALUES(?,?,?,?,?)`,workspaceId,recordId,generation,i,part)),
          stmt(`INSERT INTO private_note_favorites(workspace,vault,note) SELECT ?,?,value FROM json_each(?)`,
            workspaceId,recordId,JSON.stringify(favoriteIds)),
        ]);
        const view=await store.openVault(key);
        check(view && !view.publishedAt && !view.draftAvailable && !view.sharedPaths.length && !view.livePaths.length);
        equal(view.name,name);
        equal(view.media,media);
        equal(view.library,preferences);
        equal(view.favoriteIds,favoriteIds);
        const tree=await store.readTree(key);
        check(tree);
        equal(tree,{...fields,revision:draft.revision,media});
        const review=await store.readStudio(key);
        check(review && !review.previewed && !review.previewDeployment && !review.draftPreviewRevision);
        equal(review.publicSlug,publicSlug);
        equal(review.listedSince,listedSince);
        equal(await store.live(key),null);
        if(live) {
          await archive(key,lastRevision,live,publishedAt,new Date());
          equal(await store.archived(key,lastRevision),live);
        } else check(publishedAt==null);
        return;
      }
      check(current);
      if(type==='studioPresets') {
        equal(recordId,current.vaultId);
        const {version,entries}=row;
        const body=JSON.stringify(entries);
        check(Buffer.byteLength(body)<=1024*1024);
        await query('INSERT INTO private_presets(workspace,vault,version,entries) VALUES(?,?,?,?)',
          workspaceId,recordId,revision.parse(version),body);
        equal(await workspace.presets(recordId).read(),{version,entries});
        return;
      }
      check(type==='siteDeployments' && String(row.vaultId)===current.vaultId);
      await archive(current,row.revision,row.site,row.publishedAt,row.archivedAt);
    },
  });
  const [counts]=await query(`SELECT
    (SELECT count(*) FROM private_workspaces) AS workspaces,
    (SELECT count(*) FROM private_workspaces WHERE inbox_generation IS NOT NULL) AS rssInboxes,
    (SELECT count(*) FROM private_note_heads) AS vaults,
    (SELECT count(*) FROM private_presets) AS studioPresets,
    (SELECT count(*) FROM private_releases) AS releases,
    (SELECT coalesce(sum(json_extract(overview,'$.mediaCount')),0) FROM private_note_heads) AS files,
    (SELECT count(*) FROM private_site_parts WHERE revision=0) AS live,
    (SELECT count(*) FROM private_site_parts WHERE position=0) AS snapshots,
    (SELECT count(*) FROM private_owner) AS accounts`);
  for(const key of ['workspaces','rssInboxes','vaults','studioPresets','releases','files'] as const)
    equal(counts[key],report[key]);
  check(counts.live===0 && counts.accounts===0 && counts.snapshots===candidates &&
    candidates+duplicates===report.liveSites+report.siteDeployments);
  equal(bytes,report.bytes);
  equal((await store.uploads(owner).totals()).bytes,bytes);
  const rows=await query(`UPDATE private_rehearsal SET state='verified' WHERE state='loading' RETURNING version`);
  equal(rows[0]?.version,rehearsalVersion);
  return {...report,schema:rehearsalVersion,candidates,duplicates,sqlVerified:true};
}
