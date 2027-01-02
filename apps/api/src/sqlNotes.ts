import type { DraftKey, NoteDraft, NoteStore } from './noteDraft.js';

// Compatibility adapter for an isolated private database. No runtime setting
// selects this store yet. Never install these tables in the public reader.
type Value=string|number;
type Result={success:boolean;results:Record<string,unknown>[]};
interface Statement {
  bind(...values:Value[]):Statement;
  all():Promise<Result>;
}
interface Database {
  prepare(sql:string):Statement;
  // D1 batch and the SQLite harness both execute all statements atomically.
  batch(statements:Statement[]):Promise<Result[]>;
}

export const draftSchema=[
  `CREATE TABLE private_note_heads (
    workspace TEXT NOT NULL, vault TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
    generation TEXT NOT NULL, parts INTEGER NOT NULL CHECK(parts BETWEEN 1 AND 33),
    checksum TEXT NOT NULL, note_ids TEXT NOT NULL CHECK(json_type(note_ids)='array'),
    library_version INTEGER NOT NULL DEFAULT 0 CHECK(library_version>=0),
    entries TEXT NOT NULL DEFAULT '[]' CHECK(json_type(entries)='array'),
    PRIMARY KEY(workspace,vault)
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
];

const invalid=()=>new Error('Incomplete or invalid private note draft.');
function scope({workspaceId,vaultId}:DraftKey) {
  if(![workspaceId,vaultId].every(id=>typeof id==='string' && /^[0-9a-f]{24}$/.test(id))) throw invalid();
  return [workspaceId,vaultId];
}

async function checksum(text:string) {
  const bytes=new TextEncoder().encode(text);
  if(bytes.length>16*1024**2) throw invalid();
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}

function encode(draft:NoteDraft) {
  // Only the private Markdown projection travels. Keep unrelated application
  // state, including grants, live content and pending reviews, out of SQL.
  const {revision,updatedAt,notes,settings,editedAt,history,trash,folders,otherPaths}=draft;
  return JSON.stringify({revision,updatedAt,notes,settings,editedAt,history,trash,folders,otherPaths});
}

function date(value:unknown) {
  if(typeof value!=='string') throw invalid();
  const parsed=new Date(value);
  if(!Number.isFinite(parsed.getTime()) || parsed.toISOString()!==value) throw invalid();
  return parsed;
}

function decode(text:string,revision:unknown):NoteDraft {
  try {
    const draft=JSON.parse(text) as NoteDraft;
    if(!Number.isSafeInteger(revision) || draft.revision!==revision || !Array.isArray(draft.notes) ||
      !Array.isArray(draft.otherPaths) || !Array.isArray(draft.settings.included)) throw invalid();
    draft.updatedAt=date(draft.updatedAt);
    if(draft.editedAt) draft.editedAt=Object.fromEntries(Object.entries(draft.editedAt).map(([id,v])=>[id,date(v)]));
    for(const entry of [...draft.history??[],...draft.trash??[]]) entry.savedAt=date(entry.savedAt);
    return draft;
  } catch { throw invalid(); }
}

// At most three UTF-8 bytes per UTF-16 code unit. Keep every row below
// D1's 2 MB limit without splitting a supplementary character across rows.
function split(text:string) {
  const parts=[];
  for(let start=0;start<text.length;) {
    let end=Math.min(text.length,start+512*1024);
    if(/[\ud800-\udbff]/.test(text[end-1])) end--;
    parts.push(text.slice(start,end));
    start=end;
  }
  return parts;
}

export function sqlNotes(db:Database):NoteStore & {
  initialize(key:DraftKey,draft:NoteDraft):Promise<boolean>;
} {
  const expected=new WeakMap<NoteDraft,{workspaceId:string;vaultId:string;generation:string}>();
  const prepare=(sql:string,...args:Value[])=>db.prepare(sql).bind(...args);
  const match='workspace=? AND vault=?';
  const owns=`EXISTS(SELECT 1 FROM private_note_heads WHERE ${match} AND generation=?)`;
  async function commit(key:DraftKey,draft:NoteDraft,previous?:string,purge?:string) {
    const ids=scope(key);
    const generation=crypto.randomUUID();
    const body=encode(draft);
    const digest=await checksum(body);
    const parts=split(body);
    // Keep a bounded note ID list in the same transaction. A star can check
    // current membership without loading or rewriting multi-row note history.
    const params=[generation,parts.length,digest,JSON.stringify(draft.notes.map(n=>n.id)),...ids,draft.revision];
    // A losing compare-and-set must also skip every following statement.
    // Gate them on a fresh generation known only to this batch.
    const head=previous
      ?prepare(`UPDATE private_note_heads SET generation=?,parts=?,checksum=?,note_ids=?,revision=revision+1
        WHERE ${match} AND revision=?-1 AND generation=? RETURNING generation`,...params,previous)
      :prepare(`INSERT INTO private_note_heads(generation,parts,checksum,note_ids,workspace,vault,revision)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace,vault) DO NOTHING RETURNING generation`,...params);
    const statements=[head,
      prepare(`DELETE FROM private_note_parts WHERE ${match} AND ${owns}`,...ids,...ids,generation),
      ...parts.map((part,i)=>prepare(`INSERT INTO private_note_parts(workspace,vault,generation,position,body)
        SELECT ?,?,?,?,? WHERE ${owns}`,...ids,generation,i,part,...ids,generation)),
    ];
    if(purge) statements.push(prepare(`DELETE FROM private_note_favorites WHERE ${match} AND note=? AND ${owns}`,
      ...ids,purge,...ids,generation));
    const results=await db.batch(statements);
    if(results.length!==statements.length || results.some(r=>!r.success)) throw invalid();
    return results[0].results[0]?.generation===generation;
  }
  return {
    async initialize(key,draft) {
      if(draft.revision!==1) throw invalid();
      return commit(key,draft);
    },
    async read(key) {
      // One query gives a consistent head and body even during a replacement.
      const {success,results}=await prepare(`SELECT h.revision,h.generation,h.parts,h.checksum,p.position,p.body
        FROM private_note_heads h LEFT JOIN private_note_parts p USING(workspace,vault,generation)
        WHERE h.workspace=? AND h.vault=? ORDER BY p.position LIMIT 34`,...scope(key)).all();
      if(!success) throw invalid();
      if(!results.length) return null;
      const {revision,generation,parts,checksum:stored}=results[0];
      if(typeof generation!=='string' || results.length!==parts ||
        results.some((row,i)=>row.position!==i || typeof row.body!=='string')) throw invalid();
      const text=results.map(r=>r.body).join('');
      if(await checksum(text)!==stored) throw invalid();
      const draft=decode(text,revision);
      expected.set(draft,{...key,generation});
      return draft;
    },
    async save(key,before,write,purge) {
      const read=expected.get(before);
      if(!read || read.workspaceId!==key.workspaceId || read.vaultId!==key.vaultId) return false;
      return commit(key,{...before,...write,revision:before.revision+1},read.generation,purge);
    },
    async preferences(key) {
      const ids=scope(key);
      const [library,favorites]=await db.batch([
        prepare(`SELECT library_version,entries FROM private_note_heads WHERE ${match}`,...ids),
        prepare(`SELECT note FROM private_note_favorites WHERE ${match} ORDER BY rowid`,...ids),
      ]);
      if(!library.success || !favorites.success) throw invalid();
      const row=library.results[0];
      if(!row) return null;
      if(typeof row.library_version!=='number' || typeof row.entries!=='string') throw invalid();
      const favoriteIds=favorites.results.map(({note})=>{
        if(typeof note!=='string') throw invalid();
        return note;
      });
      return {favoriteIds,library:{version:row.library_version,entries:JSON.parse(row.entries)}};
    },
    async favorite(key,id,enabled) {
      const ids=scope(key);
      const member=`SELECT 1 FROM private_note_heads WHERE ${match}
        AND EXISTS(SELECT 1 FROM json_each(note_ids) WHERE value=?)`;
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
