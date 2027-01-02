import type { WorkspaceStore } from './catalog.js';
import { changeTree,explorerMutation,type ExplorerStore } from './explorerDraft.js';
import { changeNote,noteMutation,type NoteStore } from './noteDraft.js';
import { replaceResources,resourceMutation,type ResourceStore } from './resourceDraft.js';
import { studio,type StudioStore } from './studioDraft.js';

// HTTP adapters supply the authorized workspace and validated vault id.
// Only strict command schemas can select a content or publication operation.
export function vaultCommands(notes:NoteStore,files:ResourceStore,tree:ExplorerStore,sites:StudioStore,countLimit:number) {
  const review=studio(sites);
  return {
    preview:review.preview,
    async change(workspace:WorkspaceStore,vaultId:string,body:unknown) {
      const key={workspaceId:workspace.id,vaultId};
      const input=body as {action?:unknown;resources?:unknown}|null;
      const schema=input?.action==='organize' || input?.action==='import'?explorerMutation:
        input?.resources!==undefined?resourceMutation:noteMutation;
      const parsed=schema.safeParse(body);
      if(!parsed.success) return review.change(workspace,vaultId,body,countLimit);
      const change=parsed.data;
      const result=change.action==='organize' || change.action==='import'?await changeTree(tree,key,change):
        'resources' in change?await replaceResources(files,notes,key,change):await changeNote(notes,key,change);
      return {status:result.status,body:'error' in result?{error:result.error}:result.body};
    },
  };
}
