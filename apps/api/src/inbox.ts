import { json,Router,type RequestHandler } from 'express';
import type { WorkspaceStore } from './catalog.js';
import { changeInbox } from './feedInbox.js';
import { loadFeed } from './feedSource.js';

export function inboxRouter(limit:RequestHandler,load=loadFeed) {
  const router=Router();
  router.get('/',async (_req,res)=>{
    const workspace:WorkspaceStore=res.locals.workspaceStore;
    res.json(await workspace.inbox.read());
  });
  router.patch('/',json({limit:'4kb'}),(req,res,next)=>{
    if(['add','refresh'].includes(req.body?.action)) return limit(req,res,next);
    next();
  },async (req,res)=>{
    const workspace:WorkspaceStore=res.locals.workspaceStore;
    const {status,body}=await changeInbox(workspace.inbox,req.body,load);
    res.status(status).json(body);
  });
  return router;
}
