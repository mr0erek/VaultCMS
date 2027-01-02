// Run the Fetch handler itself in a local Worker. Only an in-process test
// driver knows the random ingress value. No production configuration is read.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { digest,openFactor } from '../api/dist/proof.js';
import { initializeSetup } from '../api/dist/sqlSetup.js';
import { exerciseEditor,secret } from './editorContract.mjs';
import { configuration,exerciseEnrollment } from './enrollmentContract.mjs';
import { exerciseRecovery } from './recoveryContract.mjs';
import { bindBucket } from './bucketFixture.mjs';
import { checkBucket } from '../api/dist/privateBucket.js';
import { pixel,scanFixture } from './scanFixture.mjs';
import { exerciseAttachments } from './workerMediaContract.mjs';

const {Miniflare,convertV4MiniflareOptions}=createRequire(resolve(process.argv[2]??'.','package.json'))('miniflare');
const config=configuration(),ingress=secret(),token=secret(),expires=Date.now()+1200000;
const isolated={
  host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-06-01',compatibilityFlags:['nodejs_compat'],
  modules:true,d1Databases:['EDITOR'],outboundService:()=>new Response(null,{status:403}),
};
async function options(setup) {
  const handler=setup?`
    import { sqlSetup } from '../api/dist/sqlSetup.js';
    const run=(request,env)=>sqlSetup(env.EDITOR,env.CONFIG,env.FORM)(request);`:`
    import { sqlEditor } from '../api/dist/sqlEditor.js';
    const run=(request,env)=>sqlEditor({...env.CONFIG,db:env.EDITOR,loginHtml:env.FORM,
      media:{bucket:env.FILES,scanner:env.SCAN},
      asset:path=>env.STATIC.fetch('https://assets.invalid'+path)})(request,'loopback');`;
  const result=await build({
    stdin:{resolveDir:fileURLToPath(new URL('.',import.meta.url)),contents:handler+`
    export default {
      fetch(request,env) {
        if(request.headers.get('X-Test-Ingress')!==env.INGRESS) return new Response(null,{status:404});
        // dispatchFetch uses the loopback listener as Host. Mirror the
        // synthetic HTTPS authority only inside this test binding.
        const forwarded=new Request(request);
        forwarded.headers.set('Host',new URL(request.url).host);
        return run(forwarded,env);
      },
    };`},
    bundle:true,write:false,metafile:true,platform:'neutral',conditions:['worker','browser','import'],
    mainFields:['module','main'],external:['node:*'],format:'esm',
  });
  const forbidden=setup?'sqlEditor.js':'sqlSetup.js';
  if(Object.keys(result.metafile.inputs).some(path=>path.endsWith(forbidden) || path.endsWith('sqlRecovery.js')))
    throw Error('Maintenance and editor handlers must stay separate.');
  return convertV4MiniflareOptions({
    ...isolated,script:result.outputFiles[0].text,
    bindings:{INGRESS:ingress,CONFIG:setup?{...config,proof:digest(token),expires}:config,
      FORM:await readFile(new URL(setup?'../api/setup.html':'../api/login.html',import.meta.url),'utf8')},
    r2Buckets:setup?[]:['FILES'],
    serviceBindings:setup?{}:{STATIC:asset,SCAN:scanner.fetch},
  });
}
async function asset(request) {
    const {pathname}=new URL(request.url);
    const types={js:'text/javascript',css:'text/css',woff2:'font/woff2',svg:'image/svg+xml'};
    const type=['/index.html','/reader/index.html'].includes(pathname)?'text/html':
      /^\/(?:assets|reader)\/(?:[\w-]+\/)*[\w-][\w.-]*\.(js|css|woff2|svg)$/.test(pathname) && types[pathname.split('.').at(-1)];
    if(!type) return new Response(null,{status:404});
    try {
      return new Response(await readFile(new URL('../web/dist'+pathname,import.meta.url)),{headers:{'Content-Type':type}});
    } catch {return new Response(null,{status:404});}
}
const worker=new Miniflare(await options(true));
const scanner=await scanFixture();
try {
  await initializeSetup(await worker.getD1Database('EDITOR'),config,token,expires);
  const send=(url,init)=>worker.dispatchFetch(url,{...init,headers:{...init.headers,'X-Test-Ingress':ingress}});
  const handoff=async()=>{
    await worker.setOptions(await options(false));
    await bindBucket(await worker.getD1Database('EDITOR'),await worker.getR2Bucket('FILES'));
  };
  let account;
  if(process.argv[3]==='--browser') {
    const {exerciseBrowser}=await import('./editorBrowser.mjs');
    account=await exerciseBrowser(token,send,handoff);
    console.log('Browser enrollment, sign-in, Markdown editing, private image upload, Studio preview and sign-out passed.');
  } else {
    account=await exerciseEnrollment(await worker.getD1Database('EDITOR'),send,token);
    await handoff();
  }
  const db=await worker.getD1Database('EDITOR');
  const [owner]=(await db.prepare('SELECT id,encrypted FROM private_owner').all()).results;
  if(!owner || openFactor(config.mfaKey,owner.id,owner.encrypted)!==account.secret)
    throw Error('Worker enrollment is incompatible with offline recovery.');
  await exerciseEditor(db,{...account,id:owner.id},send,exerciseAttachments);
  if(scanner.attempts()<2) throw Error('Expected scan requests.');
  console.log('Private setup, editing, attachment checks, review and revocation passed on local D1 and R2.');
  // Replace the editor with a closed service while the local driver tests
  // offline recovery. No credential changes are exposed through HTTP.
  await worker.setOptions(convertV4MiniflareOptions({...isolated,
    script:'export default {fetch(){return new Response(null,{status:404})}}'}));
  const recovered=await exerciseRecovery(await worker.getD1Database('EDITOR'),config,account);
  await worker.setOptions(await options(false));
  await checkBucket(await worker.getD1Database('EDITOR'),await worker.getR2Bucket('FILES'));
  const response=await send(config.origin+'/api/v1/auth/login',{method:'POST',
    headers:{Origin:config.origin,'Content-Type':'application/json'},body:JSON.stringify(recovered)});
  if(response.status!==204) throw Error('Editor rejected recovered owner.');
  if(account.image) {
    const cookie=response.headers.get('set-cookie').split(';')[0];
    const image=await send(account.image,{method:'GET',headers:{Cookie:cookie}});
    if(image.status!==200 || !Buffer.from(await image.arrayBuffer()).equals(pixel))
      throw Error('Recovery lost access to the private attachment.');
  }
  console.log('Offline address, password and MFA replacement and subsequent Worker sign-in passed.');
} finally {
  await scanner.close();
  await worker.dispose();
}
