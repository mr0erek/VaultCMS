import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pixel,scanFixture } from '../../test/scanFixture.mjs';
import { maxUpload,scanAddress } from '../dist/scanProtocol.js';

test('private inspection: bounded input, file signatures, clamd byte frames and exact receipts',async t=>{
  const bytes=Buffer.concat([pixel,Buffer.alloc(140000,7)]);
  const scanner=await scanFixture(bytes);
  t.after(()=>scanner.close());
  const inspect=(body=bytes,headers={},url=scanAddress)=>scanner.fetch(new Request(url,{
    method:'POST',body,headers:{'Content-Type':'application/octet-stream','Content-Length':String(body.length),
      'X-Media-Type':'image/png',...headers},
  }));
  const ok=await inspect();
  assert.equal(ok.status,204);
  assert.equal(ok.headers.get('X-Scanned-SHA256'),createHash('sha256').update(bytes).digest('hex'));
  assert.equal(ok.headers.get('X-Media-Type'),'image/png');
  for(const [status,headers] of [[400,{'Content-Encoding':'gzip'}],[400,{'Content-Length':String(maxUpload+1)}],
    [400,{'Content-Length':'5'}],[400,{'Content-Length':'1000'}],[415,{'X-Media-Type':'image/jpeg'}],
    [415,{'X-Media-Type':'text/html'}]]) {
    const response=await inspect(pixel,headers);
    assert.equal(response.status,status);
    assert.ok(!response.headers.has('X-Scanned-SHA256'));
  }
  assert.equal((await inspect(pixel,{},scanAddress+'?x')).status,404);
  assert.equal(scanner.attempts(),1);
  assert.equal((await inspect(pixel)).status,422);
  assert.equal(scanner.attempts(),2);
  await scanner.close();
  assert.equal((await inspect()).status,503);
});
