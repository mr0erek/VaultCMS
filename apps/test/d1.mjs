import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { cloudflareD1 } from '../api/dist/cloudflare.js';
import reader from '../api/dist/d1Reader.js';

export const origin='https://reader.example.workers.dev';
export const slug='research';

// Exercise the actual adapter's parameterized statements with SQLite or
// local workerd. Never consult the environment or forward requests.
export function simulatedD1(execute) {
  const settings={origin,slug,account:'a'.repeat(32),database:randomUUID(),token:randomUUID(),vaultId:'b'.repeat(24)};
  const requests=[];
  const provider=cloudflareD1(settings,async(url,init)=>{
    assert.equal(url,`https://api.cloudflare.com/client/v4/accounts/${settings.account}/d1/database/${settings.database}/query`);
    assert.equal(init.redirect,'error');
    assert.equal(init.method,'POST');
    assert.equal(init.headers.Authorization,'Bearer '+settings.token);
    const {sql,params}=JSON.parse(init.body);
    requests.push({sql,params});
    const results=await execute(sql,params);
    return Response.json({success:true,result:[{success:true,results}]});
  });
  return {provider,settings,requests};
}

export async function localD1(t) {
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const schema=await readFile(new URL('../edge/schema.sql',import.meta.url),'utf8');
  db.exec(schema.replace('SITE_ORIGIN',origin).replace('SITE_SLUG',slug));
  const row=()=>db.prepare('SELECT * FROM vaultcms_site').get();
  let lose=false;
  const adapter=simulatedD1((sql,params)=>{
    const results=db.prepare(sql).all(...params);
    if(lose && sql.startsWith('UPDATE')) {
      lose=false;
      throw Error('Lost response');
    }
    return results;
  });
  const mime={html:'text/html',js:'text/javascript',css:'text/css',woff2:'font/woff2',webp:'image/webp',svg:'image/svg+xml'};
  const env={
    SITE_ORIGIN:origin,SITE_SLUG:slug,
    LIVE:{prepare:sql=>({bind:(...params)=>({first:()=>db.prepare(sql).get(...params)})})},
    ASSETS:{async fetch(request){
      assert.equal([...request.headers].length,0);
      const name=new URL(request.url).pathname;
      assert.match(name,/^\/reader\/[\w./-]+$/);
      const data=await readFile(new URL('../web/dist'+name,import.meta.url)).catch(()=>null);
      return new Response(data,{status:data?200:404,headers:{'content-type':mime[name.split('.').pop()]??'text/plain'}});
    }},
  };
  return {...adapter,db,row,env,loseNext:()=>{lose=true;},
    get:(path,init)=>reader.fetch(new Request(origin+path,init),env)};
}
