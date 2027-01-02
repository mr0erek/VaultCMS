// Leave headroom under the 2 MB D1 row limit even at three UTF-8 bytes per
// UTF-16 code unit. Keep supplementary characters together across rows.
export function split(text:string) {
  const parts=[];
  for(let start=0;start<text.length;) {
    let end=Math.min(text.length,start+512*1024);
    if(end<text.length && /[\ud800-\udbff]/.test(text[end-1])) end--;
    parts.push(text.slice(start,end));
    start=end;
  }
  return parts;
}

export async function checksum(text:string) {
  const bytes=new TextEncoder().encode(text);
  if(bytes.length>16*1024**2) throw Error('Private record too large.');
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
