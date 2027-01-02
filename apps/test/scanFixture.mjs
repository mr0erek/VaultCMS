import { once } from 'node:events';
import { createServer } from 'node:net';
import { privateScanner } from '../api/dist/mediaInspection.js';

export const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');

// Test daemon, no antivirus engine. Accept only the exact synthetic fixture.
// Exercise the real Node scanner's zINSTREAM framing and verdict handling.
export async function scanFixture(allowed=pixel) {
  let attempts=0;
  const server=createServer(socket=>{
    let pending=Buffer.alloc(0),offset=0,command=false,clean=true;
    socket.on('error',()=>{});
    socket.on('data',chunk=>{
      pending=Buffer.concat([pending,chunk]);
      if(!command) {
        if(pending.length<10) return;
        if(pending.subarray(0,10).toString()!=='zINSTREAM\0') return socket.destroy();
        pending=pending.subarray(10);
        command=true;
      }
      while(pending.length>=4) {
        const size=pending.readUInt32BE();
        if(size>65536) return socket.destroy();
        if(size===0) {
          attempts++;
          return socket.end(clean && offset===allowed.length?'stream: OK\0':'stream: Fixture FOUND\0');
        }
        if(pending.length<4+size) return;
        clean &&=pending.subarray(4,4+size).equals(allowed.subarray(offset,offset+size));
        offset+=size;
        pending=pending.subarray(4+size);
      }
    });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const fetch=privateScanner({host:'127.0.0.1',port:server.address().port});
  return {fetch,attempts:()=>attempts,close:()=>new Promise(resolve=>server.close(resolve))};
}
