import { zipSync } from 'fflate';

// Minimal, synthetic Samsung records: one visible layer with a pressure stroke.
export function inkNote() {
  const note = Buffer.alloc(80);
  note.writeUInt32LE(60,0);
  note.writeUInt32LE(360,32);
  function page(offset) {
    const data = Buffer.alloc(280);
    data.writeUInt32LE(52,0);
    data.writeUInt32LE(52,4);
    data.writeUInt32LE(360,14);
    data.writeUInt32LE(480,18);
    data.writeUInt16LE(1,52);
    data.writeUInt32LE(14,56);
    data.writeUInt32LE(1,70);
    data[74]=1;
    const stroke = data.subarray(81);
    const points = [30,offset,120,offset+120,290,offset];
    const bytes = 16+24*3;
    data.writeUInt32LE(bytes+32,77);
    stroke.writeUInt32LE(bytes,0);
    stroke.writeUInt16LE(1,4);
    stroke.writeUInt16LE(3,12);
    points.forEach((p,i)=>stroke.writeDoubleLE(p,14+i*8));
    for (let i=0;i<3;i++) stroke.writeFloatLE(1,62+i*4);
    return data;
  }
  return Buffer.from(zipSync({'note.note':note,'a.page':page(50),'b.page':page(230)}));
}
