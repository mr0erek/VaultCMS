import { z } from 'zod';
import { releaseManifest } from '../../release-manifest.mjs';
import { settings } from './vaultSchema.js';
import type { Database } from './sqlNotes.js';
import { releaseHistoryLimit,type PresetStore,type ReleaseStore } from './workspaceRecords.js';
import type { StudioStore } from './studioDraft.js';

export const recordSchema=[
  `CREATE TABLE private_releases (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES private_workspaces(id),
    label TEXT NOT NULL, created_at TEXT NOT NULL, fingerprint TEXT NOT NULL,
    version INTEGER NOT NULL CHECK(version=1), counts TEXT NOT NULL, UNIQUE(workspace,fingerprint)
  ) STRICT`,
  'CREATE INDEX private_release_history ON private_releases(workspace,created_at DESC,id DESC)',
  `CREATE TABLE private_presets (
    workspace TEXT NOT NULL, vault TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
    entries TEXT NOT NULL CHECK(json_type(entries)='array' AND json_array_length(entries)<=10),
    PRIMARY KEY(workspace,vault), FOREIGN KEY(workspace,vault) REFERENCES private_note_heads(workspace,vault)
  ) STRICT`,
];

const date=z.iso.datetime().transform(v=>new Date(v));
const entries=z.array(z.strictObject({id:z.uuid(),name:z.string().min(1).max(60),savedAt:date,settings})).max(10);
const release=z.object({id:z.string().regex(/^[a-f0-9]{24}$/),label:z.string().min(1).max(80),created_at:date});
export function releaseEntry(row:Record<string,unknown>) {
  const {id,label,created_at}=release.parse(row);
  const {fingerprint,version,counts}=row;
  return {id,label,createdAt:created_at,...releaseManifest.parse({fingerprint,version,counts:JSON.parse(String(counts))})};
}
const invalid=()=>Error('Private workspace records unavailable.');
export function sqlReleases(db:Database,workspace:string,newId:()=>string):ReleaseStore {
  return {
    async list(limit) {
      const result=await db.prepare(`SELECT * FROM private_releases WHERE workspace=?
        ORDER BY created_at DESC,id DESC LIMIT ?`).bind(workspace,z.int().positive().max(releaseHistoryLimit).parse(limit)).all();
      if(!result.success) throw invalid();
      return result.results.map(releaseEntry);
    },
    async record(label,{fingerprint,version,counts}) {
      const [write,read]=await db.batch([
        db.prepare(`INSERT INTO private_releases(id,workspace,label,created_at,fingerprint,version,counts)
          VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace,fingerprint) DO NOTHING`)
          .bind(newId(),workspace,label,new Date().toISOString(),fingerprint,version,JSON.stringify(counts)),
        db.prepare('SELECT * FROM private_releases WHERE workspace=? AND fingerprint=?').bind(workspace,fingerprint),
      ]);
      if(!write.success || !read.success || read.results.length!==1) throw invalid();
      return releaseEntry(read.results[0]);
    },
  };
}

export function sqlPresets(db:Database,drafts:StudioStore,workspaceId:string,vaultId:string):PresetStore {
  return {
    async read() {
      const result=await db.prepare(`SELECT p.version,p.entries FROM private_note_heads h
        LEFT JOIN private_presets p USING(workspace,vault) WHERE h.workspace=? AND h.vault=?`)
        .bind(workspaceId,vaultId).all();
      if(!result.success) throw invalid();
      const row=result.results[0];
      if(!row) return null;
      if(row.version===null) return {version:0,entries:[]};
      return {version:z.int().positive().parse(row.version),entries:entries.parse(JSON.parse(String(row.entries)))};
    },
    async capture(revision) {
      const draft=await drafts.readStudio({workspaceId,vaultId});
      return draft?.revision===revision?draft.settings:null;
    },
    async save(previous,items,revision) {
      const body=JSON.stringify(items);
      const ids=[workspaceId,vaultId];
      const condition=`SELECT 1 FROM private_note_heads WHERE workspace=? AND vault=? AND (? IS NULL OR revision=?)`;
      const result=await (previous===0
        ?db.prepare(`INSERT INTO private_presets(workspace,vault,version,entries)
          SELECT ?,?,1,? WHERE EXISTS(${condition}) ON CONFLICT(workspace,vault) DO NOTHING RETURNING version`)
          .bind(...ids,body,...ids,revision??null,revision??null)
        :db.prepare(`UPDATE private_presets SET version=version+1,entries=? WHERE workspace=? AND vault=?
          AND version=? AND EXISTS(${condition}) RETURNING version`)
          .bind(body,...ids,previous,...ids,revision??null,revision??null)).all();
      if(!result.success) throw invalid();
      return result.results.length===1;
    },
  };
}
