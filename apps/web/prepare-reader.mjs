// Both Cloud and the desktop plugin use the reviewed Knowledge Explorer shell.
// Never copy an entire dist/ directory: it can contain a user's published vault.
import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanAppearance, startupAppearanceCSS } from '../../dist/appearance.js';

const source = new URL('../../dist/', import.meta.url);
const output = new URL('./public/reader/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('../../studio/reader-files.json', import.meta.url), 'utf8'));
const skip = new Set(['vault-recovery.js', 'vault-backup.js', 'vault-archive.js', 'obsidian-vaults.js', 'publication.js']);
const scope = `(document.querySelector('meta[name="vault-site"]') ? '?site='+document.querySelector('meta[name="vault-site"]').content : location.search)`;
const text = async (url) => (await readFile(url, 'utf8')).replaceAll('\r\n', '\n');
const readerFiles = new Set();
async function emit(name, data) {
  readerFiles.add(name);
  const file = fileURLToPath(new URL(name, output));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}
function replace(content, pattern, replacement) {
  const result = content.replace(pattern, replacement);
  if (result === content) throw Error(`Reader integration needs review: ${pattern}`);
  return result;
}

await rm(output, { recursive: true, force: true });
await emit('system-design-canvas-license.txt', await text(new URL('./src/design/upstream/LICENSE', import.meta.url)));
// Worker-only dependencies are omitted by the main Vite license report.
const workerPackages = ['@zip.js/zip.js', 'samsung-notes', 'perfect-freehand', 'pdfjs-dist'];
await emit('worker-licenses.txt', (await Promise.all(workerPackages.map(async name =>
  `${name}\n${await text(new URL(`../node_modules/${name}/LICENSE`,import.meta.url))}`))).join('\n\n'));
for (const name of manifest) {
  if (skip.has(name)) continue;
  if (!/^(?:(?:assets|vendor)\/)?[\w.-]+\.(?:js|css|woff2|webp|svg|txt|md)$/.test(name) && name !== 'index.html') {
    throw Error(`Unexpected reader input: ${name}`);
  }
  const url = new URL(name, source);
  if (name === 'index.html') {
    const html = (await text(url)).replace(/  <!-- studio-meta -->[\s\S]*?<!-- end-studio-meta -->\n/, '')
      .replace('</head>', '  <link rel="stylesheet" href="./reading.css">\n</head>')
      .replace(/^  <link id="vault-hero"[^\n]*\n/m, '')
      .replace(/<title>.*?<\/title>/, '<title>VaultCMS</title>')
      .replace(/<meta name="description".*?>/, '<meta name="description" content="">')
      .replace('<meta charset="utf-8">', `<meta charset="utf-8">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; connect-src 'self' https://api.github.com; frame-src 'self' https://www.youtube-nocookie.com https://player.bilibili.com; base-uri 'none'; form-action 'none'">`);
    const boot = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    if (!boot || !boot.includes("import('./app.js')") || /IntelOne|MrDerek|data:image|studio-meta/i.test(html)) {
      throw Error('Check reader boot script or embedded site metadata.');
    }
    await emit('boot.js', boot);
    await emit(name, html.replace(/<script>[\s\S]*?<\/script>/, '<script src="./boot.js"></script>'));
  } else if (name === 'app.js') {
    let app = replace(await text(url), /async function loadVault\(\)[\s\S]*?await Promise\.all\(\[loadSiteConfig\(\),loadVault\(\)\]\);/,
      `import { loadSnapshot, reportPreview, notePager, subscribe, homeFeeds, noteMap } from './cloud.js';\nconst { defaults, allContent } = await loadSnapshot();`);
    app=`import {readingTools,fullscreenBoard} from './discovery.js';\n`+app;
    app=replace(app,'cleanup=()=>{ stopNotes?.(); stopPdf?.(); };',
      `const stopMap=noteMap(state,note,noteTargets,goTo),stopProgress=readingTools(main,note);
      cleanup=()=>{ stopNotes?.(); stopPdf?.(); stopMap?.(); stopProgress?.(); };`);
    app=replace(app,'cleanup=()=>{ walkthrough.cleanup(); canvas.cleanup(); };',
      `const stopFull=fullscreenBoard(main.querySelector('.canvas-panel'));
  cleanup=()=>{stopFull();walkthrough.cleanup();canvas.cleanup();};`);
    app=replace(app,"if (page==='portfolio') landing();","if (page==='portfolio') {landing();homeFeeds(main);}");
    app=replace(app,'function landing() {',`$&
  const recentNotes=state.recentNotes?.map(id=>state.notes.find(n=>n.id===id)).filter(Boolean)??state.notes.slice(0,6);`);
    app=replace(app,/shelves\(state.notes.slice\(0,6\),/g,'shelves(recentNotes,');
    app = replace(app, "const grid=main.querySelector('.note-workspace');", "$&\n  notePager(grid);");
    app = replace(app, 'rail.scrollTop=oldScroll;', 'subscribe(rail);\n  $&');
    app = replace(app, "recover:'Recover browser vaults'", '');
    app = replace(app, /    if \(page==='recover'\) \{[\s\S]*?\n    \}\n/, '');
    app = replace(app, "state.notes.find(n=>n.id==='code-changes')", "state.notes.find(n=>n.id===layout.diffNote)");
    app = `import { currentFragment, readerPath } from './endpoint.js';\n`+app.replaceAll('location.hash','currentFragment()');
    app = replace(app, "history.pushState({vaultEntry:entry},'',target)", "history.pushState({vaultEntry:entry},'',readerPath(target))");
    app = replace(app, "history.replaceState(history.state,'',target)", "history.replaceState(history.state,'',readerPath(target))");
    app = app.replaceAll("'vault-compact-nav'", "'vault-compact-nav:'+"+scope).replaceAll("'./assets/", "'/reader/assets/");
    await emit(name, `${app}\nreportPreview(allContent);\n`);
  } else if (name === 'canvas-data.js') {
    await emit(name,replace(await text(url),/function preferredSide[\s\S]*?\nfunction layout\(/,
      "export {edgePath} from './edge-path.js';\nfunction layout("));
  } else if(name==='overview.js'){
    let overview=replace(await text(url),'const paths=board.edges.slice','const lanes=edgeLanes(board.edges);\n  const paths=board.edges.slice');
    overview=replace(overview,'edgePath(a,b,edge)','edgePath(a,b,edge,lanes.get(edge.id))');
    await emit(name,`import {edgeLanes} from './edge-path.js';\n`+overview);
  } else if (name === 'canvas.js' || name === 'canvas-image.js') {
    let code=await text(url);
    if(name==='canvas.js') {
      // Follow orientation and panel size while fitted, retaining manual pan/zoom.
      code=replace(code,'let canvasBounds;', 'let canvasBounds,fitted;');
      code=replace(code,'y:24+(usable-b.h*zoom)/2-b.y*zoom};',
        '$&\n    fitted=b===canvasBounds?{...camera}:undefined;');
      code=replace(code,'if(size.width===width&&size.height===height) return;',`$&
    if(!guidedNode&&fitted&&camera.zoom===fitted.zoom&&camera.x===fitted.x&&camera.y===fitted.y){
      size={width,height};fit();return;
    }`);
      code=replace(code,'function drawEdges() {','$&\n    const lanes=edgeLanes(board.edges);');
      code=replace(code,'edgePath(from,to,edge)','edgePath(from,to,edge,lanes.get(edge.id))');
    } else {
      code=replace(code,'const margin=22;', 'const margin=50;\n  const lanes=edgeLanes(edges);');
      code=replace(code,/byId\.get\(edge\.toNode\),edge\)/g,'byId.get(edge.toNode),edge,lanes.get(edge.id))');
    }
    await emit(name,`import {edgeLanes} from './edge-path.js';\n`+replace(code,
      'refX="8" refY="5" markerWidth="5" markerHeight="5"','refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="13" markerHeight="13"'));
  } else if (name === 'site-profile.js') {
    const profile=replace(await text(url),'export function projectImage(project) {',
      `$&\n  if (project?.coverUrl) return publishedAssetUrl(project.coverUrl);`);
    await emit(name,`import { publishedAssetUrl } from './endpoint.js';\n`+profile);
  } else if (name === 'obsidian-diagrams.js') {
    const engine=replace(await text(url),'flowchart:{padding:12,rankSpacing:38},',
      '$&\n        sequence:{width:112,actorMargin:32,diagramMarginX:16,actorFontFamily:"system-ui, sans-serif",messageFontFamily:"system-ui, sans-serif"},');
    await emit(name, `import { enhanceDiagram } from './diagram-tools.js';\n` +
      replace(engine, "block.classList.add('diagram-drawn');", "$&\n        enhanceDiagram(block, variants);"));
  } else if(name==='note-navigation.js'){
    let code=replace(await text(url),/const files = branch.notes.toSorted.*?\.map\(note=>/,'const files = branch.notes.map(note=>[notePath(note),');
    code=replace(code,"</a></li>`).join('');","</a></li>`]);");
    code=replace(code,'return `<li><details data-folder=', 'return [folder,`<li><details data-folder=');
    code=replace(code,/\/details><\/li>`;\n    \}\).join\(''\);\n    return folders\+files;/,
      `/details></li>\`];
    });
    return [...folders,...files].sort(([a],[b])=>comparePaths(a,b)).map(([,html])=>html).join('');`);
    await emit(name,`import {comparePaths} from './discovery.js';\n`+code);
  } else if (name === 'files-workspace.js') {
    let files = replace(await text(url), 'function mountPreview(root,entry,anchor)', 'function mountPreview(root,entry,anchor,files)');
    files = replace(files, 'mountPreview(results,selected,anchor)', 'mountPreview(results,selected,anchor,files)');
    files = replace(files, 'if(mediaTag&&size', `if(kind==='base') mountBase(body,item,files,anchor);\n  else if(mediaTag&&size`);
    files=replace(files,'folder.folders.sort(order);','folder.folders.sort(comparePaths);');
    files=replace(files,'const list=query?paths:[...folder.folders,...paths];',
      `const list=(query?paths:[...folder.folders,...paths]).filter(p=>!files.get(p)?.item?.unlisted).sort(comparePaths);`);
    files=replace(files,"  }\n  input.addEventListener('input',showResults);",'    fileViews(results,list,files);\n$&');
    files=replace(files,'body.append(media);',`$&
    if(mediaTag==='img'&&!item.unlisted){
      const view=document.createElement('button');
      view.className='btn';view.textContent='Enlarge image';
      view.onclick=media.onclick=()=>lightbox(files,entry);
      actions.prepend(view);
    }`);
    await emit(name, `import { mountBase } from './base-view.js';\nimport {comparePaths,fileViews,lightbox} from './discovery.js';\n`+files);
  } else if (name === 'obsidian-media.js') {
    await emit(name, replace(await text(url), /export function publishedAssetUrl\(value\) \{[\s\S]*?\n\}/,
      `import { publishedAssetUrl } from './endpoint.js';\nexport { publishedAssetUrl };`));
  } else if (name === 'obsidian-paths.js') {
    // Cloud stores unique basenames in Media/, including old imports whose
    // Markdown still uses the original relative folders. Only search the snapshot.
    await emit(name, replace(await text(url), /export const findAttachment = .*?;/,
      `export function findAttachment(assets, reference, source) {
  const path = decodePath(reference.trim());
  if (/^(?:[a-z][a-z+.-]*:|\\/\\/)/i.test(path)) return;
  return findFile(assets ?? [], reference, source, asset => asset.path)
    ?? assets?.find(asset => normalized(asset.path) === normalized('Media/' + path.split('/').at(-1)));
}`));
  } else if (name === 'markdown.js') {
    // Always use the publication fallback for images outside this selection.
    await emit(name, replace(await text(url), /if \(!webUrl\(token.href\) \|\| options.publication\) (return .*;)\n        return false;/, '$1'));
  } else if (name === 'legacy-namespace.js') {
    await emit(name, "export const legacyNamespace='obsidian-reader';\n");
  } else if (name === 'library.js' || name === 'reader-settings.js') {
    await emit(name, replace(await text(url), /('(?:vault-bookmarks|portfolio-reader-preferences)-v1')/, "$1+':'+"+scope));
  } else {
    await emit(name, await readFile(url));
  }
}
await emit('appearance-default.css', startupAppearanceCSS(cleanAppearance({ theme: 'dusk' })));
await emit('reader-tags.js',await text(new URL('../reader-tags.mjs',import.meta.url)));
await emit('vault-paths.js',await text(new URL('../vault-paths.mjs',import.meta.url)));
await emit('discovery.js',await text(new URL('./reader/discovery.js',import.meta.url)));
for (const name of ['cloud.js', 'endpoint.js','base-view.js','diagram-tools.js','edge-path.js','author-reader.js','floating-map.js']) await emit(name, await text(new URL(`./reader/${name}`, import.meta.url)));
await emit('reading.css',(await Promise.all(['reader/reading.css','src/base-results.css','src/note-pager.css','reader/floating-map.css']
  .map(file=>text(new URL(file,import.meta.url))))).join('\n'));
for (const name of ['graph-lessons', 'canvas-walkthrough']) {
  const module = await text(new URL(`../../scripts/${name}.mjs`, import.meta.url));
  await emit(`${name}.js`, module.replaceAll("from '../dist/", "from './"));
}
// Export only the generated reader. Never walk the web root, where Studio
// bundles, unrelated public files or leftovers from another build may exist.
await emit('standalone.js',await text(new URL('./reader/standalone.js',import.meta.url)));
await emit('static-files.json',JSON.stringify([...readerFiles].sort()));
