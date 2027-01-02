// Run the Fetch handler itself in a local Worker. Only an in-process test
// driver knows the random ingress value. No production configuration is read.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { syntheticOwner } from './accessContract.mjs';
import { exerciseEditor,origin,prepareEditor,publicOrigin,secret } from './editorContract.mjs';

const {Miniflare,convertV4MiniflareOptions}=createRequire(resolve(process.argv[2]??'.','package.json'))('miniflare');
const result=await build({
  stdin:{resolveDir:fileURLToPath(new URL('.',import.meta.url)),contents:`
    import { sqlEditor } from '../api/dist/sqlEditor.js';
    export default {
      fetch(request,env) {
        if(request.headers.get('X-Test-Ingress')!==env.INGRESS) return new Response(null,{status:404});
        // dispatchFetch uses the loopback listener as Host. Mirror the
        // synthetic HTTPS authority only inside this test binding.
        const forwarded=new Request(request);
        forwarded.headers.set('Host',new URL(request.url).host);
        return sqlEditor({
          db:env.EDITOR,origin:env.ORIGIN,publicOrigin:env.PUBLIC_ORIGIN,
          mfaKey:env.FACTOR,sessionSecret:env.SECRET,loginHtml:env.LOGIN,
          asset:path=>env.STATIC.fetch('https://assets.invalid'+path)
        })(forwarded,'loopback');
      },
    };`},
  bundle:true,write:false,platform:'neutral',conditions:['worker','browser','import'],
  mainFields:['module','main'],external:['node:*'],format:'esm',
});
const account=await syntheticOwner(),ingress=secret();
const worker=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-06-01',compatibilityFlags:['nodejs_compat'],
  modules:true,script:result.outputFiles[0].text,d1Databases:['EDITOR'],
  bindings:{ORIGIN:origin,PUBLIC_ORIGIN:publicOrigin,INGRESS:ingress,FACTOR:account.key,SECRET:secret(),
    LOGIN:await readFile(new URL('../api/login.html',import.meta.url),'utf8')},
  outboundService:()=>new Response(null,{status:403}),
  serviceBindings:{STATIC:async request=>{
    const {pathname}=new URL(request.url);
    const types={js:'text/javascript',css:'text/css',woff2:'font/woff2',svg:'image/svg+xml'};
    const type=['/index.html','/reader/index.html'].includes(pathname)?'text/html':
      /^\/(?:assets|reader)\/(?:[\w-]+\/)*[\w-][\w.-]*\.(js|css|woff2|svg)$/.test(pathname) && types[pathname.split('.').at(-1)];
    if(!type) return new Response(null,{status:404});
    try {
      return new Response(await readFile(new URL('../web/dist'+pathname,import.meta.url)),{headers:{'Content-Type':type}});
    } catch {return new Response(null,{status:404});}
  }},
}));
try {
  const db=await worker.getD1Database('EDITOR');
  await prepareEditor(db,account);
  const send=(url,init)=>worker.dispatchFetch(url,{...init,headers:{...init.headers,'X-Test-Ingress':ingress}});
  await exerciseEditor(db,account,send);
  console.log('Private sign-in, editing, review and revocation passed in workerd with disposable local D1.');
  if(process.argv[3]==='--browser') {
    const {exerciseBrowser}=await import('./editorBrowser.mjs');
    await exerciseBrowser(account,send);
    console.log('Browser sign-in, private Markdown editing, reload, Studio preview and sign-out passed.');
  }
} finally {
  await worker.dispose();
}
