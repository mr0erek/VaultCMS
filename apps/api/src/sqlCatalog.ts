import { z } from 'zod';
import type { Catalog, VaultItem } from './catalog.js';
import { sqlNotes, type Database } from './sqlNotes.js';
import { sqlInbox } from './sqlInbox.js';
import { sqlPresets,sqlReleases } from './sqlRecords.js';

const identifier=z.string().regex(/^[0-9a-f]{24}$/);
const newId=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,'0')).join('');
const workspace=z.strictObject({id:identifier,name:z.string()});
const timestamp=z.iso.datetime().transform(text=>new Date(text));
const summary=z.object({id:identifier,name:z.string(),updatedAt:timestamp,revision:z.int().positive(),
  count:z.int().nonnegative(),mediaBytes:z.int().nonnegative(),publishedAt:timestamp.nullable()});
const detail=z.strictObject({
  notes:z.array(z.strictObject({id:z.uuid(),path:z.string()})).max(300),
  editedAt:z.record(z.uuid(),timestamp).optional(),siteTitle:z.string(),trashCount:z.int().nonnegative(),
  mediaCount:z.int().nonnegative(),mediaBytes:z.int().nonnegative(),publishedIds:z.array(z.uuid()).max(300),
});

// Private compatibility tests only.
export function sqlCatalog(db:Database):Catalog {
  const drafts=sqlNotes(db);
  async function query(sql:string,...params:string[]) {
    const result=await db.prepare(sql).bind(...params).all();
    if(!result.success) throw Error('Private catalog unavailable.');
    return result.results;
  }
  return {
    async ensurePersonal(owner) {
      await query(`INSERT INTO private_workspaces(id,owner,name,name_key)
        SELECT ?,?,'Personal','personal' WHERE NOT EXISTS(SELECT 1 FROM private_workspaces WHERE owner=?)
        ON CONFLICT(owner,name_key) DO NOTHING`,newId(),identifier.parse(owner),owner);
    },
    async list(owner) {
      return workspace.array().parse(await query(`SELECT id,name FROM private_workspaces
        WHERE owner=? ORDER BY name_key`,identifier.parse(owner)));
    },
    async create(owner,name) {
      const id=newId();
      const rows=await query(`INSERT INTO private_workspaces(id,owner,name,name_key) VALUES(?,?,?,?)
        ON CONFLICT(owner,name_key) DO NOTHING RETURNING id`,id,identifier.parse(owner),name,name.toLowerCase());
      return rows.length?{id,name}:null;
    },
    async open(owner,id) {
      const found=await query('SELECT id FROM private_workspaces WHERE owner=? AND id=?',
        identifier.parse(owner),identifier.parse(id));
      if(!found.length) return null;
      return {
        id,
        inbox:sqlInbox(db,owner,id),
        releases:sqlReleases(db,id,newId),
        presets:vaultId=>sqlPresets(db,drafts,id,identifier.parse(vaultId)),
        async listVaults(overview) {
          // No note text, file history or saved queries are needed to list a workspace.
          const extra=overview?`,h.overview,(SELECT json_group_array(note) FROM private_note_favorites f
            WHERE f.workspace=h.workspace AND f.vault=h.vault) AS favorites`:'';
          const rows=await query(`SELECT vault AS id,name,updated_at AS updatedAt,revision,public_slug,published_at AS publishedAt,
            json_extract(overview,'$.mediaBytes') AS mediaBytes,json_array_length(overview,'$.notes') AS count${extra} FROM private_note_heads h
            WHERE workspace=? ORDER BY updated_at DESC`,id);
          return rows.map(row=>{
            const item:VaultItem=summary.parse(row);
            if(typeof row.public_slug==='string') item.publicSlug=row.public_slug;
            if(!overview) return item;
            const data=detail.parse(JSON.parse(String(row.overview)));
            const favoriteIds=z.array(z.uuid()).parse(JSON.parse(String(row.favorites)));
            return {...item,...data,favoriteIds};
          });
        },
        async createVault({name,nameKey,...draft}) {
          const vaultId=newId();
          const created=await drafts.initialize({workspaceId:id,vaultId},{...draft,otherPaths:[]},name);
          return created?vaultId:null;
        },
        renameVault(vaultId,revision,name) {
          return drafts.rename({workspaceId:id,vaultId},revision,name);
        },
      };
    },
  };
}
