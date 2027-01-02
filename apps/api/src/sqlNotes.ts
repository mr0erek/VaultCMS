import type { DraftKey, NoteDraft, NoteStore } from './noteDraft.js';
import type { ResourceDraft, ResourceStore } from './resourceDraft.js';
import type { WorkspaceStore } from './catalog.js';
import { describe,editorView } from './editorView.js';
import { mediaPath } from '../../vault-paths.mjs';
import { withoutAttachment,type MediaStore } from './mediaDraft.js';
import type { StoredMedia } from './media.js';
import { checksum,split } from './sqlChunks.js';
import { siteSchema,siteWrites,sqlSites } from './sqlStudio.js';
import { activeUpload,sqlUploads,uploadSchema } from './sqlUploads.js';
import { recordSchema } from './sqlRecords.js';
import type { Lease } from './uploadStore.js';
import type { StudioDraft,StudioStore,StudioWrite } from './studioDraft.js';
import type { ExplorerDraft,ExplorerStore } from './explorerDraft.js';
import { library } from './vaultSchema.js';

// Compatibility adapter for an isolated private database. No runtime setting
// selects this store yet. Never install these tables in the public reader.
type Value=string|number|null;
type Result={success:boolean;results:Record<string,unknown>[]};
interface Statement {
  bind(...values:Value[]):Statement;
  all():Promise<Result>|Result;
}
export interface Database {
  prepare(sql:string):Statement;
  // D1 batch and the SQLite harness both execute all statements atomically.
  batch(statements:Statement[]):Promise<Result[]>;
}

export const draftSchema=[
  `CREATE TABLE private_workspaces (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, name_key TEXT NOT NULL,
    inbox_version INTEGER NOT NULL DEFAULT 0, inbox_generation TEXT,
    feed_count INTEGER NOT NULL DEFAULT 0 CHECK(feed_count BETWEEN 0 AND 20),
    UNIQUE(owner,name_key)
  ) STRICT`,
  `CREATE TABLE private_feeds (
    workspace TEXT NOT NULL REFERENCES private_workspaces(id), generation TEXT NOT NULL,
    position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 19), body TEXT NOT NULL,
    PRIMARY KEY(workspace,position)
  ) STRICT`,
  `CREATE TABLE private_note_heads (
    workspace TEXT NOT NULL, vault TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
    public_slug TEXT UNIQUE, published_at TEXT,
    media_usage TEXT NOT NULL DEFAULT '{}' CHECK(json_type(media_usage)='object'),
    name TEXT NOT NULL, name_key TEXT NOT NULL, updated_at TEXT NOT NULL,
    overview TEXT NOT NULL CHECK(json_type(overview,'$.notes') IS 'array'),
    generation TEXT NOT NULL, parts INTEGER NOT NULL CHECK(parts BETWEEN 1 AND 33),
    checksum TEXT NOT NULL,
    library_version INTEGER NOT NULL DEFAULT 0 CHECK(library_version>=0),
    entries TEXT NOT NULL DEFAULT '[]' CHECK(json_type(entries)='array'),
    PRIMARY KEY(workspace,vault), UNIQUE(workspace,name_key), UNIQUE(vault),
    FOREIGN KEY(workspace) REFERENCES private_workspaces(id)
  ) STRICT`,
  `CREATE TABLE private_note_parts (
    workspace TEXT NOT NULL, vault TEXT NOT NULL, generation TEXT NOT NULL,
    position INTEGER NOT NULL CHECK(position>=0), body TEXT NOT NULL,
    PRIMARY KEY(workspace,vault,position),
    FOREIGN KEY(workspace,vault) REFERENCES private_note_heads(workspace,vault)
  ) STRICT`,
  `CREATE TABLE private_note_favorites (
    workspace TEXT NOT NULL, vault TEXT NOT NULL, note TEXT NOT NULL,
    PRIMARY KEY(workspace,vault,note),
    FOREIGN KEY(workspace,vault) REFERENCES private_note_heads(workspace,vault)
  ) STRICT`,
  siteSchema,
  ...uploadSchema,
  ...recordSchema,
];

const invalid=()=>new Error('Incomplete or invalid private note draft.');
function scope({workspaceId,vaultId}:DraftKey) {
  if(![workspaceId,vaultId].every(id=>typeof id==='string' && /^[0-9a-f]{24}$/.test(id))) throw invalid();
  return [workspaceId,vaultId];
}

type Publication=Pick<StudioDraft,'publicSlug'|'publishedAt'|'listedSince'|'previewed'|'previewDeployment'|'draftPreviewRevision'> & {
  live?:{title:string;notes:{id:string;path:string}[];media:{id:string;path?:string;name:string}[];resources:{path:string}[]};
};
export type Stored=NoteDraft & Pick<ExplorerDraft,'resources'|'fileHistory'|'fileTrash'|'order'> &
  {media?:StoredMedia[];publication?:Publication};
function encode(draft:Stored) {
  // Only paths, identifiers and publication state travel with the draft.
  const {revision,updatedAt,notes,settings,editedAt,history,trash,folders,otherPaths}=draft;
  const {resources,fileHistory,fileTrash,order,media}=draft;
  return JSON.stringify({revision,updatedAt,notes,settings,editedAt,history,trash,folders,otherPaths,
    resources,fileHistory,fileTrash,order,media:media?.map(file=>({...describe(file),backend:file.backend,sha256:file.sha256})),
    publication:draft.publication});
}

function date(value:unknown) {
  if(typeof value!=='string') throw invalid();
  const parsed=new Date(value);
  if(!Number.isFinite(parsed.getTime()) || parsed.toISOString()!==value) throw invalid();
  return parsed;
}

function decode(text:string,revision:unknown):Stored {
  try {
    const draft=JSON.parse(text) as Stored;
    if(!Number.isSafeInteger(revision) || draft.revision!==revision || !Array.isArray(draft.notes) ||
      !Array.isArray(draft.otherPaths) || !Array.isArray(draft.settings.included)) throw invalid();
    draft.updatedAt=date(draft.updatedAt);
    const published=draft.publication;
    if(published?.publishedAt) published.publishedAt=date(published.publishedAt);
    if(published?.listedSince) published.listedSince=Object.fromEntries(Object.entries(published.listedSince).map(([id,v])=>[id,date(v)]));
    if(draft.editedAt) draft.editedAt=Object.fromEntries(Object.entries(draft.editedAt).map(([id,v])=>[id,date(v)]));
    for(const entry of [...draft.history??[],...draft.trash??[]]) entry.savedAt=date(entry.savedAt);
    for(const entry of [...draft.fileHistory??[],...draft.fileTrash??[]]) entry.at=date(entry.at);
    return draft;
  } catch { throw invalid(); }
}

// New drafts, edits and offline rehearsals use exactly the same encoding,
// row boundaries, dashboard summaries and private quota accounting.
export async function draftRows(draft:Stored) {
  const body=encode(draft);
  const digest=await checksum(body);
  const parts=split(body);
  const usage:Record<string,number>=Object.create(null);
  for(const {backend,size} of draft.media??[]) usage[backend]=(usage[backend]??0)+size;
  const live=draft.publication?.live;
  const overview=JSON.stringify({notes:draft.notes.map(({id,path})=>({id,path})),editedAt:draft.editedAt,
    siteTitle:live?.title??draft.settings.title,publishedIds:live?.notes.map(n=>n.id)??[],
    trashCount:draft.trash?.length??0,mediaCount:draft.media?.length??0,
    mediaBytes:Object.values(usage).reduce((sum,size)=>sum+size,0)});
  return {digest,parts,overview,usage:JSON.stringify(usage)};
}

export function sqlNotes(db:Database):NoteStore & ResourceStore & ExplorerStore & MediaStore & StudioStore & {
  initialize(key:DraftKey,draft:Omit<Stored,'publication'|'media'>,name:string):Promise<boolean>;
  rename(key:DraftKey,revision:number,name:string):ReturnType<WorkspaceStore['renameVault']>;
} {
  type RecordRead={workspaceId:string;vaultId:string;generation:string;draft:Stored};
  const sites=sqlSites(db);
  const expected=new WeakMap<NoteDraft|ResourceDraft|ExplorerDraft|StudioDraft,RecordRead>();
  function original(key:DraftKey,view:NoteDraft|ResourceDraft|ExplorerDraft|StudioDraft) {
    const record=expected.get(view);
    return record && record.workspaceId===key.workspaceId && record.vaultId===key.vaultId ? record : null;
  }
  const prepare=(sql:string,...args:Value[])=>db.prepare(sql).bind(...args);
  const match='workspace=? AND vault=?';
  const owns=`EXISTS(SELECT 1 FROM private_note_heads WHERE ${match} AND generation=?)`;
  async function commit(key:DraftKey,draft:Stored,options:{previous?:string;purge?:string;name?:string;lease?:Lease;studio?:StudioWrite}) {
    const {previous,purge,name,studio,lease}=options;
    const ids=scope(key);
    const generation=crypto.randomUUID();
    // Every content write expires approval. Only a fresh Studio review can
    // enable it again. Preferences never touch the draft or its generation.
    if(draft.publication || studio) {
      const publication:Publication={publishedAt:null,...draft.publication,previewed:studio?.previewed??false,
        previewDeployment:studio?.previewDeployment??null,draftPreviewRevision:studio?.draftPreviewRevision};
      if(studio?.publicSlug) publication.publicSlug=studio.publicSlug;
      if(studio?.live!==undefined) {
        const {live}=studio;
        publication.publishedAt=studio.publishedAt??null;
        publication.listedSince=studio.listedSince;
        publication.live=live?{title:live.title,notes:live.notes.map(({id,path})=>({id,path})),
          media:live.media.map(({id,name,path})=>({id,name,path})),resources:(live.resources??[]).map(({path})=>({path}))}:undefined;
      }
      draft={...draft,publication};
    }
    const slug=draft.publication?.publicSlug??null;
    const {digest,parts,overview,usage}=await draftRows(draft);
    const nameKey=name?.normalize().toLowerCase()??null;
    const params=[generation,parts.length,digest,draft.updatedAt.toISOString(),overview,name??null,nameKey];
    // A losing compare-and-set must also skip every following statement.
    // Gate them on a fresh generation known only to this batch.
    const head=previous
      ?prepare(`UPDATE private_note_heads SET generation=?,parts=?,checksum=?,updated_at=?,overview=?,
        name=coalesce(?,name),name_key=coalesce(?,name_key),revision=revision+1,public_slug=?,published_at=?,media_usage=?
        WHERE ${match} AND revision=?-1 AND generation=?
        AND NOT EXISTS(SELECT 1 FROM private_note_heads WHERE workspace=? AND vault<>? AND name_key=?)
        AND NOT EXISTS(SELECT 1 FROM private_note_heads WHERE public_slug=? AND NOT (${match}))
        ${lease?activeUpload:''} RETURNING generation`,
        ...params,slug,draft.publication?.publishedAt?.toISOString()??null,usage,
        ...ids,draft.revision,previous,...ids,nameKey,slug,...ids,
        ...(lease?[+lease.expires,lease.owner,lease.token,+lease.expires]:[]))
      :prepare(`INSERT INTO private_note_heads(generation,parts,checksum,updated_at,overview,name,name_key,workspace,vault,revision)
        VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING generation`,...params,...ids,draft.revision);
    const statements=[head,
      prepare(`DELETE FROM private_note_parts WHERE ${match} AND ${owns}`,...ids,...ids,generation),
      ...parts.map((part,i)=>prepare(`INSERT INTO private_note_parts(workspace,vault,generation,position,body)
        SELECT ?,?,?,?,? WHERE ${owns}`,...ids,generation,i,part,...ids,generation)),
    ];
    if(purge) statements.push(prepare(`DELETE FROM private_note_favorites WHERE ${match} AND note=? AND ${owns}`,
      ...ids,purge,...ids,generation));
    if(studio) statements.push(...await siteWrites(db,key,generation,draft.revision-1,studio));
    const results=await db.batch(statements);
    if(results.length!==statements.length || results.some(r=>!r.success)) throw invalid();
    return results[0].results[0]?.generation===generation;
  }
  function partsQuery(key:DraftKey) {
    return prepare(`SELECT h.revision,h.generation,h.parts,h.checksum,p.position,p.body
      FROM private_note_heads h LEFT JOIN private_note_parts p USING(workspace,vault,generation)
      WHERE h.workspace=? AND h.vault=? ORDER BY p.position LIMIT 34`,...scope(key));
  }
  async function unpack(key:DraftKey,{success,results}:Result):Promise<RecordRead|null> {
    if(!success) throw invalid();
    if(!results.length) return null;
    const {revision,generation,parts,checksum:stored}=results[0];
    if(typeof generation!=='string' || results.length!==parts ||
      results.some((row,i)=>row.position!==i || typeof row.body!=='string')) throw invalid();
    const text=results.map(r=>r.body).join('');
    if(await checksum(text)!==stored) throw invalid();
    return {...key,generation,draft:decode(text,revision)};
  }
  async function load(key:DraftKey) {
    return unpack(key,await partsQuery(key).all());
  }
  function preferenceQueries(key:DraftKey) {
    const ids=scope(key);
    return [
      prepare(`SELECT name,library_version,entries FROM private_note_heads WHERE ${match}`,...ids),
      prepare(`SELECT note FROM private_note_favorites WHERE ${match} ORDER BY rowid`,...ids),
    ];
  }
  function preferences(head:Result,favorites:Result) {
    if(!head.success || !favorites.success) throw invalid();
    const row=head.results[0];
    if(!row) return null;
    const favoriteIds=favorites.results.map(({note})=>{
      if(typeof note!=='string') throw invalid();
      return note;
    });
    try {
      return {favoriteIds,library:library.parse({version:row.library_version,entries:JSON.parse(String(row.entries))})};
    } catch { throw invalid(); }
  }
  return {
    ...sites,
    uploads(owner) {
      return sqlUploads(db,owner,this.readMedia);
    },
    async readStudio(key) {
      const record=await load(key);
      if(!record) return null;
      const {revision,notes,resources,settings,media,order,publication,otherPaths}=record.draft;
      if(otherPaths.length) throw invalid();
      const {live,...state}=publication??{live:undefined,previewed:false,publishedAt:null};
      const view={revision,notes,resources,settings,media:media?.map(describe),order,...state};
      expected.set(view,record);
      return view;
    },
    async saveStudio(key,before,write) {
      const record=original(key,before);
      if(!record) return 'conflict';
      const saved=await commit(key,{...record.draft,revision:record.draft.revision+1,updatedAt:write.updatedAt,
        settings:write.settings??record.draft.settings},{previous:record.generation,studio:write});
      if(saved) return 'saved';
      if(write.publicSlug && write.publicSlug!==before.publicSlug && await sites.addressTaken(write.publicSlug)) return 'taken';
      return 'conflict';
    },
    async readMedia(key) {
      const record=await load(key);
      if(!record) return null;
      const {revision,notes,resources,folders,settings,media,otherPaths}=record.draft;
      if(otherPaths.length) throw invalid();
      return {revision,folders,settings,media,live:record.draft.publication?.live,notes:notes.map(({path})=>({path})),
        resources:resources?.map(({path})=>({path}))};
    },
    async attach(key,revision,file,lease) {
      const record=await load(key);
      if(!record || record.draft.revision!==revision || record.draft.otherPaths.length ||
        record.draft.media?.some(f=>f.id===file.id)) return false;
      return commit(key,{...record.draft,media:[...record.draft.media??[],file],updatedAt:new Date(),revision:revision+1},
        {previous:record.generation,lease});
    },
    async detach(key,before,file) {
      const record=await load(key);
      if(!record || record.draft.revision!==before.revision || record.draft.otherPaths.length ||
        record.draft.publication?.live?.media.some(f=>f.id===file.id) ||
        !record.draft.media?.some(f=>f.id===file.id && f.backend===file.backend)) return false;
      return commit(key,{...record.draft,media:record.draft.media.filter(f=>f.id!==file.id),
        settings:withoutAttachment(record.draft.settings,file.id),updatedAt:new Date(),revision:before.revision+1},
        {previous:record.generation});
    },
    async openVault(key) {
      // Fetch preferences once, in the same snapshot as all the content parts.
      const [parts,head,favorites]=await db.batch([partsQuery(key),...preferenceQueries(key)]);
      const record=await unpack(key,parts);
      const prefs=preferences(head,favorites);
      if(!record && !prefs) return null;
      const name=head.results[0]?.name;
      if(!record || !prefs || typeof name!=='string') throw invalid();
      return editorView(key.vaultId,{...record.draft,...prefs,name,publishedAt:null,previewed:false,...record.draft.publication});
    },
    async readTree(key) {
      const record=await load(key);
      if(!record) return null;
      const {otherPaths,media,publication,...content}=record.draft;
      if(otherPaths.length) throw invalid();
      const view={...content,media:media?.map(describe)};
      expected.set(view,record);
      return view;
    },
    async saveTree(key,before,write) {
      const record=original(key,before);
      if(!record || record.draft.otherPaths.length) return false;
      const {media:moved,...content}=write;
      let media=record.draft.media;
      if(moved) {
        if(moved.length!==(media?.length??0) || moved.some((f,i)=>f.id!==media?.[i].id)) return false;
        media=media?.map((file,i)=>({...file,name:moved[i].name,path:moved[i].path??file.path}));
      }
      return commit(key,{...record.draft,...content,media,revision:record.draft.revision+1},{previous:record.generation});
    },
    async initialize(key,draft,name) {
      if(draft.revision!==1 || !name) throw invalid();
      return commit(key,{...draft,publication:undefined,media:undefined},{name});
    },
    async rename(key,revision,name) {
      const record=await load(key);
      if(!record || record.draft.revision!==revision) return 'conflict';
      const saved=await commit(key,{...record.draft,updatedAt:new Date(),revision:revision+1},
        {previous:record.generation,name});
      if(saved) return 'saved';
      const current=await prepare(`SELECT generation FROM private_note_heads WHERE ${match}`,...scope(key)).all();
      if(!current.success) throw invalid();
      return current.results[0]?.generation===record.generation?'duplicate':'conflict';
    },
    async read(key) {
      const record=await load(key);
      if(!record) return null;
      const {resources,fileHistory,fileTrash,order,media,publication,...view}=record.draft;
      view.otherPaths=[...(resources??[]).map(f=>f.path),...(media??[]).map(mediaPath),...view.otherPaths];
      expected.set(view,record);
      return view;
    },
    async save(key,before,write,purge) {
      const record=original(key,before);
      if(!record) return false;
      return commit(key,{...record.draft,...write,revision:record.draft.revision+1},{previous:record.generation,purge});
    },
    async readFiles(key) {
      const record=await load(key);
      if(!record) return null;
      const {revision,settings,resources,fileHistory,fileTrash,folders,notes,otherPaths}=record.draft;
      const view={revision,settings,resources,fileHistory,fileTrash,folders,devices:[],
        otherPaths:[...notes.map(n=>n.path),...(record.draft.media??[]).map(mediaPath),...otherPaths]};
      expected.set(view,record);
      return view;
    },
    async saveFiles(key,before,fields,creation) {
      const record=original(key,before);
      if(!record) return false;
      return commit(key,{...record.draft,...fields,updatedAt:new Date(),...creation,revision:record.draft.revision+1},
        {previous:record.generation});
    },
    async preferences(key) {
      const [head,favorites]=await db.batch(preferenceQueries(key));
      return preferences(head,favorites);
    },
    async favorite(key,id,enabled) {
      const ids=scope(key);
      const member=`SELECT 1 FROM private_note_heads WHERE ${match}
        AND EXISTS(SELECT 1 FROM json_each(overview,'$.notes') WHERE json_extract(value,'$.id')=?)`;
      // A repeated request for the same state succeeds for an active note.
      // Keep a trashed note's star until restore or permanent purge.
      const [active,write]=await db.batch([
        prepare(member,...ids,id),
        prepare(enabled
          ?`INSERT INTO private_note_favorites SELECT ?,?,? WHERE EXISTS(${member})
            ON CONFLICT(workspace,vault,note) DO NOTHING`
          :`DELETE FROM private_note_favorites WHERE ${match} AND note=? AND EXISTS(${member})`,
          ...ids,id,...ids,id),
      ]);
      if(!active.success || !write.success) throw invalid();
      return active.results.length===1;
    },
    async saveLibrary(key,{version,entries}) {
      const result=await prepare(`UPDATE private_note_heads SET library_version=library_version+1,entries=?
        WHERE ${match} AND library_version=? RETURNING library_version`,
        JSON.stringify(entries),...scope(key),version).all();
      if(!result.success) throw invalid();
      return result.results.length?{version:version+1,entries}:null;
    },
  };
}
