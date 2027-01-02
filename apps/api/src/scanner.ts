import { createConnection } from 'node:net';
import { createReadStream } from 'node:fs';
import { once } from 'node:events';

// clamd zINSTREAM: NUL-terminated command, big-endian frame lengths, zero
// terminator, then exactly one NUL-terminated verdict. No server file paths.
type Endpoint={host:string;port:number};
export function scanFile(endpoint:Endpoint,fileLimit:number) {
  return (file:string)=>scan(endpoint,fileLimit,file);
}
export function scanBytes(endpoint:Endpoint,bytes:Uint8Array) {
  return scan(endpoint,bytes.length,bytes);
}
function* chunks(bytes:Uint8Array) {
  for(let offset=0;offset<bytes.length;offset+=65536) yield bytes.subarray(offset,offset+65536);
}
async function scan(endpoint:Endpoint,fileLimit:number,file:string|Uint8Array) {
    const socket=createConnection(endpoint);
    let source:ReturnType<typeof createReadStream> | undefined;
    const timer=setTimeout(()=>socket.destroy(Error('Scan timed out')),300000);
    let bytes=0,complete=false;
    const verdict=new Promise<boolean>((resolve,reject)=>{
      let reply='';
      socket.on('error',reject);
      socket.on('close',()=>reject(Error('Scanner disconnected')));
      socket.on('data',chunk=>{
        reply+=chunk.toString('latin1');
        if(!complete || reply.length>4096) return reject(Error('Invalid scanner response'));
        if(!reply.includes('\0')) return;
        if(reply==='stream: OK\0') return resolve(true);
        if(/^stream: [^\0\r\n]+ FOUND\0$/.test(reply)) return resolve(false);
        reject(Error('Incomplete scan'));
      });
    });
    const send=async()=>{
      await once(socket,'connect');
      const stream=typeof file==='string'?(source=createReadStream(file,{highWaterMark:64*1024})):chunks(file);
      socket.write('zINSTREAM\0');
      for await(const chunk of stream){
        bytes+=chunk.length;
        if(bytes>fileLimit || socket.destroyed) throw Error('Invalid upload stream');
        const length=Buffer.alloc(4);
        length.writeUInt32BE(chunk.length);
        socket.write(length);
        if(!socket.write(chunk)) await once(socket,'drain');
      }
      if(!bytes) throw Error('Empty file');
      complete=true;
      socket.write(Buffer.alloc(4));
    };
    try {
      const [clean]=await Promise.all([verdict,send()]);
      return clean;
    } finally {
      clearTimeout(timer);
      source?.destroy();
      socket.destroy();
    }
}
