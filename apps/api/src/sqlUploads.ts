import type { Backend } from './connections.js';
import type { MediaStore } from './mediaDraft.js';
import type { Database } from './sqlNotes.js';
import { cleanupDelay,leaseMs,type UploadStore } from './uploadStore.js';

export const uploadSchema=[
  `CREATE TABLE private_bucket (
    slot INTEGER PRIMARY KEY CHECK(slot=1), fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64)
  ) STRICT`,
  `CREATE TABLE private_uploads (
    owner TEXT PRIMARY KEY, token TEXT NOT NULL, expires INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE private_removals (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, vault TEXT NOT NULL, file TEXT NOT NULL,
    backend TEXT NOT NULL,retry_at INTEGER NOT NULL,
    FOREIGN KEY(workspace,vault) REFERENCES private_note_heads(workspace,vault)
  ) STRICT`,
  'CREATE INDEX private_removals_due ON private_removals(retry_at)',
];

const now="CAST(unixepoch('subsec')*1000 AS INTEGER)";
export const activeUpload=`AND ${now}<? AND EXISTS(
  SELECT 1 FROM private_uploads u JOIN private_workspaces w ON u.owner=w.owner
  WHERE w.id=private_note_heads.workspace AND u.owner=? AND u.token=? AND u.expires>=?)`;

export function sqlUploads(db:Database,owner:string,read:MediaStore['readMedia']):UploadStore {
  const invalid=()=>Error('Private upload store unavailable.');
  async function query(sql:string,...args:(number|string)[]) {
    const result=await db.prepare(sql).bind(...args).all();
    if(!result.success) throw invalid();
    return result.results;
  }
  function lease(row:Record<string,unknown>|undefined) {
    if(!row) return;
    if(typeof row.token!=='string' || typeof row.expires!=='number') throw invalid();
    return {owner,token:row.token,expires:new Date(row.expires)};
  }
  return {
    async acquire() {
      const [row]=await query(`INSERT INTO private_uploads(owner,token,expires) VALUES(?,?,${now}+?)
        ON CONFLICT(owner) DO UPDATE SET token=excluded.token,expires=excluded.expires
        WHERE expires<=${now} RETURNING token,expires`,owner,crypto.randomUUID(),leaseMs);
      return lease(row);
    },
    async renew(token) {
      const [row]=await query(`UPDATE private_uploads SET expires=${now}+?
        WHERE owner=? AND token=? AND expires>${now} RETURNING token,expires`,leaseMs,owner,token);
      return lease(row);
    },
    async release(token) {
      await query('DELETE FROM private_uploads WHERE owner=? AND token=?',owner,token);
    },
    async totals() {
      const rows=await query(`SELECT usage.key AS backend,sum(usage.value) AS bytes
        FROM private_workspaces w JOIN private_note_heads h ON w.id=h.workspace,json_each(h.media_usage) usage
        WHERE w.owner=? GROUP BY usage.key`,owner);
      const byStore=new Map<Backend,number>();
      let bytes=0;
      for(const row of rows) {
        if(typeof row.backend!=='string' || typeof row.bytes!=='number' ||
          row.bytes<0 || !Number.isSafeInteger(row.bytes+bytes)) throw invalid();
        byStore.set(row.backend as Backend,row.bytes);
        bytes+=row.bytes;
      }
      return {bytes,byStore};
    },
    async track({workspaceId,vaultId},fileId,backend) {
      const id=crypto.randomUUID();
      const rows=await query(`INSERT INTO private_removals(id,workspace,vault,file,backend,retry_at)
        SELECT ?,w.id,h.vault,?,?,${now}+? FROM private_note_heads h JOIN private_workspaces w ON w.id=h.workspace
        WHERE w.owner=? AND w.id=? AND h.vault=? RETURNING id`,id,fileId,backend,cleanupDelay,owner,workspaceId,vaultId);
      if(!rows.length) throw Error('Unknown attachment vault.');
      return id;
    },
    async claim() {
      const [job]=await query(`UPDATE private_removals SET retry_at=${now}+?
        WHERE id=(SELECT r.id FROM private_removals r JOIN private_workspaces w ON w.id=r.workspace
          WHERE w.owner=? AND r.retry_at<=${now} ORDER BY r.retry_at LIMIT 1)
        RETURNING id,workspace,vault,file,backend`,leaseMs,owner);
      if(!job) return null;
      const {id,workspace,vault,file,backend}=job;
      if(typeof id!=='string' || typeof workspace!=='string' || typeof vault!=='string' ||
        typeof file!=='string' || typeof backend!=='string') throw invalid();
      const draft=await read({workspaceId:workspace,vaultId:vault});
      if(!draft) throw invalid();
      const linked=!!(draft.media?.some(f=>f.id===file) || draft.live?.media.some(f=>f.id===file));
      return {id,vaultId:vault,fileId:file,backend:backend as Backend,linked};
    },
    async acknowledge(id) {
      await query(`DELETE FROM private_removals WHERE id=? AND workspace IN
        (SELECT id FROM private_workspaces WHERE owner=?)`,id,owner);
    },
  };
}
