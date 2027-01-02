import { z } from 'zod';
import { checksum,split } from './sqlChunks.js';
import type { Database } from './sqlNotes.js';
import type { DraftKey } from './noteDraft.js';
import type { Site } from './vaults.js';
import { historyCutoff,historyLimit,type StudioStore,type StudioWrite } from './studioDraft.js';

// Revision zero is the current public copy. A replacement moves its rows to
// the outgoing vault revision and installs the new copy in the same batch.
export const siteSchema=`CREATE TABLE private_site_parts (
  workspace TEXT NOT NULL, vault TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=0),
  position INTEGER NOT NULL CHECK(position>=0), parts INTEGER NOT NULL CHECK(parts BETWEEN 1 AND 33),
  published_at TEXT NOT NULL, archived_at TEXT, title TEXT NOT NULL, notes INTEGER NOT NULL, media INTEGER NOT NULL,
  checksum TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(workspace,vault,revision,position),
  FOREIGN KEY(workspace,vault) REFERENCES private_note_heads(workspace,vault)
) STRICT`;

const match='workspace=? AND vault=?';
const owned=`EXISTS(SELECT 1 FROM private_note_heads WHERE ${match} AND generation=?)`;
const invalid=()=>Error('Incomplete or invalid site snapshot.');
const summary=z.object({revision:z.int().positive(),publishedAt:z.iso.datetime().transform(value=>new Date(value)),
  title:z.string(),notes:z.int().nonnegative(),media:z.int().nonnegative()});

export async function siteWrites(db:Database,key:DraftKey,generation:string,revision:number,write:StudioWrite) {
  const {live,updatedAt}=write;
  if(live===undefined) return [];
  const ids=[key.workspaceId,key.vaultId];
  const now=updatedAt.toISOString();
  const statements=[
    db.prepare(`UPDATE private_site_parts SET revision=?,archived_at=? WHERE ${match} AND revision=0 AND ${owned}`)
      .bind(revision,now,...ids,...ids,generation),
    db.prepare(`DELETE FROM private_site_parts WHERE ${match} AND revision>0 AND ${owned}
      AND (archived_at<=? OR revision NOT IN (SELECT revision FROM private_site_parts
        WHERE ${match} AND revision>0 AND position=0 ORDER BY revision DESC LIMIT ${historyLimit}))`)
      .bind(...ids,...ids,generation,historyCutoff().toISOString(),...ids),
  ];
  if(live) {
    const body=JSON.stringify(live),digest=await checksum(body),parts=split(body);
    for(const [i,part] of parts.entries()) statements.push(db.prepare(`INSERT INTO private_site_parts
      (workspace,vault,revision,position,parts,published_at,title,notes,media,checksum,body)
      SELECT ?,?,0,?,?,?,?,?,?,?,? WHERE ${owned}`).bind(...ids,i,parts.length,now,live.title,live.notes.length,
        live.media?.length??0,digest,part,...ids,generation));
  }
  return statements;
}

export function sqlSites(db:Database):Pick<StudioStore,'addressTaken'|'history'|'archived'|'live'> {
  async function read(key:DraftKey,revision:number) {
    const {success,results}=await db.prepare(`SELECT position,parts,checksum,body FROM private_site_parts
      WHERE ${match} AND revision=? AND (revision=0 OR archived_at>?) ORDER BY position LIMIT 34`)
      .bind(key.workspaceId,key.vaultId,revision,historyCutoff().toISOString()).all();
    if(!success) throw invalid();
    if(!results.length) return null;
    const {parts,checksum:stored}=results[0];
    if(parts!==results.length || results.some((r,i)=>r.position!==i || r.parts!==parts ||
      r.checksum!==stored || typeof r.body!=='string')) throw invalid();
    const body=results.map(r=>r.body).join('');
    if(await checksum(body)!==stored) throw invalid();
    return JSON.parse(body) as Site;
  }
  return {
    async addressTaken(slug) {
      const result=await db.prepare('SELECT 1 FROM private_note_heads WHERE public_slug=?').bind(slug).all();
      if(!result.success) throw invalid();
      return !!result.results.length;
    },
    async history(key) {
      const {success,results}=await db.prepare(`SELECT revision,published_at AS publishedAt,title,notes,media
        FROM private_site_parts WHERE ${match} AND revision>0 AND position=0 AND archived_at>?
        ORDER BY revision DESC LIMIT ${historyLimit}`).bind(key.workspaceId,key.vaultId,historyCutoff().toISOString()).all();
      if(!success) throw invalid();
      return summary.array().parse(results);
    },
    live:key=>read(key,0),
    async archived(key,revision) {
      return revision>0?read(key,revision):null;
    },
  };
}
