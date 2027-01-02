import { json,Router } from 'express';
import { objectId } from './auth.js';
import type { WorkspaceStore } from './catalog.js';
import { changePreset,type PresetStore } from './workspaceRecords.js';

export function presetRouter() {
  const router=Router({mergeParams:true});
  router.use((req,res,next)=>{
    const id=objectId(String(req.params.id));
    if(!id) return res.status(404).json({error:'Vault not found.'});
    const workspace:WorkspaceStore=res.locals.workspaceStore;
    res.locals.presets=workspace.presets(String(id));
    next();
  });
  router.get('/',async (_req,res)=>{
    const store:PresetStore=res.locals.presets;
    const saved=await store.read();
    if(!saved) return res.status(404).json({error:'Vault not found.'});
    res.json(saved);
  });
  router.post('/',json({limit:'2kb'}),async (req,res)=>{
    const result=await changePreset(res.locals.presets,req.body);
    res.status(result.status).json(result.body);
  });
  return router;
}
