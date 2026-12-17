import { legacyNamespace } from '../dist/legacy-namespace.js';
import assert from 'node:assert/strict';
import { cleanAppearance, contrastChecks } from '../dist/appearance.js';
import { filterNotes, topicsByUse, tagUrl, noteList } from '../dist/library.js';
import { previewNetwork, graphPreview, canvasPreview, diffExample } from '../dist/overview.js';
import { guideMarkup } from '../dist/canvas-guide.js';
import { Lexer } from '../dist/vendor/marked.js';
import { strFromU8, strToU8, unzipSync, zipSync } from '../dist/vendor/fflate.js';
import { applyVaultUpdate, loadObsidianVault, reviewVault } from '../dist/obsidian-vaults.js';
import { findNote, markdownStructure, noteMarkdown, noteSection, parseNote, searchableSections } from '../dist/markdown.js';
import { exportObsidianFiles, makeBackup, readBackup } from '../dist/vault-backup.js';
import { canvasExport, cleanBoard } from '../dist/canvas-data.js';
import { architectureLayout, architectureMermaid, componentDetails } from '../dist/architecture.js';
import { dataview, basesView } from '../dist/obsidian-queries.js';
import { attachmentBlob, bilibiliUrl, equalAttachments, videoEmbed, youtubeUrl, mediaScript } from '../dist/obsidian-media.js';
import { fileIndex } from '../dist/files-workspace.js';
import { codeFrame } from '../dist/code-frame.js';
import { calloutDirective, repositoryDirective } from '../dist/markdown-directives.js';
import { handleMedia } from '../dist/obsidian-media.js';
import { inspectRelease, publishingHealth, releaseDiff } from './vault-review.mjs';
import { publishWalkthroughs } from './canvas-walkthrough.mjs';
import { publishGraphRelations } from './graph-lessons.mjs';
import { graphIndex, filterConnections } from '../dist/graph.js';
import { prerequisiteOrder } from '../dist/graph-learning.js';
import { buildSearchIndex, searchVault } from '../dist/vault-search.js';
import { filterWriteups, indexWriteups } from '../dist/writeups.js';

const zipped = (name, entries) => new File([zipSync(Object.fromEntries(Object.entries(entries).map(([path,text])=>
  [path,typeof text==='string'?strToU8(text):text])))],name);
const notes = {
  'Docs/Index.md':'---\nstatus: open\npriority: 2\naliases: [Start here]\n---\n# Alpha index\n\n> [!warning]- Review\n> Original content.\n\n![[Shared#Section]]\n\n- [ ] Confirm rendering\n',
  'Docs/Shared.md':'# Alpha shared\n\n## Section\n\nLocal folder wins. ^local-section\n\n![[Index]]\n',
  'Other/Shared.md':'# Other shared\n\nAn unselected private phrase.',
  'Tables/Results.base':'filters: note.status == "open"\nviews:\n  - type: table\n    name: Review\n    order: [file.name, note.status]\n',
  'Boards/Review.canvas':JSON.stringify({
    nodes:[{id:'n1',type:'file',file:'Docs/Index.md',x:0,y:0,width:300,height:190}],
    edges:[]
  }),
  'Assets/pixel.png':Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Qv0AAAAASUVORK5CYII=','base64')),
  '.obsidian/plugins/example/main.js':'IGNORED_PLUGIN_SOURCE',
  '../Outside.md':'IGNORED_TRAVERSAL'
};
const {state}=await loadObsidianVault([zipped('Alpha.zip',notes)],true);
const {state:other}=await loadObsidianVault([zipped('Beta.zip',{'Docs/Index.md':'# Beta index\n\nSeparate vault.'})],true);
const main=state.notes.find(note=>note.path==='Docs/Index.md');
const duplicate=state.notes.find(note=>note.path==='Docs/Shared.md');
assert.equal(state.notes.length,3);
assert.equal(state.assets.length,1);
assert.equal(state.bases.length,1);
assert.equal(state.boards[0].path,'Boards/Review.canvas');
assert.notEqual(main.id,other.notes[0].id);
assert.equal(findNote(state.notes,'Shared',main).id,duplicate.id);
assert.equal(findNote(state.notes,'Shared'),undefined);
assert.equal(findNote(state.notes,'Start here').id,main.id);
assert.equal(findNote(state.notes,'../Other/Shared.md',main).title,'Other shared');
assert.match(noteSection(duplicate.body,'#Section'),/Local folder wins/);
assert.equal(noteSection(duplicate.body,'#^local-section'),'Local folder wins.');
assert.equal(noteMarkdown(main),notes['Docs/Index.md']);
assert.equal(parseNote('---\nref: &cycle {sub: *cycle}\n---\n# Safe','Safe.md').title,'Safe');
const postMetadata=parseNote('---\npublished: 2026-12-14\ndescription: A sample post\n---\n# Sample','Sample.md');
assert.equal(postMetadata.date,'2026-12-14');
assert.equal(postMetadata.summary,'A sample post');

const updated=await loadObsidianVault([zipped('Alpha.zip',{
  'Docs/Index.md':notes['Docs/Index.md'].replace('Original content','Incoming edit'),
  'Docs/Shared.md':notes['Docs/Shared.md'],
  'Tables/Results.base':notes['Tables/Results.base'],
  'Boards/Review.canvas':notes['Boards/Review.canvas'],
  'Assets/pixel.png':notes['Assets/pixel.png']
})],true);
const local={...state,notes:state.notes.map(note=>note.id===main.id?{...note,body:note.body+'\nLocal edit.'}:note),publication:{notes:[main.id]}};
const review=await reviewVault(local,updated.state,updated.paths);
assert.deepEqual(review[0].conflict,['Docs/Index.md']);
assert.deepEqual(review[0].missing,[{path:'Other/Shared.md',clean:true}]);
const kept=applyVaultUpdate(local,updated.state,review);
assert.match(kept.notes.find(note=>note.id===main.id).body,/Local edit/);
const replaced=applyVaultUpdate(local,updated.state,review,{replaceConflicts:true,removeMissing:true});
assert.match(replaced.notes.find(note=>note.id===main.id).body,/Incoming edit/);
assert.deepEqual(replaced.publication.notes,[]);
assert.equal(replaced.notes.length,2);
assert.equal(other.notes[0].title,'Beta index');

const backup=readBackup(await makeBackup(state)).workspace;
assert.equal(await equalAttachments(backup.assets[0],state.assets[0]),true);
assert.equal(backup.bases[0].text,notes['Tables/Results.base']);
const legacy=zipSync({'vault.json':strToU8(JSON.stringify({format:legacyNamespace+'-vault',version:1,
  exportedAt:new Date().toISOString(),workspace:{notes:[],boards:[],layouts:[]}}))});
assert.deepEqual(readBackup(legacy).workspace.notes,[]);
const native=unzipSync(await exportObsidianFiles(state));
assert.equal(strFromU8(native['Docs/Index.md']),notes['Docs/Index.md']);
assert.deepEqual(new Uint8Array(native['Assets/pixel.png']), notes['Assets/pixel.png']);

const portable=canvasExport(architectureLayout,false);
assert.equal(portable.nodes[1].type,'text');
assert.equal(portable.nodes[1].vaultMeta,undefined);
assert.equal(portable.edges[0].label,'HTTPS');
assert.equal(componentDetails(cleanBoard(canvasExport(architectureLayout,true)).nodes[1]).component,'client');
assert.match(architectureMermaid(architectureLayout),/HTTPS/);
assert.match(dataview('TABLE status AS "Status"\nWHERE status = "open"',state.notes,main,item=>item.id),/Alpha index/);
assert.doesNotMatch(dataview('TASK\nWHERE completed',state.notes,main,item=>item.id),/Confirm rendering/);
assert.match(basesView({views:[{type:'table',order:['file.name','note.priority']}]},'',state.notes,main,item=>item.id),/Alpha index/);
assert.equal(youtubeUrl('https://youtu.be/dQw4w9WgXcQ?t=1m5s'),'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=65');
assert.equal(youtubeUrl('https://youtube.com.example.org/watch?v=dQw4w9WgXcQ'),'');
assert.equal(bilibiliUrl('https://www.bilibili.com/video/BV1fK4y1s7Qf?p=2'),'https://player.bilibili.com/player.html?bvid=BV1fK4y1s7Qf&p=2&autoplay=0');
assert.equal(videoEmbed('https://player.bilibili.com.example.org/player.html?bvid=BV1fK4y1s7Qf'),undefined);
assert.equal(videoEmbed('https://player.bilibili.com/player.html?bvid=BV1fK4y1s7Qf&autoplay=1')?.name,'Bilibili');
assert.doesNotThrow(()=>new Function(mediaScript));
console.log('Obsidian vault import, isolation, source updates, v4 restore, JSON Canvas and query checks passed.');

const binary=Uint8Array.of(0,255,128,42);
const explorerFiles={
  'nested/deep/one/Shared.md':'# One',
  'nested/two/Shared.md':'# Two',
  'nested/deep/one/chart.csv':'Name,Value\n"Example, Inc.",3',
  'nested/deep/one/doc.pdf':'%PDF-1.7',
  'nested/video.webm':Uint8Array.of(0x1a,0x45,0xdf,0xa3),
  'nested/custom.xyz':binary,
  'nested/empty.dat':'',
  'nested/broken.canvas':'invalid json'
};
const fixture=await loadObsidianVault([zipped('Explorer.zip',explorerFiles)],true);
const {files,folders}=fileIndex(fixture.state);
assert.equal(files.size,8);
assert.deepEqual(folders.get('nested/deep').folders,['nested/deep/one']);
assert.notEqual(files.get('nested/deep/one/Shared.md').item.id,files.get('nested/two/Shared.md').item.id);
assert.equal(files.get('nested/empty.dat').size,0);
assert.equal(files.get('nested/broken.canvas').kind,'unavailable');
const explorerBackup=readBackup(await makeBackup(fixture.state)).workspace;
const regular=explorerBackup.assets.find(asset=>asset.path==='nested/custom.xyz');
assert.deepEqual(new Uint8Array(await attachmentBlob(regular).arrayBuffer()),binary);
assert.equal(explorerBackup.unavailable[0].path,'nested/broken.canvas');
assert.deepEqual(unzipSync(await exportObsidianFiles(explorerBackup))['nested/custom.xyz'],binary);
const oversizedFile=new File([new Uint8Array(24.5*1024*1024)],'large.pdf');
Object.defineProperty(oversizedFile,'webkitRelativePath',{value:'Vault/media/large.pdf'});
const tinyFile=new File(['a,b'],'list.csv');
Object.defineProperty(tinyFile,'webkitRelativePath',{value:'Vault/media/list.csv'});
const oversized=await loadObsidianVault([oversizedFile,tinyFile],false);
assert.equal(oversized.state.assets.length,2);
assert.equal(fileIndex(oversized.state).files.get('media/large.pdf').size,24.5*1024*1024);
const importReview=await reviewVault(fixture.state,oversized.state,oversized.paths);
const merged=applyVaultUpdate(fixture.state,oversized.state,importReview);
assert.equal(fileIndex(merged).files.get('media/large.pdf').kind,'attachment');
const oldMissing={...fixture.state,unavailable:[{path:'media/large.pdf',size:oversizedFile.size,reason:'Old 16 MiB limit'}]};
const recovered=applyVaultUpdate(oldMissing,oversized.state,importReview);
assert.equal(recovered.unavailable.some(item=>item.path==='media/large.pdf'),false);
const previous={...oversized.state,assets:[{path:'media/list.csv',data:btoa('a,b')}]};
const noChange=await reviewVault(previous,oversized.state,oversized.paths);
assert.deepEqual(noChange.find(row=>row.kind==='assets').conflict,[]);
const largeZip=zipped('Paper.zip',{'large.pdf':new Uint8Array(25*1024*1024)});
const unzipped=await loadObsidianVault([largeZip],true);
assert.equal(unzipped.state.assets[0].blob.size,25*1024*1024);
console.log('Nested file indexing, duplicate names, binary backup/restore, and large PDF recovery passed.');

if (process.argv[2]) {
  const {mkdir,writeFile}=await import('node:fs/promises');
  const out=process.argv[2];
  await mkdir(out,{recursive:true});
  const write=(name,entries)=>zipped(name,entries).arrayBuffer().then(bytes=>writeFile(out+'/'+name,Buffer.from(bytes)));
  const browserNotes={...notes,'Docs/Index.md':notes['Docs/Index.md']+'\n![[Assets/pixel.png]]\n\n![[Tables/Results.base#Review]]\n\n```dataview\nLIST\n```\n'};
  await write('Explorer.zip',explorerFiles);
  await write('Alpha.zip',browserNotes);
  await write('Beta.zip',{'Docs/Index.md':'# Beta index\n\nSeparate vault.'});
  await write('Alpha update.zip',{...browserNotes,'Docs/Index.md':browserNotes['Docs/Index.md'].replace('Original content','Incoming edit')});
}

const walkthroughBoard={...state.boards[0]};
const walkthroughState={...state,boards:[walkthroughBoard],
  notes:[main,duplicate],assets:[...state.assets,{path:'Assets/Review.pdf'}]};
const walkthroughStep={id:'review',node:walkthroughBoard.nodes[0].id,title:'Review',description:'Read the evidence.',
  evidence:[{label:'Note section',file:duplicate.path,heading:'Section'},
    {label:'Review PDF',file:'Assets/Review.pdf',page:2}]};
const walkthroughs=steps=>publishWalkthroughs(walkthroughState,{[walkthroughBoard.path]:{walkthrough:steps}});
walkthroughs([walkthroughStep]);
assert.equal(walkthroughBoard.walkthrough[0].evidence[0].href,`#notes/${duplicate.id}/section`);
assert.equal(walkthroughBoard.walkthrough[0].evidence[1].href,'#files/Assets%2FReview.pdf/page%3D2');
assert.equal(canvasExport(walkthroughBoard,false).walkthrough,undefined);
assert.throws(()=>walkthroughs([walkthroughStep,walkthroughStep]),/unique lowercase ID/);
assert.throws(()=>walkthroughs([{...walkthroughStep,node:'removed'}]),/Card ID is missing/);
assert.throws(()=>walkthroughs([{...walkthroughStep,evidence:[{label:'Removed',file:duplicate.path,heading:'Removed'}]}]),/heading .* is missing/);
assert.throws(()=>walkthroughs([{...walkthroughStep,evidence:[{label:'Unpublished',file:'Other/Shared.md'}]}]),/published vault file/);
console.log('Guided Canvas links, reference validation and portable export passed.');

const fencedCallout=':::note[Custom title]\n\n```txt\n:::\n```\n\n:::tip\nNested\n:::\n\n:::\nAfter';
const calloutToken=calloutDirective(fencedCallout);
assert.equal(calloutToken.title,'Custom title');
assert.match(calloutToken.body,/Nested/);
assert(!calloutToken.raw.includes('After'));
assert.equal(calloutDirective(':::note\nUnclosed'),undefined);
assert.equal(repositoryDirective('::github{repo="saicaca/fuwari"}\n').repo,'saicaca/fuwari');
assert.equal(repositoryDirective('::github{repo="evil.example/a/b"}'),undefined);
const sampleFrame=codeFrame({lang:'js wrap showLineNumbers startLineNumber=8 mark={"A":1} ins="new" /ye(s|p)/ collapse={2-3}',
  text:'  const newValue = "yes";\n// Setup\n// More setup'});
assert.match(sampleFrame,/code-wrap/);
assert.match(sampleFrame,/data-line="8"/);
assert.match(sampleFrame,/data-indent="2"/);
assert.match(sampleFrame,/code-marker-label">A</);
assert.match(sampleFrame,/code-inline code-inserted">new</);
assert.match(sampleFrame,/ye<span class="code-inline code-marked">s</);
assert.match(sampleFrame,/2 collapsed lines/);
const unsafeRegex=codeFrame({lang:'txt /(a+)+$/',text:'aaaaaaa'});
assert.doesNotMatch(unsafeRegex,/code-inline/);
assert.match(codeFrame({lang:'ansi',text:'\x1b[1;31mRed\x1b[0m \x1b[38;2;40;180;80mRGB'}),/data-ansi-fg="#28b450"/);
assert.match(codeFrame({lang:'diff lang="js"',text:'-const count = 1;\n+const count = 2;'}),/code-line code-deleted/);
const patchFrame=codeFrame({lang:'diff',text:'--- a/test.txt\n+++ b/test.txt\n@@ -1 +1 @@\n-old\n+new'});
assert.equal((patchFrame.match(/class="code-line code-deleted"/g)??[]).length,1);
assert.equal((patchFrame.match(/class="code-line code-inserted"/g)??[]).length,1);
assert.match(codeFrame({lang:'js title="script.js"',text:'const value = 1;'}),/code-language">js/);
const escapedFence=Lexer.lex('```text /guide\\/examples\\.md/\nSee guide/examples.md.\n```')[0];
assert.match(codeFrame(escapedFence),/code-inline code-marked">guide\/examples\.md</);
assert.match(codeFrame({lang:'js',text:'// lib/report.js\nconst result = 1;'}),/code-caption">lib\/report\.js</);

const repositoryField=(textContent='',hidden=false)=>({textContent,hidden});
const description=repositoryField('',true),status=repositoryField();
const repoButton={dataset:{loadRepository:'saicaca/fuwari'},disabled:false,hidden:false,
  closest:()=>({querySelector:selector=>selector==='.repository-status'?status:description})};
const repoClick={target:{closest:()=>repoButton}};
const realFetch=globalThis.fetch;
try {
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,'https://api.github.com/repos/saicaca/fuwari');
    assert.equal(options.credentials,'omit');
    return {ok:true,json:async()=>({description:'Example',language:'Astro',stargazers_count:5,forks_count:2})};
  };
  await handleMedia(repoClick);
  assert.equal(description.textContent,'Example');
  assert.equal(status.textContent,'Astro · 5 stars · 2 forks');
  assert(repoButton.hidden);
  repoButton.disabled=false;
  repoButton.hidden=false;
  globalThis.fetch=async()=>({ok:false});
  await handleMedia(repoClick);
  assert.match(status.textContent,/Details unavailable/);
  assert(!repoButton.disabled);
} finally { globalThis.fetch=realFetch; }
let copied;
const clipboard=Object.getOwnPropertyDescriptor(navigator,'clipboard');
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{copied=text;}},configurable:true});
const lines=['  const value = 1;','// inside collapsed range'];
const copy={closest:()=>({querySelectorAll:()=>lines.map(textContent=>({querySelector:()=>({textContent})}))})};
try {
  await handleMedia({target:{closest:selector=>selector==='button[data-copy-code]'?copy:null}});
  assert.equal(copied,lines.join('\n'));
  assert.equal(copy.textContent,'Copied');
} finally {
  if(clipboard) Object.defineProperty(navigator,'clipboard',clipboard);
  else delete navigator.clipboard;
}
console.log('Fuwari callout, code-frame, code-copy and GitHub-card checks passed.');

const sectionFixture=':::note[Container]\n\n## Repeat\n\nDirective text.\n\n:::\n\n> [!TIP]\n> ## Repeat\n>\n> Quote text.\n\n## Repeat\n\nTop-level text.';
assert.deepEqual(markdownStructure(sectionFixture).headings.map(item=>item.id),['repeat','repeat-2','repeat-3']);
assert.deepEqual(searchableSections(sectionFixture).map(item=>item.id),['repeat','repeat-2','repeat-3']);
assert.equal(noteSection(sectionFixture,'Repeat').trim(),'## Repeat\n\nDirective text.');
assert.equal(noteSection(sectionFixture,'Repeat-2').trim(),'## Repeat\n\nQuote text.');
assert.equal(noteSection(sectionFixture,'Repeat-3').trim(),'## Repeat\n\nTop-level text.');
const publicNote={id:'publish',path:'Current.md',title:'Current',body:'[[Draft]]\n\n[[#Unknown heading]]\n\n![[Images/shared.png]]'};
const privateNote={id:'draft',path:'Draft.md',title:'Draft',body:'![[Images/shared.png]]\n\n[CSV](Media/draft-only.csv)\n\n[PDF](#files/Media%2Fprotected.pdf)'};
const filesToReview=[{path:'Media/draft-only.csv'},{path:'Media/protected.pdf'},{path:'Images/shared.png'},{path:'Media/standalone.pdf'}];
const nextRelease={notes:[publicNote],boards:[],assets:filesToReview,bases:[]};
const reviewResult=inspectRelease(nextRelease,{notes:[privateNote],boards:[]},{projects:[]});
assert.deepEqual(nextRelease.assets.map(item=>item.path),['Images/shared.png','Media/standalone.pdf']);
assert.deepEqual(reviewResult.excluded.map(item=>item.path),['Media/draft-only.csv','Media/protected.pdf']);
assert(reviewResult.issues.some(item=>item.message.includes('excluded')));
assert(reviewResult.issues.some(item=>item.message==='Heading unavailable'));
const diff=releaseDiff({notes:[{...publicNote,path:'Old.md'}],assets:[{path:'Images/shared.png',size:5,checksum:'old'}]},nextRelease);
assert.equal(diff.renamed[0].from,'Old.md');
assert.equal(diff.added[0].path,'Media/standalone.pdf');
assert.equal(diff.changed[0].path,'Images/shared.png');
console.log('Shared section IDs, review diffs and draft-only attachment filtering passed.');

const lessonBoard={...walkthroughBoard,edges:[{id:'trace',fromNode:walkthroughStep.node,toNode:walkthroughStep.node}]};
const lessonState={...walkthroughState,boards:[lessonBoard]};
const lessonStep={...walkthroughStep,trace:{edge:'trace',caption:'Follow this connection'},
  check:{question:'What moves?',answer:'The request.'}};
const lessonConfig={walkthrough:[lessonStep],lesson:{scenarios:[{id:'alternate',title:'Alternate',description:'The result changes.',
  step:'review',edge:'trace'}]}};
publishWalkthroughs(lessonState,{[lessonBoard.path]:lessonConfig});
assert.equal(lessonBoard.walkthrough[0].check.answer,'The request.');
assert.equal(lessonBoard.lesson.scenarios[0].edge,'trace');
assert.equal(canvasExport(lessonBoard,true).lesson,undefined);
assert.throws(()=>publishWalkthroughs(lessonState,{[lessonBoard.path]:{walkthrough:[{...lessonStep,trace:{edge:'missing',caption:'Trace'}}]}}),/connection touching/);

const referenceCard={id:'reference-card',type:'text',text:'Checklist',x:30,y:250,width:200,height:140};
const junction={...walkthroughStep,id:'junction',branches:[{step:'reference',label:'Review checklist'}]};
const branchStep={id:'reference',node:referenceCard.id,title:'Review checklist',description:'Review this design.',
  trace:{edge:'reference-edge',caption:'A link to the checklist.'}};
const branchEdge={id:'reference-edge',fromNode:junction.node,toNode:branchStep.node};
const branchBoard={...lessonBoard,nodes:[...lessonBoard.nodes,referenceCard],edges:[branchEdge]};
const branchState={...walkthroughState,boards:[branchBoard]};
const publishBranch=steps=>publishWalkthroughs(branchState,{[branchBoard.path]:{walkthrough:steps}});
publishBranch([junction,branchStep]);
assert.deepEqual(branchBoard.walkthrough[0].branches,[{step:'reference',label:'Review checklist',edge:'reference-edge'}]);
assert.throws(()=>publishBranch([branchStep,junction]),/Start the walkthrough with a step on the main path/);
assert.throws(()=>publishBranch([{...junction,branches:[{step:'missing',label:'Review checklist'}]},branchStep]),/destination step/);
branchBoard.edges=[{...branchEdge,fromNode:branchStep.node,toNode:junction.node}];
assert.throws(()=>publishBranch([junction,branchStep]),/trace must point from the junction/);

const fundamentals={id:'foundations',path:'Foundations.md',title:'Foundations',body:'# Basics'};
const application={id:'application',path:'Application.md',title:'Application',body:'## Design',properties:{
  prerequisites:[{note:'[[Foundations]]',why:'Read the vocabulary first.',heading:'Design'}]}};
const reviewTopic={id:'review-topic',path:'Review topic.md',title:'Review topic',body:'## Design review',properties:{
  prerequisites:['[[Application]]'],relationships:[{note:'[[Foundations]]',type:'related'}]}};
const courseState={notes:[fundamentals,application,reviewTopic]};
publishGraphRelations(courseState);
assert.deepEqual(prerequisiteOrder(courseState.graphRelations,reviewTopic.id).steps,['foundations','application','review-topic']);
assert.equal(courseState.graphRelations[0].href,'#notes/application/design');
const indexWithRelations=graphIndex(courseState.notes,()=>[],courseState.graphRelations);
assert.equal(indexWithRelations.edges.length,3);
assert(indexWithRelations.nodes.get('foundations').outgoing.has('application'));
const isolated={id:'isolated',title:'Isolated',path:'Isolated.md',body:'[[Isolated]]'};
const graphNotes=[...courseState.notes,isolated];
const graph=graphIndex(graphNotes,n=>n.id==='isolated'?[n.id]:[],courseState.graphRelations);
const connectedIds=filter=>filterConnections(graphNotes,graph,filter).notes.map(note=>note.id);
assert.deepEqual(connectedIds('orphan'),['isolated']);
assert.deepEqual(connectedIds('linked'),['foundations','application','review-topic']);
assert.deepEqual(connectedIds('related'),['foundations','review-topic']);
assert.equal(filterConnections(graphNotes,graph,'prerequisite').edges.length,2);
assert.equal(filterConnections([application],graph,'orphan').notes.length,0);
assert.equal(filterConnections([application],graph,'prerequisite').notes.length,0);
const directional=graphIndex(graphNotes,n=>n===application?['foundations']:[]);
assert.deepEqual(filterConnections(graphNotes,directional,'incoming').notes,[application,reviewTopic,isolated]);
assert.deepEqual(filterConnections(graphNotes,directional,'outgoing').notes,[fundamentals,reviewTopic,isolated]);

const auditState={...courseState,notes:[...graphNotes,
  {...isolated,id:'other',path:'Other.md',body:'[[Isolated]]\n',unlisted:true}],
  boards:[],bases:[],assets:[{path:'Media/linked.pdf',checksum:'same'},{path:'Media/copy.pdf',checksum:'same'}]};
const health=publishingHealth(auditState,{releaseUsage:new Set(['Media/linked.pdf'])},12345);
assert.deepEqual(health.orphans,['Isolated.md']);
assert.deepEqual(health.unreferenced,['Media/copy.pdf']);
assert.deepEqual(health.duplicates,[['Isolated.md','Other.md'],['Media/linked.pdf','Media/copy.pdf']]);
assert.equal(health.bytes,12345);
assert.throws(()=>publishGraphRelations({notes:[{...fundamentals,properties:{prerequisites:['Application']}},application]}),/cycle/);
console.log('Canvas lesson branches, relationship source anchors and prerequisite ordering passed.');

const archived={...reviewTopic,summary:'A trust boundary review',tags:['web-security','Évidence'],aliases:[],
  properties:{...reviewTopic.properties,writeup:'Architecture review',writeup_canvas:lessonBoard.path}};
const archivedIncident={...application,summary:'A collection of DNS observations',tags:['forensics'],aliases:[],
  properties:{writeup:'Incident analysis',writeup_canvas:'Private.canvas'}};
const archive={notes:[archived,archivedIncident,{...fundamentals,tags:[],aliases:[]}],boards:[lessonBoard],
  graphRelations:courseState.graphRelations};
const articles=indexWriteups(archive);
assert.deepEqual(articles.map(item=>item.note.id),[archived.id,archivedIncident.id]);
assert.equal(articles[0].canvas,lessonBoard);
assert(articles[0].learningPath);
assert.equal(articles[1].canvas,undefined);
assert.deepEqual(filterWriteups(articles,{query:'evidence trust',format:'architecture review',topic:'web-security'}),[articles[0]]);
assert.deepEqual(filterWriteups(articles,{query:'dns',format:'architecture review'}),[]);
assert.deepEqual(filterWriteups(articles,{topic:'forensics'}),[articles[1]]);
assert.deepEqual(searchVault(buildSearchIndex(archive,[],new Map()),'incident analysis','note').items.map(item=>item.url),
  ['#notes/application']);
const archiveReview=inspectRelease({...archive,assets:[],bases:[]},{notes:[],boards:[]},{projects:[]});
assert(archiveReview.issues.some(issue=>issue.source===archivedIncident.path&&issue.reference==='Private.canvas'));
console.log('Write-up formats, combined filters, global search, and linked Canvas review checks passed.');

const demoNotes=[
  {id:'n1',title:'Overview',folder:'Docs',path:'Docs/Overview.md',aliases:['Start here'],
   tags:['lab/one','shared'],body:'## Sources\n\nSee [[Next]]',summary:'A <script> title',date:'2026-12-12'},
  {id:'n2',title:'Next',folder:'Basics',path:'Basics/Next.md',tags:['shared'],body:'Second note',summary:'',date:'2026-12-14'}
];
const searchIndex=buildSearchIndex({notes:demoNotes,boards:[]},[],new Map([
  ['pdf',{path:'Shared files/Reading.pdf',kind:'attachment'}],
  ['image',{path:'Shared files/Reading.png',kind:'attachment'}]
]));
const results=(query,scope)=>searchVault(searchIndex,query,scope).items.map(item=>item.url);
assert.deepEqual(results('tag:lab/one path:Docs type:note'),['#notes/n1']);
assert.deepEqual(results('tag:lab type:note'),[]);
assert.deepEqual(results('tag:#shared -path:Docs'),['#notes/n2']);
assert.deepEqual(results('tag:shared type:heading'),['#notes/n1/sources']);
assert.deepEqual(results('path:"Shared files" type:PDF'),['#files/Shared%20files%2FReading.pdf']);
assert.deepEqual(results('type:pdf OR "second note"'),['#notes/n2','#files/Shared%20files%2FReading.pdf']);
assert.deepEqual(results('type:pdf','note'),[]);
assert.deepEqual(results('"note second"'),[]);
assert.deepEqual(results('second -note'),[]);
for(const typo of ['overveiw','overviex','overvew','overvview']) {
  const matches=searchVault(searchIndex,typo,'note');
  assert.equal(matches.items[0].url,'#notes/n1');
  assert(matches.approximate.has(matches.items[0]));
}
assert.deepEqual(results('"overveiw"'),[]);
assert.deepEqual(results('tag:shraed'),[]);
assert.deepEqual(results('overveiw OR next','note'),['#notes/n2','#notes/n1']);
assert.deepEqual(results('tag:evidence "trust boundary"', 'note'),[]);
assert.equal(searchVault(buildSearchIndex(archive,[],new Map()),'tag:evidence "trust boundary"','note').total,1);
console.log('Search operators, fuzzy ranking, graph filters and publishing health checks passed.');
assert.deepEqual(filterNotes(demoNotes,'start #lab/one','alpha').map(n=>n.id),['n1']);
assert.deepEqual(filterNotes(demoNotes,'shared','newest').map(n=>n.id),['n2','n1']);
assert.deepEqual(filterNotes(demoNotes,'','folder').map(n=>n.id),['n2','n1']);
assert.deepEqual(filterNotes(demoNotes,'','alpha').map(n=>n.id),['n2','n1']);
assert.deepEqual(filterNotes(demoNotes,'','oldest').map(n=>n.id),['n1','n2']);
assert.deepEqual(demoNotes.map(n=>n.id),['n1','n2']);
assert.deepEqual(topicsByUse(demoNotes),[['shared',2],['lab/one',1]]);
assert.equal(tagUrl('lab/one'),'#tags/lab%2Fone');
assert.match(noteList(demoNotes),/A &lt;script&gt; title/);
const mapDemo=previewNetwork(demoNotes,n=>n.id==='n1'?['n2','outside']:[],[]);
assert.equal(mapDemo.links.filter(e=>e.type==='link').length,1);
assert.equal(mapDemo.vertices.filter(v=>v.label==='#shared').length,1);
assert.ok(mapDemo.vertices.every(v=>v.x>=0&&v.x<=100&&v.y>=0&&v.y<=100));
assert.match(graphPreview(mapDemo),/href="#notes\/n1\/sources"/);
assert.match(graphPreview(mapDemo),/href="#tags\/lab%2Fone"/);
assert.match(graphPreview(previewNetwork([],()=>[])),/No notes to map/);
assert.equal(previewNetwork(Array.from({length:21},(_,i)=>({...demoNotes[1],id:String(i)})),()=>[]).vertices.filter(v=>v.kind==='note').length,18);
const demoBoard={...state.boards[0],walkthrough:[{id:'step-1'}],lesson:{}};
assert.ok(canvasPreview(demoBoard).includes('#canvas/'+encodeURIComponent(demoBoard.id)+'/step-1'));
assert.doesNotMatch(guideMarkup(demoBoard),/lesson-options/);
assert.match(guideMarkup({...demoBoard,lesson:{boundaries:['zone']}}),/data-lesson-layer/);
assert.equal(diffExample(), '');
const demoDiff=diffExample(demoNotes[0]);
assert.equal((demoDiff.match(/data-example=/g)??[]).length,3);
assert.match(demoDiff,/code-inserted/);
assert.match(demoDiff,/code-deleted/);
for(const theme of ['dusk','daylight']) {
  for(const check of contrastChecks(cleanAppearance({theme}))) {
    assert.ok(check.ratio>=check.minimum,theme+' '+check.label);
  }
}
console.log('Note filters, tag routes, graph previews, Canvas controls, diff demo and theme checks passed.');
