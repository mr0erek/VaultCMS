// Fetch transport helpers for the isolated editor rehearsal.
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
