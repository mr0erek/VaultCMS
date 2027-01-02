import assert from 'node:assert/strict';
import { origin,publicOrigin } from './editorContract.mjs';
import { pixel } from './scanFixture.mjs';

export async function exerciseAttachments({send,cookie,csrf,api,get,vaults,other}) {
  const seed={name:'Private images',notes:[{path:'Chart.md',text:'![[Media/chart.png]]'}]};
  const {id}=await (await api(201,'POST',vaults,seed)).json();
  const vault=vaults+'/'+id,path=vault+'/media',initial=await get(vault);
  assert.deepEqual(initial.storage,{backend:'r2',fileLimit:25*1024**2,vaultLimit:250*1024**2,
    countLimit:200,accountMediaBytes:1024**3});
  const settings={...initial.settings,included:[initial.notes[0].id],slug:'private-chart'};
  const patch=(status,action,revision,params={})=>api(status,'PATCH',vault,{action,revision,...params});
  await patch(200,'preview',1,{settings});
  async function upload(status,body=pixel,headers={},extra='') {
    const response=await send(origin+'/api/v1'+path+'?revision=2&name=chart.png'+extra,{
      method:'POST',body,headers:{Cookie:cookie,Origin:origin,'X-CSRF-Token':csrf,
        'Content-Type':'application/octet-stream','Content-Length':String(body.length),...headers}});
    assert.equal(response.status,status,`Upload expected ${status}, received ${response.status}`);
    return response.json();
  }
  await upload(401,pixel,{Cookie:''});
  await upload(403,pixel,{Origin:publicOrigin});
  await upload(403,pixel,{'X-CSRF-Token':''});
  await upload(403,pixel,{},'&connection=s3');
  await upload(400,pixel,{},'&name=second.png');
  await upload(415,Buffer.from('not a PNG'));
  await upload(422,Buffer.concat([pixel,Buffer.from([0])]));
  assert.equal((await get(vault)).revision,2);
  const {file,revision}=await upload(201);
  assert.equal(revision,3);
  assert.deepEqual(file,{id:file.id,name:'chart.png',size:pixel.length,mime:'image/png'});
  await upload(409);
  const url=path+'/'+file.id;
  await api(401,'GET',url,undefined,{Cookie:''});
  await api(404,'GET',url,undefined,{},publicOrigin);
  await api(404,'GET',other+'/'+id+'/media/'+file.id);
  const image=await api(200,'GET',url);
  const info=await api(200,'HEAD',url);
  assert.equal(info.headers.get('content-length'),String(pixel.length));
  assert.equal((await info.arrayBuffer()).byteLength,0);
  assert.equal(image.headers.get('content-type'),'image/png');
  assert.equal(image.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.match(image.headers.get('content-disposition'),/^inline;/);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),pixel);
  for(const [range,first,last] of [['bytes=1-5',1,5],['bytes=-3',pixel.length-3,pixel.length-1],
    ['bytes=20-',20,pixel.length-1]]) {
    const part=await api(206,'GET',url+'?download=1',undefined,{Range:range});
    assert.match(part.headers.get('content-disposition'),/^attachment;/);
    assert.equal(part.headers.get('content-range'),`bytes ${first}-${last}/${pixel.length}`);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()),pixel.subarray(first,last+1));
  }
  for(const Range of ['bytes=-0','bytes=500-','bytes=3-2','bytes=1-2,4-6','other=1-2'])
    await api(416,'GET',url,undefined,{Range});
  assert.equal((await get(path)).locations[file.id],'r2');
  const draft=await get(vault);
  assert.deepEqual(draft.media,[file]);
  assert.deepEqual(draft.settings.mediaIds,[]);
  await api(409,'GET',vault+'/preview/2');
  await patch(400,'publish',3);
  await patch(200,'preview',3,{settings:{...settings,mediaIds:[file.id]}});
  assert.deepEqual((await get(vault+'/preview/4')).media,[file]);
  await patch(200,'publish',4);
  await api(409,'DELETE',url+'?revision=5');
  await patch(200,'unpublish',5);
  await api(409,'DELETE',url+'?revision=5');
  await api(200,'DELETE',url+'?revision=6');
  await api(404,'GET',url);
  assert.deepEqual((await get(vault)).media,[]);
}
