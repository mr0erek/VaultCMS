// Input is a note body without YAML, plus only the allowed frontmatter tags.
// Use the same bounds in Studio, the release filter and Knowledge Explorer.
export function readerTags(body, properties = []) {
  const tags=new Set(properties.map(tag=>tag.replace(/^#/, '')));
  for(const match of body.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)) {
    if(tags.size>=100) break;
    tags.add(match[1]);
  }
  return [...tags].slice(0,100);
}
