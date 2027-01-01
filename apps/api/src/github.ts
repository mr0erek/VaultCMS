import { createPrivateKey,sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { readConfig } from './config.js';
import { checkPaths, contentBranch, ContentError, contentLimit, documents, type ContentRepository } from './content.js';

type Config=NonNullable<ReturnType<typeof readConfig>['github']>;
const oid=z.string().regex(/^[a-f0-9]{40}$/);
const tree=z.object({truncated:z.literal(false),tree:z.array(z.object({
  type:z.string(),mode:z.string(),path:z.string(),sha:oid,size:z.number().int().nonnegative().optional(),
}))});
const unavailable=()=>new ContentError('Could not verify GitHub. Check the private repository, branch, App permissions and rate limits.',502);
const conflict=()=>new ContentError('The GitHub branch changed or the write was not confirmed. Compare again before retrying.');
const encode=(value:object)=>Buffer.from(JSON.stringify(value)).toString('base64url');
const mutation=`mutation Save($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input:$input) { commit { oid } }
}`;

export async function githubContent(config:Config,send:typeof fetch=fetch):Promise<ContentRepository> {
  const key=await readFile(config.keyFile).then(pem=>createPrivateKey(pem)).catch(()=>{
    throw Error('Cannot load the GitHub App key.');
  });
  if(key.asymmetricKeyType!=='rsa') throw Error('Use an RSA GitHub App key.');
  const {root,call,head,read}=githubReader(config,true,send);
  async function session<T>(contents:'read'|'write',task:(token:string)=>Promise<T>) {
    const now=Math.floor(Date.now()/1000);
    const payload=encode({alg:'RS256',typ:'JWT'})+'.'+encode({iat:now-60,exp:now+480,iss:config.app});
    const jwt=payload+'.'+sign('RSA-SHA256',Buffer.from(payload),key).toString('base64url');
    const {token}=z.object({token:z.string().min(1)}).parse(await call(jwt,`/app/installations/${config.installation}/access_tokens`,
      {repository_ids:[config.repositoryId],permissions:{contents}}));
    try {
      const repo=z.object({id:z.literal(config.repositoryId),full_name:z.string(),private:z.literal(true),
        visibility:z.literal('private'),fork:z.literal(false),archived:z.literal(false),disabled:z.literal(false),
        default_branch:z.string()}).safeParse(await call(token,root));
      if(!repo.success || repo.data.full_name.toLowerCase()!==config.repository.toLowerCase() ||
        repo.data.default_branch===contentBranch)
        throw new ContentError('Use the pinned private, non-fork repository with a separate default branch.');
      return await task(token);
    } finally {
      // Installation tokens expire even when best-effort early revocation fails.
      await call(token,'/installation/token',undefined,'DELETE').catch(()=>{});
    }
  }
  return {
    vaultId:config.vaultId,name:config.repository,identity:`${config.repositoryId}:${config.repository}`,
    read:()=>session('read',read),
    commit:(base,files,validate)=>session('write',async token=>{
      const current=await head(token);
      if(current.head!==base.head || current.ref!==base.ref) throw conflict();
      const additions=documents(files).map(f=>({path:'content/'+f.path,contents:Buffer.from(f.text).toString('base64')}));
      await validate();
      const reply=await call(token,'/graphql',{query:mutation,variables:{input:{
        branch:{id:base.ref},expectedHeadOid:base.head,fileChanges:{additions},
        message:{headline:'Update reviewed VaultCMS documents'},
      }}}).catch(()=>{throw conflict();});
      const saved=oid.safeParse(reply?.data?.createCommitOnBranch?.commit?.oid);
      if(reply?.errors || !saved.success) throw conflict();
      return saved.data;
    }),
  };
}

// Actions passes its own read-only job token. It never needs the App's key.
export function githubReader(config:Pick<Config,'repository'|'repositoryId'>,isPrivate:boolean,send:typeof fetch=fetch) {
  const root='/repos/'+config.repository;
  async function call(token:string,path:string,body?:object,method=body?'POST':'GET') {
    const response=await send('https://api.github.com'+path,{
      method,redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','Content-Type':'application/json',
        'X-GitHub-Api-Version':'2022-11-28','User-Agent':'VaultCMS'},
      ...(body && {body:JSON.stringify(body)}),
    });
    if(!response.ok) throw unavailable();
    if(method==='DELETE') return;
    const chunks:Buffer[]=[];
    let bytes=0;
    for await(const chunk of response.body!) {
      bytes+=chunk.byteLength;
      if(bytes>8*1024**2) throw unavailable();
      chunks.push(Buffer.from(chunk));
    }
    return JSON.parse(Buffer.concat(chunks).toString());
  }
  async function head(token:string) {
    const info=z.object({ref:z.literal('refs/heads/'+contentBranch),node_id:z.string().min(1),
      object:z.object({type:z.literal('commit'),sha:oid})}).parse(await call(token,root+'/git/ref/heads/'+contentBranch));
    return {head:info.object.sha,ref:info.node_id};
  }
  async function read(token:string) {
    const base=await head(token);
    const commit=z.object({sha:z.literal(base.head),tree:z.object({sha:oid})})
      .parse(await call(token,root+'/git/commits/'+base.head));
    const top=tree.parse(await call(token,root+'/git/trees/'+commit.tree.sha));
    const folders=top.tree.filter(f=>f.path.toLowerCase()==='content');
    if(folders.length>1) throw unavailable();
    const [folder]=folders;
    if(!folder) return {...base,files:[]};
    if(folder.type!=='tree' || folder.mode!=='040000' || folder.path!=='content') throw unavailable();
    const entries=tree.parse(await call(token,root+'/git/trees/'+folder.sha+'?recursive=1')).tree;
    const files=entries.filter(f=>f.type!=='tree');
    checkPaths(files.map(f=>f.path));
    if(files.some(f=>f.type!=='blob' || f.mode!=='100644' || f.size===undefined) ||
      files.reduce((n,f)=>n+f.size!,0)>contentLimit) throw unavailable();
    const result=[];
    // Only validated object IDs enter the query. Read a single immutable tree
    // in batches, without downloading repository archives, history or media.
    for(let i=0;i<files.length;i+=30) {
      const batch=files.slice(i,i+30);
      const fields=batch.map((f,j)=>`f${j}:object(oid:"${f.sha}"){... on Blob{oid text isBinary isTruncated}}`).join('\n');
      const [owner,name]=config.repository.split('/');
      const reply=await call(token,'/graphql',{query:`query Files($owner:String!,$name:String!){
        repository(owner:$owner,name:$name){databaseId isPrivate ${fields}}}`,variables:{owner,name}});
      const repo=reply?.data?.repository;
      if(reply?.errors || repo?.databaseId!==config.repositoryId || repo.isPrivate!==isPrivate) throw unavailable();
      for(const [j,file] of batch.entries()) {
        const blob=z.object({oid:z.literal(file.sha),text:z.string(),isBinary:z.literal(false),isTruncated:z.literal(false)})
          .parse(repo['f'+j]);
        if(Buffer.byteLength(blob.text)!==file.size) throw unavailable();
        result.push({path:file.path,text:blob.text});
      }
    }
    return {...base,files:documents(result)};
  }
  return {root,call,head,read};
}
