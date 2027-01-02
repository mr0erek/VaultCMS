import { randomBytes } from 'node:crypto';

export function uniqueCookie(header:string|null|undefined,name:string) {
  const values=header?.split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
  return values?.length===1?values[0].slice(name.length+1):'';
}

export function privateForm(html:string) {
  const nonce=randomBytes(24).toString('base64');
  return new Response(html.replaceAll('NONCE',nonce),{headers:{
    'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':`default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`,
  }});
}

export function privateHeaders(response:Response,preview=false) {
  const h=response.headers;
  h.set('Cache-Control','private, no-store');
  h.set('Referrer-Policy','no-referrer');
  h.set('X-Robots-Tag','noindex');
  h.set('X-Content-Type-Options','nosniff');
  h.set('Cross-Origin-Resource-Policy','same-origin');
  h.set('X-Frame-Options',preview?'SAMEORIGIN':'DENY');
  return response;
}

export type EditorConfig={origin:string;publicOrigin:string;mfaKey:string;sessionSecret:string};
export function validateEditor({origin,publicOrigin,mfaKey,sessionSecret}:EditorConfig) {
  if(origin===publicOrigin || ![origin,publicOrigin].every(value=>value.startsWith('https://') && new URL(value).origin===value)
    || !/^[a-f0-9]{64}$/.test(mfaKey) || sessionSecret.length<32 || sessionSecret.toLowerCase()===mfaKey)
    throw Error('Invalid private editor configuration.');
}

export function json(body:unknown,status=200) {
  return Response.json(body,{status});
}
export const empty=()=>new Response(null,{status:204});
export const fail=(status:number,error:string)=>json({error},status);
export const missing=()=>fail(404,'API route not found.');
export class RequestFailure extends Error {
  constructor(readonly response:Response) { super('Private request rejected.'); }
}

// A missing or inaccurate Content-Length must not bypass the byte limit.
export async function input(request:Request,kib:number):Promise<unknown> {
  const limit=kib*1024;
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type')??'') ||
    request.headers.has('Content-Encoding')) throw new RequestFailure(fail(415,'Expected uncompressed JSON.'));
  const large=()=>new RequestFailure(fail(413,'The request exceeds the size limit.'));
  if(Number(request.headers.get('Content-Length'))>limit) throw large();
  const reader=request.body?.getReader();
  if(!reader) throw new RequestFailure(fail(400,'Missing request body.'));
  let total=0,text='';
  try {
    const decoder=new TextDecoder('utf-8',{fatal:true});
    for(;;) {
      const {done,value}=await reader.read();
      if(done) break;
      total+=value.byteLength;
      if(total>limit) throw large();
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } catch(error) {
    void reader.cancel().catch(()=>{});
    if(error instanceof RequestFailure) throw error;
    throw new RequestFailure(fail(400,'Invalid JSON payload.'));
  } finally { reader.releaseLock(); }
}
