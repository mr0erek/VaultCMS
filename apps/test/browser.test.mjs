import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { chromium } from 'playwright';
import { generateSync } from 'otplib';
import { EventEmitter, once } from 'node:events';
import { Readable } from 'node:stream';
import { fixture } from '../api/test/fixture.mjs';
import { managedEditor } from './managed.mjs';
import { localD1 } from './d1.mjs';
import { candidate } from '../api/dist/githubSite.js';
import { inkNote } from './ink.mjs';
import { edgePath } from '../web/reader/edge-path.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const mobile = { width: 390, height: 844 };

async function browserPages(t) {
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || undefined });
  const errors = [];
  // Node runs after hooks in registration order. Close the browser (and any PDF
  // viewer connections) before the fixture drains its HTTP server.
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  return async (options) => {
    // Separate contexts ensure that visitors never inherit the editor's cookies.
    const context = await browser.newContext(options);
    context.setDefaultTimeout(45000);
    context.on('page', page => page.on('pageerror', (error) => errors.push(error.message)));
    return context.newPage();
  };
}

async function openBrowser(t, options = {}, pageOptions = {}) {
  const newPage = await browserPages(t);
  const { origin, publicOrigin, credentials, codes } = await fixture(t,options);
  const page = await newPage(pageOptions);
  await page.goto(origin+'/'+credentials.slug);
  return { origin, publicOrigin, page, newPage, credentials, codes };
}

async function workspace(t, pageOptions, options={}) {
  const {origin,publicOrigin,page,newPage,credentials,codes}=await openBrowser(t,options,pageOptions);
  const click = (name) => button(page, name).click();
  const submit = (name) => button(page.getByRole('dialog'), name).click();
  const editor = page.locator('.cm-content');
  async function newNote(path, text) {
    await click('New note');
    await page.getByLabel('Note path').fill(path);
    await submit('Create note');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await editor.click();
    await page.keyboard.insertText(text);
    await page.getByText('Saved', { exact: true }).waitFor();
  }
  await page.getByLabel('Email').fill(credentials.email);
  await page.getByLabel('Password').fill(credentials.password);
  await page.getByLabel('Authenticator or recovery code').fill(codes.pop());
  await click('Sign in');
  await button(page, 'Create vault').waitFor();
  return { origin, publicOrigin, page, newPage, click, submit, editor, newNote };
}

test('private browser setup enrolls one owner, clears secrets and hands over to normal MFA sign-in',{timeout:150000},async t=>{
  const newPage=await browserPages(t);
  const {origin,publicOrigin,token,sensitive,startEditor}=await managedEditor(t,{enroll:true});
  const page=await newPage({ignoreHTTPSErrors:true,viewport:mobile});
  const paths=[];
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    paths.push(url.href);
    return [origin,publicOrigin].includes(url.origin)?route.continue():route.abort();
  });
  // Chromium can replace empty 404 navigations with its own error page.
  assert.equal((await page.request.get(publicOrigin+'/setup')).status(),404);
  assert.equal((await page.request.get(origin+'/')).status(),404);
  assert.equal((await page.goto(origin+'/setup')).status(),200);
  assert.ok(await fits(page));
  await page.getByLabel('Setup token').fill(token);
  await button(page,'Verify token').click();
  await page.getByText('Create the owner account').waitFor();
  const [cookie]=await page.context().cookies(origin);
  assert.equal(cookie.name,'__Host-vaultcms.setup');
  assert.ok(cookie.httpOnly && cookie.secure && cookie.sameSite==='Strict');
  assert.equal((await page.context().cookies(publicOrigin)).length,0);
  const password=randomUUID(),email='owner@example.com';
  const secret=await page.locator('#secret').textContent();
  sensitive.push(password,email,secret,cookie.value);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password ·').fill(password);
  await page.getByLabel('Repeat password').fill(randomUUID());
  await page.getByLabel('Six-digit code').fill(generateSync({secret}));
  await button(page,'Create owner').click();
  await page.getByText('The passwords do not match.').waitFor();
  await page.getByLabel('Repeat password').fill(password);
  await button(page,'Create owner').click();
  await page.getByText('Save your sign-in details').waitFor();
  const address=await page.locator('#address').textContent();
  const codes=(await page.locator('#codes').textContent()).split('\n');
  assert.ok(address.startsWith(origin+'/') && address.length===origin.length+44);
  assert.equal(new Set(codes).size,8);
  sensitive.push(address.slice(origin.length+1),...codes);
  assert.equal((await page.context().cookies(origin)).length,0);
  assert.ok(await fits(page));
  assert.ok(paths.every(url=>[origin,publicOrigin].includes(new URL(url).origin) && !sensitive.some(value=>url.includes(value))));
  await page.getByRole('button',{name:/Clear screen/}).click();
  assert.equal(await page.locator('#codes').textContent(),'');
  assert.equal(await page.locator('#address').textContent(),'');
  assert.equal(await page.locator('#secret').textContent(),'');
  assert.equal((await page.request.get(origin+'/setup')).status(),404);
  await startEditor();
  assert.equal((await page.request.get(origin+'/setup')).status(),404);
  assert.equal((await page.goto(address)).status(),200);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByLabel('Authenticator or recovery code').fill(codes[0]);
  await button(page,'Sign in').click();
  await button(page,'Create vault').waitFor();
  assert.equal(page.url(),origin+'/');
});

test('managed production editor accepts MFA behind HTTPS and isolates the public reader',{timeout:120000},async t=>{
  const newPage=await browserPages(t);
  const {origin,publicOrigin,credentials,code}=await managedEditor(t);
  const page=await newPage({ignoreHTTPSErrors:true});
  await page.route('**/*',route=>[origin,publicOrigin].includes(new URL(route.request().url()).origin)?
    route.continue():route.abort());
  assert.equal((await page.goto(publicOrigin+'/'+credentials.slug)).status(),404);
  assert.equal((await page.goto(origin+'/'+credentials.slug)).status(),200);
  await page.getByLabel('Email').fill(credentials.email);
  await page.getByLabel('Password').fill(credentials.password);
  await page.getByLabel('Authenticator or recovery code').fill(code);
  await button(page,'Sign in').click();
  await button(page,'Create vault').waitFor();
  assert.equal(page.url(),origin+'/');
  const [session]=await page.context().cookies(origin);
  assert.equal(session.name,'__Host-vaultcms.sid');
  assert.ok(session.secure && session.httpOnly && session.sameSite==='Strict');
  assert.equal((await page.context().cookies(publicOrigin)).length,0);
  assert.equal(await page.evaluate(async()=> (await fetch('/api/v1/workspaces',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Private-test-document'}),
  })).status),403);
  assert.equal((await page.goto(publicOrigin+'/api/v1/auth/me')).status(),404);
  assert.equal((await page.goto(publicOrigin+'/reader/index.html')).status(),200);
});

// Serve the standalone files under a project path without API or asset fallback.
async function standalone(page,files) {
  const missing=[];
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const path=url.pathname.slice('/public/'.length)||'index.html';
    const bytes=files[path];
    if(!url.href.startsWith('https://standalone.example/public/') || !bytes) {
      missing.push(url.pathname);
      return route.abort();
    }
    const contentType={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',png:'image/png',
      webp:'image/webp',woff2:'font/woff2',svg:'image/svg+xml'}[path.split('.').pop()];
    return route.fulfill({body:Buffer.from(bytes),contentType});
  });
  await page.goto('https://standalone.example/public/?preview=ignored');
  return missing;
}

test('GitHub Pages candidate renders under a project path with no server or external requests',async t=>{
  const newPage=await browserPages(t);
  const page=await newPage({viewport:mobile});
  const site=await candidate({title:'Field notes',listed:['Start.md','Index.base'],unlisted:['Hidden.md']},[
    {path:'Start.md',text:'# Welcome\n\nA public chapter.'},
    {path:'Hidden.md',text:'# Unlisted chapter'},
    {path:'Index.base',text:'views: [{type: table, name: Library}]'},
    {path:'Draft.md',text:'PRIVATE'},
  ]);
  const missing=await standalone(page,Object.fromEntries(site.files.map(f=>[f.name,f.data])));
  await page.locator('.hero').waitFor();
  assert.match(await page.title(),/Field notes$/);
  assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'),'noindex');
  assert.ok(await fits(page));
  await page.setViewportSize({width:1280,height:840});
  const menu=page.locator('#rail .site-menu');
  assert.equal(await menu.getByText('Unlisted chapter').count(),0);
  await menu.getByText('Welcome',{exact:true}).first().click();
  await page.getByText('A public chapter.',{exact:true}).first().waitFor();
  await page.reload();
  await page.getByText('A public chapter.',{exact:true}).first().waitFor();
  assert.deepEqual(missing,[]);
});

test('unified Explorer reorders folders and files, resolves bare images and publishes the reviewed tree',async t=>{
  const {page,click,submit,newPage}=await workspace(t);
  await click('Import vault');
  await page.getByLabel('Vault name').fill('Study');
  await page.getByLabel(/Include supported media/).check();
  const zip=zipSync({
    'Intro.md':strToU8('# Zeta'), 'Docs/Chapter.md':strToU8('# Alpha'),
    'Art/Image.png':png,'Art/Second.png':png,
    'GIT.canvas':strToU8(JSON.stringify({nodes:[{id:'photo',type:'file',file:'Image.png',x:0,y:0,width:300,height:200}],edges:[]})),
    'Index.base':strToU8('views: [{type: table, name: Library}]'),
  });
  await page.locator('input[accept*="zip"]').setInputFiles({name:'study.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await page.getByText(/2 notes selected · 2 media/).waitFor();
  await submit('Import vault');
  const tree=page.getByRole('navigation',{name:'Vault files'});
  await button(tree,'Index.base').waitFor();
  await button(tree,'Second.png').click();
  await page.locator('.media-detail strong',{hasText:'Second.png'}).waitFor();
  await submit('Close');
  await button(tree,'GIT.canvas').click();
  await page.locator('.board-card img').first().waitFor();
  await click('Done');
  await click('New folder');
  await page.getByLabel('Name',{exact:true}).fill('Archive');
  await submit('Create folder');
  await button(tree,'Archive').waitFor();
  await button(tree,'Index.base').dragTo(button(tree,'Archive'));
  await tree.locator('[title="Archive/Index.base"]').waitFor();
  await button(tree,'Actions for Intro.md').click();
  await submit('Move up');
  await page.getByText('Saved',{exact:true}).waitFor();
  await button(tree,'Actions for Intro.md').click();
  await submit('Move up');
  await page.getByText('Saved',{exact:true}).waitFor();
  await page.reload();
  await tree.locator('[title="Archive/Index.base"]').waitFor();
  await click('read');
  await page.locator('.note-pager .next',{hasText:'Chapter'}).waitFor();
  await click('Site Studio');
  for(const path of ['Intro.md','Docs/Chapter.md','GIT.canvas','Art/Image.png','Art/Second.png'])
    await page.getByLabel(path,{exact:true}).check();
  await page.getByText(/1 reference resolved/).waitFor();
  await click('Preview website');
  const preview=page.frameLocator('iframe[title="Private website preview"]');
  const check=async scope=>{
    await scope.locator('.hero').waitFor();
    const rows=await scope.locator('#rail .site-menu .nav-group').filter({hasText:'Vault folders'}).locator('.nav-link span').allTextContents();
    assert.deepEqual(rows,['Art','Zeta','Docs','GIT']);
    await scope.locator('#rail .site-menu a',{hasText:'Zeta'}).click();
    await scope.locator('.note-pager .next',{hasText:'Alpha'}).click();
    await scope.locator('.shelf-byline a',{hasText:'Docs'}).waitFor();
    await scope.locator('#rail .site-menu a',{hasText:'GIT'}).click();
    await scope.locator('.canvas-node img').first().waitFor();
  };
  await check(preview);
  // Serve the downloaded files in a separate context with no API, session,
  // or fallback to the application's reader directory.
  await click('Static sites & exports');
  await submit('Review package');
  const downloaded=page.waitForEvent('download');
  await submit('Approve & download ZIP');
  const files=unzipSync(await readFile(await (await downloaded).path()));
  const dialog=page.getByRole('dialog',{name:'Static sites & exports'});
  await dialog.getByRole('combobox',{name:'Destination'}).selectOption('vercel');
  await submit('Review package');
  await dialog.getByText('Hosting configuration · vercel.json').click();
  await dialog.locator('pre',{hasText:'outputDirectory'}).waitFor();
  const vercelDownload=page.waitForEvent('download');
  await submit('Approve & download ZIP');
  const archive=await vercelDownload;
  assert.match(archive.suggestedFilename(),/^vaultcms-vercel-[a-f0-9]{12}\.zip$/);
  const vercel=unzipSync(await readFile(await archive.path()));
  for(const [name,data] of Object.entries(files)) assert.deepEqual(vercel['public/'+name],data);
  assert.ok(vercel['vercel.json']);
  await submit('Close');
  const independent=await newPage();
  const missing=await standalone(independent,files);
  await check(independent);
  await independent.waitForFunction(()=>document.querySelector('.canvas-node img')?.naturalWidth>0);
  assert.deepEqual(missing,[]);
  await independent.close();
  await click('Publish website');
  const visitor=await newPage();
  const url=await page.getByText('View site',{exact:true}).getAttribute('href');
  await visitor.goto(url);
  await check(visitor);
  await button(visitor,'Full screen').click();
  await button(visitor,'Exit full screen').click();
  await visitor.goto(url+'#files/Art');
  await button(visitor,'Gallery · 2').click();
  await visitor.locator('.photo-grid button').first().click();
  await button(visitor,'Next').click();
  await visitor.locator('.photo-view strong',{hasText:'Second.png'}).waitFor();
  for(const width of [320,390,768,1360]){
    await visitor.setViewportSize({width,height:844});
    assert.ok(await fits(visitor));
    await page.setViewportSize({width,height:844});
    assert.ok(await fits(page));
  }
  await visitor.keyboard.press('Escape');
  await visitor.locator('.photo-view').waitFor({state:'detached'});
});

test('GitHub Studio approval and opt-in imports keep local and remote changes separate',async t=>{
  const writes=[];
  const repository={name:'example/writing',identity:'demo',
    read:async()=>({ref:'demo',head:'a'.repeat(40),files:[{path:'First.md',text:'Remote'},{path:'New.md',text:'New'}]}),
    commit:async(_base,files,validate)=>{await validate();writes.push(files);return 'b'.repeat(40);}};
  const {page,click,submit,newNote,editor}=await workspace(t,{}, {repository});
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Writing');
  await submit('Create vault');
  await newNote('First','Local');
  repository.vaultId=page.url().match(/#\/vault\/[a-f0-9]{24}\/([a-f0-9]{24})/)[1];
  await page.reload();
  await click('Site Studio');
  await page.getByLabel('First.md',{exact:true}).check();
  await click('Preview website');
  await click('Static sites & exports');
  const dialog=page.getByRole('dialog',{name:'Static sites & exports'});
  await dialog.getByRole('combobox',{name:'Destination'}).selectOption('github');
  await submit('Compare with GitHub');
  await dialog.getByText('Selected paths for GitHub Actions').click();
  assert.deepEqual(JSON.parse(await dialog.getByLabel('Suggested website.json').inputValue()),
    {title:'My site',listed:['First.md'],unlisted:[],noindex:true});
  await dialog.getByText('Compare source').click();
  await dialog.locator('.import-diff ins',{hasText:'Local'}).waitFor();
  assert.equal(writes.length,0);
  assert.ok(await button(dialog,'Approve GitHub commit').isDisabled());
  await page.setViewportSize(mobile);
  assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth));
  await dialog.getByLabel(/Replace 1 changed GitHub/).check();
  await submit('Approve GitHub commit');
  await dialog.getByText(/Saved 1 file/).waitFor();
  assert.deepEqual(writes,[[{path:'First.md',text:'Local'}]]);
  await submit('Close');
  await page.setViewportSize({width:1280,height:840});
  await click('Editor');
  await click('Import files');
  await submit('Compare GitHub files · example/writing');
  const action=page.getByLabel('Action for First.md');
  assert.equal(await action.inputValue(),'skip');
  assert.equal(await page.getByLabel('Action for New.md').inputValue(),'skip');
  await action.selectOption('replace');
  await submit('Import selected (1)');
  await page.getByText(/Imported 1 file privately/).waitFor();
  assert.equal(await editor.innerText(),'Remote');
  assert.equal(await button(page,'New.md').count(),0);
  assert.equal(await page.getByText('View site',{exact:true}).count(),0);
});

test('D1 Studio approval serves a clean mobile reader and withdrawal removes public routes',async t=>{
  const {provider,settings,row,get}=await localD1(t);
  const {page,newPage,click,submit,newNote}=await workspace(t,{}, {publishers:[provider],driver:'disabled'});
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Field notes');
  await submit('Create vault');
  await newNote('Private','Keep this out of D1');
  await newNote('Trail','# Field research\n\nSurvey methods');
  provider.vaultId=page.url().match(/#\/vault\/[a-f0-9]{24}\/([a-f0-9]{24})/)[1];
  await click('Site Studio');
  await page.getByLabel('Trail.md',{exact:true}).check();
  await click('Preview website');
  await click('Static sites & exports');
  const dialog=page.getByRole('dialog',{name:'Static sites & exports'});
  await dialog.getByRole('combobox',{name:'Destination'}).selectOption('d1');
  await dialog.getByText(/1 MiB maximum/).waitFor();
  await submit('Review package');
  const address=settings.origin+'/s/'+settings.slug;
  await dialog.getByText('Review package · '+address).waitFor();
  await dialog.getByText('Exact public content').click();
  const content=await dialog.locator('pre').first().textContent();
  assert.match(content,/Survey methods/);
  assert.doesNotMatch(content,/Keep this out/);
  assert.equal(row().body,null);
  await submit('Approve & publish');
  await dialog.getByText(/live · Revision/).waitFor();
  const visitor=await newPage({viewport:mobile});
  await visitor.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==settings.origin) return route.abort();
    const response=await get(url.pathname+url.search);
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),
      body:Buffer.from(await response.arrayBuffer())});
  });
  await visitor.goto(address);
  await visitor.locator('.shelf-list a').first().click();
  await visitor.locator('article.md',{hasText:'Survey methods'}).waitFor();
  assert.equal(visitor.url(),address+'/n/'+JSON.parse(row().body).notes[0].id);
  await visitor.reload();
  await visitor.locator('article.md',{hasText:'Survey methods'}).waitFor();
  assert.equal(await visitor.locator('link[rel=canonical]').getAttribute('href'),visitor.url());
  assert.ok(await fits(visitor));
  await submit('Review withdrawal');
  await dialog.getByText(/reader will return 404/).waitFor();
  await submit('Confirm withdrawal');
  await dialog.getByText(/withdrawn · Withdrawal/).waitFor();
  assert.equal((await visitor.reload()).status(),404);
});

test('independent Cloudflare workflow requires approval, reports pending status and withdraws from History',async t=>{
  let current=null,ready=false;
  const uploads=[];
  const publisher={kind:'pages',initial:null,maxFileBytes:25*1024**2,
    inspect:async()=>({projectId:'example',origin:'https://example.pages.dev',current,branch:'main'}),
    upload:async files=>{
      uploads.push(files.map(f=>f.name));
      return async()=>current=randomUUID();
    },
    status:async()=>ready?'success':'pending',remove:async()=>{}};
  const {page,click,submit,newNote}=await workspace(t,{}, {publishers:[publisher],driver:'disabled'});
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Cloud');
  await submit('Create vault');
  await newNote('First','# Sample chapter');
  publisher.vaultId=page.url().match(/#\/vault\/[a-f0-9]{24}\/([a-f0-9]{24})/)[1];
  await click('Site Studio');
  await page.getByLabel('First.md',{exact:true}).check();
  await click('Preview website');
  await click('Static sites & exports');
  const dialog=page.getByRole('dialog',{name:'Static sites & exports'});
  const choose=()=>dialog.getByRole('combobox',{name:'Destination'}).selectOption('pages');
  await choose();
  await submit('Review package');
  await dialog.getByText(/Review package · https:\/\/example\.pages\.dev/).waitFor();
  await page.setViewportSize(mobile);
  assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth));
  assert.equal(uploads.length,0);
  await submit('Approve & publish');
  await dialog.getByText(/pending · Revision/).waitFor();
  assert.ok(uploads[0].includes('site.json'));
  ready=true;
  await submit('Refresh status');
  await dialog.getByText(/live · Revision/).waitFor();
  await submit('Close');
  await page.setViewportSize({width:1280,height:840});
  await click('History');
  await click('Manage external sites');
  await choose();
  await submit('Review withdrawal');
  assert.equal(uploads.length,1);
  await submit('Confirm withdrawal');
  await dialog.getByText(/withdrawn · Withdrawal/).waitFor();
  assert.deepEqual(uploads[1],['index.html']);
  assert.equal(await page.getByText('View site',{exact:true}).count(),0);
});

test('floating map explains shortest paths without private or unlisted intermediates',async t=>{
  const {page,click,submit,newPage}=await workspace(t);
  await click('Import vault');
  await page.getByLabel('Vault name').fill('Network');
  const zip=zipSync(Object.fromEntries(Object.entries({
    Start:'[[Middle]] [[Hidden]] [[Private]]',Middle:'[[End]]',End:'Finish',Hidden:'[[End]]',Private:'[[End]]',Island:'Disconnected',
  }).map(([name,links])=>[name+'.md',strToU8(`# ${name}\n\n${links}`)])));
  await page.locator('input[accept*="zip"]').setInputFiles({name:'notes.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await submit('Import vault');
  await page.locator('button[title="Start.md"]').first().click();
  async function explore(scope, inPreview=false){
    await button(scope,'Open floating graph').click();
    // The panel slides into position, including inside the scaled Studio iframe.
    await scope.locator('.vault-map > section').evaluate(async panel=>{
      await Promise.all(panel.getAnimations().map(animation=>animation.finished));
    });
    const search=scope.getByLabel('Find a connection');
    const result=scope.locator('.map-results button').filter({hasText:/^End\.md$/});
    if (inPreview) {
      await search.fill('End');
      await search.press('ArrowDown');
      assert.ok(await result.evaluate(el=>el===document.activeElement));
      await result.press('Enter');
      await scope.locator('.map-steps').waitFor();
      await button(scope,'Clear focus').click();
      await scope.locator('.map-steps').waitFor({state:'detached'});
    }
    await search.fill('End');
    if (inPreview) assert.deepEqual(await page.locator('.site-stage').evaluate(stage=>
      [stage.scrollLeft,stage.scrollTop]),[0,0]);
    await result.click();
    await scope.locator('.map-info').getByText(/2 links · shortest connection/).waitFor();
    assert.match(await scope.locator('.map-steps').innerText(),/Middle/);
  }
  await explore(page);
  await page.getByLabel('Find a connection').fill('Island');
  await page.keyboard.press('Enter');
  await page.getByText('No link path found.').waitFor();
  assert.ok(await button(page,'Open selected note').evaluate(el=>el===document.activeElement));
  await click('Toggle pinned note');
  assert.equal(await button(page,'Toggle pinned note').getAttribute('aria-pressed'),'true');
  await page.keyboard.press('Escape');
  assert.ok(await button(page,'Open floating graph').evaluate(el=>el===document.activeElement));
  await click('Site Studio');
  assert.equal(await page.locator('.vault-map').count(),0);
  for(const name of ['Start','Middle','End','Hidden'])await page.getByLabel(name+'.md',{exact:true}).check();
  await page.getByText('Unlisted notes · 0').click();
  await page.getByLabel('Make unlisted: Hidden.md').check();
  await click('Navigation');
  await page.getByLabel('Floating knowledge graph').check();
  await click('Preview website');
  const preview=page.frameLocator('iframe[title="Private website preview"]');
  await preview.locator('.shelf-list a',{hasText:'Start'}).first().click();
  await preview.locator('article.md h1',{hasText:'Start'}).waitFor();
  await explore(preview,true);
  await click('Publish website');
  const visitor=await newPage({viewport:mobile,reducedMotion:'reduce'});
  await visitor.goto(await page.getByText('View site',{exact:true}).getAttribute('href'));
  await visitor.locator('.shelf-list a',{hasText:'Start'}).first().click();
  await visitor.locator('article.md h1',{hasText:'Start'}).waitFor();
  await explore(visitor);
  assert.doesNotMatch(await visitor.locator('.vault-map').textContent(),/Private|Hidden|Island/);
  await button(visitor,'Open selected note').click();
  await visitor.locator('article.md h1',{hasText:'End'}).waitFor();
  assert.ok(await fits(visitor));
  await button(visitor,'Return to first note').click();
  await visitor.locator('article.md h1',{hasText:'Start'}).waitFor();
});

test('existing vault import compares source, skips unchanged paths and renders Canvas arrows',async t=>{
  const {page,click,editor,newNote,publicOrigin}=await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Garden');
  await button(page.getByRole('dialog'),'Create vault').click();
  await newNote('Guide/Map','Original');
  await click('Site Studio');
  await page.getByLabel('Guide/Map.md',{exact:true}).check();
  await click('Preview website');
  await click('Publish website');
  const site=new URL(await page.getByText('View site',{exact:true}).getAttribute('href')).searchParams.get('site');
  await click('Editor');
  const state=page.locator('.vault-row').filter({has:page.locator('button[title="Guide/Map.md"]')}).locator('.file-state');
  await state.waitFor();
  assert.equal(await state.getAttribute('title'),'Live path · selected');
  const board={nodes:['a','b'].map((id,i)=>({id,x:0,y:i*260,width:220,height:120,type:'text',text:id})),
    edges:[{id:'line',fromNode:'a',toNode:'b',fromEnd:'arrow',toEnd:'none',label:'Up'}]};
  const zip=zipSync({'Guide/Map.md':strToU8('After'),'Guide/Trail.md':strToU8('New'),
    'Map.canvas':strToU8(JSON.stringify(board)),'Table.base':strToU8('views: [{type: list}]'),'.obsidian/private.md':strToU8('Hidden')});
  async function load(){
    await click('Import files');
    await page.locator('.import-drop input[accept]').setInputFiles({name:'Garden.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  }
  await load();
  const action=page.getByLabel('Action for Guide/Map.md');
  await action.waitFor();
  assert.equal(await action.inputValue(),'skip');
  await page.getByText('Compare source').click();
  await page.locator('.import-diff ins',{hasText:'After'}).waitFor();
  assert.equal(await page.getByLabel('Current · Guide/Map.md').inputValue(),'Original');
  await action.selectOption('replace');
  await click('Import selected (4)');
  await page.getByText(/Imported 4 files privately/).waitFor();
  assert.equal(await editor.innerText(),'After');
  assert.equal(await state.getAttribute('title'),'Live path · unpublished changes');
  const live=await (await page.request.get(`${publicOrigin}/api/v1/sites/${site}`)).json();
  assert.equal(live.notes.length,1);
  assert.equal(live.notes[0].text,'Original');
  await page.reload();
  await state.waitFor();
  assert.equal(await state.getAttribute('title'),'Live path · unpublished changes');
  await load();
  await page.getByText(/4 unchanged/).waitFor();
  assert.ok(await button(page,'Import selected (0)').isDisabled());
  await click('Close');
  await click('Canvas');
  const edge=page.locator('.react-flow__edge-path').first();
  await edge.waitFor({state:'attached'});
  assert.match(await edge.getAttribute('d'),/^M 110,128 C/);
  assert.match(await edge.getAttribute('marker-start'),/^url/);
  await page.locator('.react-flow__edge-interaction').first().dispatchEvent('click');
  await page.getByLabel('Connection label').waitFor();
  assert.equal(await page.getByLabel('Arrow').inputValue(),'start');
  await page.getByLabel('Line routing').selectOption('elbow');
  await page.getByLabel('Arrow').selectOption('both');
  assert.match(await edge.getAttribute('d'),/ Q /);
  assert.match(await edge.getAttribute('marker-end'),/^url/);
  await click('Obsidian');
  await click('Generate Obsidian code');
  const token=await page.getByLabel('Temporary access code').inputValue();
  assert.equal(token.length,43);
  const url=new URL('/api/v1/obsidian/canvas',page.url()).href;
  const opts={headers:{Authorization:'Bearer '+token}};
  assert.equal((await (await page.request.get(url,opts)).json()).path,'Map.canvas');
  await click('Disconnect Obsidian');
  await page.getByLabel('Temporary access code').waitFor({state:'hidden'});
  await button(page,'Disconnect Obsidian').waitFor({state:'hidden'});
  assert.equal((await page.request.get(url,opts)).status(),404);
  await click('Close');
  await click('File tools');
  await click('Import files');
  await page.locator('.import-drop').waitFor();
  await page.getByLabel('Destination folder').selectOption('Guide');
  await page.locator('.import-drop input[accept]').setInputFiles([
    {name:'Map.md',mimeType:'text/markdown',buffer:Buffer.from('![[missing.png]]')},
    ...['first.png','second.png'].map(name=>({name,mimeType:'image/png',buffer:png})),
  ]);
  await action.selectOption('copy');
  await page.getByText(/1 unresolved reference/).waitFor();
  await page.getByLabel('Upload after documents').check();
  await page.route('**/media?name=second.png*',r=>r.fulfill({status:503,json:{error:'Upload interrupted.'}}));
  await click('Import selected (3)');
  await page.getByText(/Saved 1 document.*1 of 2 attachments/).waitFor();
  await page.reload();
  await page.locator('button[title="Guide/Map copy.md"]').first().waitFor({state:'attached'});
});

test('login is isolated, replaces the address and never refers private assets to the slug',async t=>{
  const {origin,page,credentials,codes}=await openBrowser(t);
  assert.equal(await page.locator('script[src],link[rel=modulepreload]').count(),0);
  const refs=[];
  page.on('request',req=>refs.push(req.headers().referer));
  await page.getByLabel('Email').fill(credentials.email);
  await page.getByLabel('Password').fill(credentials.password);
  await page.getByLabel('Authenticator or recovery code').fill(codes.pop());
  await button(page,'Sign in').click();
  await button(page,'Create vault').waitFor();
  assert.equal(new URL(page.url()).pathname,'/');
  assert.ok(!JSON.stringify(refs).includes(credentials.slug));
  await page.getByLabel('Account menu').click();
  await button(page,'Account security').click();
  await page.getByText(/7 recovery codes left/).waitFor();
  assert.equal((await page.request.get(origin+'/login')).status(),404);
});

test('account security revokes another browser and signs out every remaining session',async t=>{
  const {origin,page,newPage,credentials,codes}=await openBrowser(t);
  const other=await newPage();
  async function signIn(tab) {
    await tab.getByLabel('Email').fill(credentials.email);
    await tab.getByLabel('Password').fill(credentials.password);
    await tab.getByLabel('Authenticator or recovery code').fill(codes.pop());
    await button(tab,'Sign in').click();
    await button(tab,'Create vault').waitFor();
  }
  await signIn(page);
  await other.goto(origin+'/'+credentials.slug);
  await signIn(other);
  const me=async tab=>(await tab.request.get(origin+'/api/v1/auth/me')).status();
  await page.getByLabel('Account menu').click();
  await button(page,'Account security').click();
  const dialog=page.getByRole('dialog');
  await dialog.getByText(/6 recovery codes left/).waitFor();
  await button(dialog,'Revoke access').click();
  await dialog.getByText('Device signed out.',{exact:true}).waitFor();
  await button(dialog,'Revoke access').waitFor({state:'detached'});
  assert.equal(await me(other),401);
  assert.equal((await other.request.get(origin+'/')).status(),404);
  assert.equal(await me(page),200);
  await button(dialog,'Close').click();
  await other.goto(origin+'/'+credentials.slug);
  await signIn(other);
  await page.getByLabel('Account menu').click();
  page.once('dialog',d=>d.accept());
  const done=page.waitForResponse(r=>r.url()===origin+'/api/v1/auth/logout-all');
  await button(page,'Sign out everywhere').click();
  assert.equal((await done).status(),204);
  assert.equal(await me(other),401);
  assert.equal(await me(page),401);
});

test('saved items refresh resolves two-tab conflicts without losing typed input or overwriting bookmarks',async t=>{
  const {page,click,submit,newNote}=await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Research');
  await submit('Create vault');
  await newNote('Start','# Draft');
  const other=await page.context().newPage();
  await other.goto(page.url());
  await button(other,'Searches & bookmarks').click();
  await click('Searches & bookmarks');
  await page.getByLabel('Search expression').fill('tag:lesson');
  await page.getByLabel('Save as').fill('My filter');
  await other.getByLabel('Save as').fill('Read later');
  await button(other,'Bookmark in new collection').click();
  await other.getByText('Read later',{exact:true}).waitFor();
  await other.close();
  await submit('Save search');
  await page.getByText(/Saved items changed/).waitFor();
  assert.ok(await button(page,'Save search').isDisabled());
  await page.setViewportSize(mobile);
  await submit('Refresh saved items');
  await page.getByText('Read later',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Search expression').inputValue(),'tag:lesson');
  assert.equal(await page.getByLabel('Save as').inputValue(),'My filter');
  assert.equal(await page.getByText('My filter',{exact:true}).count(),0);
  assert.ok(await fits(page));
  await submit('Save search');
  await page.getByText('My filter',{exact:true}).waitFor();
  await submit('Close');
  await page.setViewportSize({width:1280,height:840});
  await page.reload();
  await click('Searches & bookmarks');
  for(const name of ['Read later','My filter']) await page.getByText(name,{exact:true}).waitFor();
});

test('private writing tools, saved library, visual Canvas and Base and authored branches', async t => {
  const { page, click, submit, newNote, editor } = await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Guides');
  await submit('Create vault');
  await newNote('Guide', 'Intro #lesson');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/hea');
  await page.locator('.cm-tooltip-autocomplete').getByText('Heading').click();
  await editor.getByText('## Heading').waitFor();
  await click('Bold');
  await editor.getByText('## **Heading**').waitFor();
  await page.getByText('Saved', { exact: true }).waitFor();
  await click('Revision history');
  await page.getByLabel('Compare with current text').check();
  await page.locator('.revision-diff .added').first().waitFor();
  await submit('Close');
  await click('Searches & bookmarks');
  await page.getByLabel('Search expression').fill('is:orphan tag:lesson');
  await page.getByLabel('Save as').fill('Private filter');
  await submit('Save search');
  await page.getByText('Private filter', { exact: true }).waitFor();
  await page.getByLabel('Save as').fill('Read later');
  await submit('Bookmark in new collection');
  await page.getByText('Read later', { exact: true }).waitFor();
  await submit('Close');
  await click('Canvas & Bases');
  await page.getByLabel('New file path').fill('Course');
  await click('New Canvas');
  await click('Add file');
  await page.getByText('Lesson step', { exact: true }).click();
  await page.getByLabel('Step title').fill('Getting started');
  await page.getByLabel('Question').fill('Where to start?');
  await page.getByLabel('Answer').fill('Open the guide.');
  await click('Add text');
  await page.getByLabel('Card text').fill('Optional topic');
  await page.getByLabel('Selected card').selectOption({ index: 0 });
  await page.getByRole('combobox', { name: 'Connect to', exact: true }).selectOption({ index: 1 });
  await click('Connect cards');
  await page.getByLabel('Optional branch choice').fill('Take the detour');
  await click('File tools');
  await page.getByLabel('New file path').fill('Reading');
  await click('New Base');
  await page.locator('.base-results tbody a',{hasText:'Guide'}).waitFor();
  await page.getByLabel('View name').fill('Course list');
  await page.getByLabel('Layout').selectOption('cards');
  await page.getByLabel('Filter by tag').selectOption({label:'#lesson'});
  assert.equal(await page.getByLabel('View filter').inputValue(),'file.hasTag("lesson")');
  await page.locator('.base-results .base-cards a',{hasText:'Guide'}).waitFor();
  await page.getByLabel('Search records').fill('nothing');
  await page.getByText('No matching notes.').waitFor();
  await page.getByLabel('Search records').clear();
  await click('Add view');
  await page.getByLabel('View name').fill('Table view');
  await click('Done');
  await page.getByText(/Files saved privately/).waitFor();
  await page.reload();
  await click('Searches & bookmarks');
  await page.getByText('Read later', { exact: true }).waitFor();
  await submit('is:orphan tag:lesson');
  await button(page.locator('.explorer'), 'Guide.md').waitFor();
  await click('Site Studio');
  for (const label of ['Guide.md', 'Course.canvas', 'Reading.base', 'Guide readers through cards in file order']) {
    await page.getByLabel(label, { exact: true }).check();
  }
  await click('Preview website');
  await page.getByText('Review public content', { exact: true }).click();
  const review = page.locator('.site-health').last();
  assert.doesNotMatch(await review.textContent(), /Private filter|Read later|Where to start|Take the detour/);
  assert.match(await review.textContent(), /Course list.*Table view/s);
  await page.getByLabel('Publish authored lessons').check();
  await click('Preview website');
  const preview = page.frameLocator('iframe[title="Private website preview"]');
  await preview.locator('.board-preview .text-link').click();
  await preview.getByText('Where to start?').first().waitFor();
  await preview.locator('.guide-choice-reference', { hasText: 'Take the detour' }).first().click();
  await preview.locator('.guide-progress', { hasText: 'Optional branch' }).waitFor();
});

test('Canvas size recovery preserves source history, links and custom fields across a failed save',async t=>{
  const {page,click,submit}=await workspace(t);
  const board={nodes:[
    {id:'group',type:'group',x:0,y:0,width:-12,height:22,label:'Team',plugin:{color:'sea'}},
    {id:'one',type:'text',x:140,y:0,width:240,height:140,text:'One'},
    {id:'two',type:'text',x:450,y:0,width:240,height:140,text:'Two'},
  ],edges:[{id:'link',fromNode:'one',toNode:'two'}],other:42};
  const source=JSON.stringify(board);
  const zip=zipSync({'Guide.md':strToU8('# Guide'),'Work/Test.canvas':strToU8(source),'Other.base':strToU8('views: [{type: list}]')});
  await click('Import vault');
  await page.getByLabel('Vault name').fill('Sizes');
  await page.locator('input[accept*="zip"]').setInputFiles({name:'sizes.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await submit('Import vault');
  await click('Canvas & Bases');
  const switchTo=async name=>{
    await click('Open file');
    await page.getByLabel('Search Canvas and Base files').fill(name);
    await page.keyboard.press('Enter');
  };
  await switchTo('Test.canvas');
  assert.equal(await page.getByLabel('Canvas JSON').inputValue(),source);
  let writes=0;
  await page.route('**/canvas',async route=>{
    if(route.request().method()==='PUT' && !writes++) return route.abort();
    await route.continue();
  });
  await click('Repair sizes');
  await page.locator('.react-flow__edge-path').waitFor({state:'attached'});
  await page.getByText(/Retrying automatically/).waitFor();
  await page.getByLabel('All changes saved').waitFor();
  assert.equal(writes,2);
  await click('File tools');
  await click('File history');
  await page.locator('dialog summary').first().click();
  assert.equal(await page.getByLabel('Saved source').first().inputValue(),source);
  await submit('Close');
  await page.reload();
  await page.locator('.react-flow__edge-path').waitFor({state:'attached'});
  await click('File tools');
  await click('Edit source');
  board.nodes[0].width=110;
  board.nodes[0].height=64;
  assert.deepEqual(JSON.parse(await page.getByLabel('Canvas JSON').inputValue()),board);
  await click('Visual editor');
  await click('Card inspector');
  await page.getByLabel('Selected card').selectOption('one');
  await page.getByText('Position & size',{exact:true}).click();
  const width=page.locator('.geometry').getByLabel('width');
  await width.fill('-12');
  await width.press('Control+s');
  await page.getByLabel('All changes saved').waitFor();
  assert.equal(await width.inputValue(),'110');
  await page.reload();
  await page.locator('.react-flow__node[data-id="one"]').waitFor();
  assert.equal(await page.locator('.react-flow__node[data-id="one"]').evaluate(n=>n.offsetWidth),110);
  await switchTo('Other.base');
  await page.locator('.base-results li').waitFor();
  await page.setViewportSize(mobile);
  assert.ok(await fits(page));
  await page.reload();
  await page.locator('.base-results li').waitFor();
  // Simulate a committed write whose response was lost. Preserve the newer
  // value through the resulting revision mismatch, including on exit.
  await page.route('**/canvas',async route=>{
    if(route.request().method()!=='PUT') return route.continue();
    assert.equal((await route.fetch()).status(),200);
    await route.abort();
  },{times:1});
  await page.getByLabel('View name').fill('First save');
  await page.keyboard.press('Control+s');
  await page.getByText(/Retrying automatically/).waitFor();
  await page.getByLabel('View name').fill('Later edit');
  await click('Done');
  await page.getByText(/Files saved privately/).waitFor();
  await click('Canvas');
  await page.getByLabel('View name').waitFor();
  assert.equal(await page.getByLabel('View name').inputValue(),'Later edit');
});

test('Canvas workspace supports gestures, autosave, history, trash and concurrent owner tabs', async t => {
  const { origin, page, newPage, click, submit, newNote } = await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Sketches');
  await submit('Create vault');
  await newNote('Reference', 'Owner-only **material**');
  await click('Canvas');
  await page.getByLabel('New file path').fill('Shared');
  await click('New Canvas');
  await click('Add file');
  await page.locator('.board-card .prose strong', { hasText: 'material' }).waitFor();
  await click('Add text');
  const cards = page.locator('.board-card');
  const saved = scope => scope.locator('.canvas-status', { hasText: /^Saved$/ }).waitFor();
  const text = page.getByRole('textbox', { name: 'Card text', exact: true });
  await text.fill('**Sketch**');
  await cards.locator('strong', { hasText: 'Sketch' }).waitFor();
  await click('Purple');
  await click('Snap to grid');
  await click('Fullscreen');
  await click('Exit fullscreen');
  await click('Fit board');
  const drag = async (from, to) => {
    const a = await from.boundingBox();
    await page.mouse.move(a.x + a.width/2, a.y + a.height/2);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
  };
  const area = await page.locator('.board-surface').boundingBox();
  await drag(cards.nth(1).locator('.card-title'), { x: area.x + area.width - 170, y: area.y + 100 });
  const handle = await cards.nth(1).getByLabel('Connect left').boundingBox();
  await drag(cards.first().getByLabel('Connect right'), { x: handle.x + handle.width/2, y: handle.y + handle.height/2 });
  await page.locator('.react-flow__edge-path').waitFor();
  assert.match(await page.locator('.react-flow__edge-path').getAttribute('d'), /C/i);
  await click('Fit board');
  await page.keyboard.press('Control+a');
  await click('Align top');
  await click('Copy cards');
  await click('Paste cards');
  await page.getByText(/4 cards · 2 connections/).waitFor();
  await click('Undo');
  await page.getByText(/2 cards · 1 connection/).waitFor();
  await click('Redo');
  await page.getByText(/4 cards · 2 connections/).waitFor();
  await click('Undo');
  await saved(page);
  await page.reload();
  await cards.nth(1).waitFor();
  await cards.nth(1).locator('strong').dblclick();
  await page.getByLabel('Inline Markdown').fill('Revised');
  await page.keyboard.press('Escape');
  await saved(page);
  await click('File tools');
  await click('File history');
  await page.locator('dialog summary').first().click();
  page.once('dialog', dialog => dialog.accept());
  await submit('Restore version');
  await cards.locator('strong', { hasText: 'Sketch' }).waitFor();
  await saved(page);
  page.once('dialog', dialog => dialog.accept());
  await click('File tools');
  await click('Delete file');
  await click('File trash (1)');
  await submit('Restore file');
  await cards.nth(1).waitFor();
  const guest = await page.context().newPage();
  await guest.goto(page.url());
  await guest.locator('.board-card').first().waitFor();
  assert.equal(await button(guest, 'Share').count(), 0);
  await button(guest,'Card inspector').click();
  await guest.locator('.board-index').getByText('Sketch',{exact:true}).click();
  await guest.getByRole('textbox', { name: 'Card text', exact: true }).fill('Shared update');
  await saved(guest);
  await cards.getByText('Shared update').waitFor();
  await click('Card inspector');
  await page.getByLabel('Selected card').selectOption({label:'2. Shared update'});
  await text.fill('Owner edit');
  await saved(page);
  await guest.locator('.board-card').getByText('Owner edit').waitFor();
  // Hold the guest's next PUT until a competing owner write has committed.
  async function concurrentEdit(value, editOwner) {
    const held = Promise.withResolvers(), release = Promise.withResolvers(), sent = Promise.withResolvers();
    const intercept = async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      held.resolve();
      await release.promise;
      try { await route.continue(); }
      finally { sent.resolve(); }
    };
    await guest.route('**/api/v1/workspaces/*/vaults/*/canvas', intercept);
    try {
      await guest.getByRole('textbox', { name: 'Card text', exact: true }).fill(value);
      await Promise.race([held.promise, new Promise((_, reject) => {
        AbortSignal.timeout(15000).onabort = () => reject(Error('No guest save'));
      })]);
      await editOwner();
      await saved(page);
    } finally { release.resolve(); }
    await sent.promise;
    await guest.unroute('**/api/v1/workspaces/*/vaults/*/canvas', intercept);
  }
  await concurrentEdit('Guest revised', async () => {
    await page.getByLabel('Selected card').selectOption({ index: 0 });
    await click('Green');
  });
  await saved(guest);
  await cards.getByText('Guest revised').waitFor();
  assert.equal(await button(page, 'Green').getAttribute('aria-pressed'), 'true');
  await page.getByLabel('Selected card').selectOption({ index: 1 });
  await concurrentEdit('Guest competing edit', () => text.fill('Owner competing edit'));
  const review = guest.getByRole('dialog', { name: 'Review conflicting edits' });
  assert.match(await review.getByLabel('Your edits').inputValue(), /Guest competing edit/);
  assert.match(await review.getByLabel('Latest saved version').inputValue(), /Owner competing edit/);
  await button(review, 'Use saved').click();
  await button(review, 'Apply choices').click();
  await guest.locator('.board-card').getByText('Owner competing edit').waitFor();
  await guest.close();
  await page.setViewportSize(mobile);
  assert.ok(await fits(page));
  await click('Hide details');
  assert.ok((await page.locator('.board-surface').boundingBox()).width >= 380);
});

test('anonymous root and old hash routes do not serve an app',async t=>{
  const {origin,page}=await openBrowser(t);
  for(const path of ['/','/#/signup','/#/login','/admin','/index.html']){
    assert.equal((await page.goto(origin+path)).status(),404);
    assert.equal(await page.locator('form').count(),0);
    await page.goto('about:blank');
  }
});

test('dashboard favorites, search, appearance, Studio and workspace switching', async (t) => {
  const { page, click, submit, editor, newNote } = await workspace(t);
  await page.getByText('Start with a vault').waitFor();
  await page.getByLabel('Appearance').selectOption('dark');
  await page.locator('html[data-theme=dark]').waitFor({ state: 'attached' });
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Field notes');
  await submit('Create vault');
  await newNote('First', 'Earlier note');
  await newNote('Walks/Coast', 'By the lighthouse');
  await click('Favorite Walks/Coast.md');
  await page.locator('.star[aria-pressed=true]').waitFor();
  await click('Toggle explorer');
  await page.locator('.explorer').waitFor({ state: 'hidden' });
  await click('Toggle note details');
  await page.locator('.inspector').waitFor({ state: 'hidden' });
  await page.getByText('My vaults', { exact: true }).click();
  await page.locator('.note-row').first().getByText('Coast').waitFor();
  const week=page.getByRole('group',{name:'Filter notes by last update'});
  assert.equal(await week.getByRole('button').count(),7);
  await week.locator('button:enabled').last().click();
  assert.equal(await week.locator('[aria-pressed=true]').count(),1);
  await click('Clear day');
  assert.equal(await week.locator('[aria-pressed=true]').count(),0);
  await page.reload();
  await page.locator('html[data-theme=dark]').waitFor({ state: 'attached' });
  await page.locator('.star[aria-pressed=true]').waitFor();
  await click('Toggle navigation');
  await page.locator('.sidebar').waitFor({ state: 'hidden' });
  await click('Toggle navigation');
  await page.getByRole('button', { name: /^Favorites/ }).click();
  await page.getByText('Starred notes').waitFor();
  assert.equal(await page.locator('.note-row').count(), 1);
  await page.locator('.note-row a').click();
  await editor.getByText('By the lighthouse').waitFor();
  await page.getByText('My vaults', { exact: true }).click();
  await click('Favorite Walks/Coast.md');
  await page.locator('.star[aria-pressed=true]').waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+k');
  const search = page.getByLabel('Find a vault, note path or website');
  await search.fill('Walks/');
  await search.press('Enter');
  await editor.getByText('By the lighthouse').waitFor();
  await page.getByText('My vaults', { exact: true }).click();
  await page.getByRole('link', { name: 'New note' }).click();
  await page.getByLabel('Note path').fill('Third');
  await submit('Create note');
  await button(page, 'Open tab Third.md').waitFor();
  await page.reload();
  await button(page, 'Open tab Third.md').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByText('My vaults', { exact: true }).click();
  await page.getByLabel('Appearance').selectOption('light');
  await page.locator('html[data-theme=light]').waitFor({ state: 'attached' });
  await page.setViewportSize(mobile);
  await page.locator('.note-row').first().waitFor();
  assert.equal(await fits(page), true);
  await click('Open navigation');
  await click('Websites');
  await page.getByRole('heading', { name: 'Websites', level: 1 }).waitFor();
  await page.getByRole('article').getByRole('link', { name: 'Site Studio' }).click();
  await page.getByLabel('Site title').waitFor();
  assert.equal(await fits(page), true);
  await page.getByText('My vaults', { exact: true }).click();
  await click('Open navigation');
  await click('New workspace');
  await page.getByLabel('Workspace name').fill('Other');
  await submit('Create workspace');
  await page.getByText('Start with a vault').waitFor();
  assert.equal(await page.locator('.note-row').count(), 0);
  await click('Open navigation');
  await page.getByRole('combobox', { name: 'Workspace', exact: true }).selectOption({ label: 'Personal' });
  await page.locator('.note-row').first().getByText('Third').waitFor();
});

test('workspace links, navigation, recovery, templates and mobile layout', async (t) => {
  const { origin, page, click, submit, editor, newNote } = await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Notebook');
  await submit('Create vault');
  await newNote('Folder/Start', '---\ntags: [learning]\nstatus: review\n---\n# First chapter\n\nSee [[Second]] #read');
  await page.reload();
  await editor.getByText('# First chapter').waitFor();
  const text = 'Only in the private vault';
  await newNote('Second', text);
  await click('Start.md');
  const explorer = page.locator('.explorer');
  const second = button(explorer, 'Second.md');
  await page.locator('.inspector').getByText('review').waitFor();
  await click('#learning');
  await second.waitFor({ state: 'hidden' });
  await page.getByLabel('Search notes').fill('');
  await click('Folder');
  await button(explorer, 'Start.md').waitFor({ state: 'hidden' });
  await click('Folder');
  await click('First chapter');
  await click('Focus mode');
  await explorer.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await explorer.waitFor();
  await click('split');
  await click('Second');
  await editor.getByText(text).waitFor();
  await page.locator('.inspector').getByText('Backlinks · 1').waitFor();
  await page.keyboard.press('Control+k');
  await page.getByLabel('Find a command').fill('Graph');
  await page.getByLabel('Find a command').press('Enter');
  await page.locator('.network line').waitFor({ state: 'attached' });
  await click('Local graph');
  await button(page.locator('.network'), 'Folder/Start.md').click();
  await page.keyboard.press('Control+o');
  await page.getByLabel('Find a note').fill('second');
  await page.getByLabel('Find a note').press('Enter');
  await button(page, 'Open tab Second.md').waitFor();
  await click('write');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(' edit');
  await page.getByText('Saved', { exact: true }).waitFor();
  await click('Revision history');
  await page.locator('dialog pre').getByText(text, { exact: true }).waitFor();
  await click('Restore text');
  await editor.getByText(text, { exact: true }).waitFor();
  await second.dragTo(button(explorer, 'Folder'));
  await button(page, 'Open tab Folder/Second.md').waitFor();
  page.once('dialog', (dialog) => dialog.accept());
  await click('Delete note');
  await click('Trash (1)');
  await page.getByLabel('Restore to').fill('Second.md');
  await click('Restore note');
  await editor.getByText(text, { exact: true }).waitFor();
  await newNote('Templates/Daily', 'My day: {{date}} / {{title}}');
  await click('Daily note');
  await editor.getByText(/My day: (\d{4}-\d{2}-\d{2}) \/ \1/).waitFor();
  await click('Daily note');
  await page.setViewportSize(mobile);
  assert.equal(await fits(page), true);
  await page.getByText('My vaults', { exact: true }).click();
  await page.locator('.identity summary').click();
  page.once('dialog', (dialog) => dialog.accept());
  await click('Sign out everywhere');
  await page.getByText(/Session closed/).waitFor();
  assert.equal((await page.request.get(`${origin}/api/v1/workspaces`)).status(), 401);
});

test('PDF drop, generated audio and video previews', async (t) => {
  const { page, newPage, click, submit, editor, newNote } = await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Attachments');
  await submit('Create vault');
  await newNote('Samples', '# Media\n\n');
  const doc = await newPage();
  await doc.setContent('<p>Test document</p>');
  const pdf = await doc.pdf();
  await doc.close();
  const transfer = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(bytes)], 'example.pdf', { type: 'application/pdf' }));
    return data;
  }, Array.from(pdf));
  await editor.dispatchEvent('drop', { dataTransfer: transfer });
  await page.getByText('Uploaded 1 of 1 files.').waitFor();
  await page.locator('.media-detail iframe').waitFor();
  await click('Insert into note');
  await page.getByText('Saved', { exact: true }).waitFor();
  await click('Media library');
  // Two solid blue frames, generated with ffmpeg -f lavfi -i color=c=blue:s=64x64:r=2:d=1
  // -c:v libvpx -flags:v +bitexact -fflags +bitexact example.webm. Fixed duration and seek table.
  const webm = Buffer.from(`
    GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAHjEU2bdLpNu4tTq4QVSalmU
    6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggETTbuMU6uEHFO7a1OsggHN7AEAAAAAAABZAAAAAAAAAA
    AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
    AAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiECPQAAAAAAAFlSua8iuAQAA
    AAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhB3NZQDgkLCBQLqBQJqBAlWwh
    FW5gQESVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQV
    RJT05Eh5MwMDowMDowMS4wMDAwMDAwMDAAH0O2deDngQCjw4EAAICQAwCdASpAAEAAAEcIhYWIhYSIAgICdao
    D+AIG6EFcMdITAFVYAP7/TRL//FhX8WFfxYV/8WFf/PzO7cX85gCjloEB9ADRAQAFEKwAGAAYWC/0AAiOgAAc
    U7trkbuPs4EAt4r3gQHxggFo8IED
  `, 'base64');
  // One second of unsigned 8-bit PCM silence.
  const wav = Buffer.alloc(44 + 8000, 128);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(8000, 40);
  await page.getByLabel('Upload media').setInputFiles([
    { name: 'silence.wav', mimeType: 'audio/wav', buffer: wav },
    { name: 'video.webm', mimeType: 'video/webm', buffer: webm },
  ]);
  await page.getByText('Uploaded 2 of 2 files.').waitFor();
  await page.waitForFunction(() => document.querySelector('.media-detail video')?.videoWidth === 64);
  await button(page.getByRole('dialog',{name:'Media library'}),'silence.wav').click();
  await page.waitForFunction(() => document.querySelector('.media-detail audio')?.duration === 1);
  await click('Insert into note');
  await page.getByText('Saved', { exact: true }).waitFor();
  await click('read');
  await page.locator('.prose iframe').waitFor();
  await page.locator('.prose audio').waitFor();
});

test('configured attachment quota blocks oversized batches before changing existing files',async t=>{
  const {page,click,submit}=await workspace(t,{}, {countLimit:1});
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Limits');
  await submit('Create vault');
  await click('Media library');
  const files=['one.png','two.png'].map(name=>({name,mimeType:'image/png',buffer:png}));
  const choose=page.getByLabel('Upload media');
  await choose.setInputFiles(files);
  await page.getByRole('alert').filter({hasText:'room for 1 more'}).waitFor();
  await choose.setInputFiles(files[0]);
  await page.getByText('Uploaded 1 of 1 files.').waitFor();
  await page.keyboard.press('Escape');
  await click('Import files');
  await page.locator('.import-drop input[accept]').setInputFiles([
    {name:'New.md',mimeType:'text/markdown',buffer:Buffer.from('New')}, files[1],
  ]);
  const include=page.getByLabel('Upload after documents');
  await include.check();
  await page.getByRole('alert').filter({hasText:'room for 0 more'}).waitFor();
  assert.ok(await button(page,'Import selected (2)').isDisabled());
  await include.uncheck();
  assert.ok(await button(page,'Import selected (1)').isEnabled());
});

test('Samsung Notes ink, page navigation, Markdown and private page extraction', async t => {
  const {page,click,submit,newNote} = await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Ink');
  await submit('Create vault');
  await newNote('Handwriting','![[Media/Sketch.sdocx#page=2]]');
  await click('Media library');
  const upload=buffer=>page.getByLabel('Upload media').setInputFiles({name:'Sketch.sdocx',mimeType:'application/octet-stream',buffer});
  await upload(Buffer.from(zipSync({'other.txt':strToU8('no pages')})));
  await page.getByText(/Choose an unencrypted Samsung/).waitFor();
  await upload(inkNote());
  const ink=page.locator('.media-detail .ink-page img');
  await ink.waitFor();
  assert.ok(await ink.evaluate(async img=>{
    await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
    return ctx.getImageData(0,0,canvas.width,canvas.height).data.some(x=>x<50);
  }));
  await click('Next page');
  await page.getByAltText('Sketch.sdocx page 2').waitFor();
  const download=page.waitForEvent('download');
  await click('PDF');
  assert.equal((await download).suggestedFilename(),'Sketch-page-2.pdf');
  await click('Save page to Media');
  await page.locator('.media-detail strong',{hasText:'Sketch-page-2.png'}).waitFor();
  await page.keyboard.press('Escape');
  await click('split');
  await page.locator('.prose .ink-page img[alt="Sketch.sdocx page 2"]').waitFor();
  await click('Site Studio');
  await page.getByRole('checkbox',{name:'Sketch-page-2.png'}).waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'Sketch.sdocx'}).count(),0);
  await click('Canvas');
  await page.getByLabel('New file path').fill('Pages');
  await click('New Canvas');
  await click('Library');
  await click('Media/Sketch.sdocx');
  await page.getByLabel('Heading, block or page').fill('#page=2');
  await page.locator('.board-card .ink-page img[alt="Sketch.sdocx page 2"]').waitFor();
});

test('Canvas touch controls, file search, card editing and responsive board fit', async t => {
  const {page,click,submit,newNote}=await workspace(t,{hasTouch:true});
  const tap=name=>button(page,name).tap();
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Boards');
  await submit('Create vault');
  await newNote('Research','First reference');
  await newNote('Sketch','Second reference');
  await click('Canvas');
  await page.setViewportSize(mobile);
  await page.getByLabel('New file path').fill('Ideas');
  await tap('New Canvas');
  await tap('Templates');
  await page.getByLabel('Search library').fill('monolith');
  await button(page,'Monolith').waitFor();
  await tap('Close tools');
  await tap('Add file');
  await page.getByLabel('Search commands').fill('Sketch');
  await page.getByRole('menuitem',{name:'Sketch.md'}).tap();
  await page.locator('.board-card').getByText('Second reference').waitFor();
  await tap('Card actions');
  await page.getByRole('menuitem',{name:'Copy',exact:true}).waitFor();
  await tap('Close menu');
  await tap('Add text');
  const text=page.getByRole('textbox',{name:'Card text',exact:true});
  await text.fill('My idea');
  await tap('Hide details');
  await tap('Fit board');
  const card=page.locator('.board-card.text');
  await card.getByText('My idea').waitFor();
  await page.waitForFunction(()=>{
    const card=document.querySelector('.board-card.text').getBoundingClientRect();
    return card.bottom < document.querySelector('.selection-tools').getBoundingClientRect().top;
  });
  await tap('Edit');
  assert.equal(await text.inputValue(),'My idea');
  await tap('Hide details');
  await tap('Pan');
  assert.equal(await button(page,'Pan').getAttribute('aria-pressed'),'true');
  await page.keyboard.press('v');
  assert.equal(await button(page,'Select').getAttribute('aria-pressed'),'true');
  await tap('File tools');
  await page.getByLabel('New file path').fill('Ideas');
  await tap('New Canvas');
  await page.getByRole('alert').filter({hasText:/unique vault path/}).waitFor();
  await tap('Close file tools');
  for (const width of [320,390,768,1024]) {
    await page.setViewportSize({width,height:740});
    assert.ok(await fits(page));
    assert.ok(await page.locator('.card-dock').evaluate(dock=>dock.scrollWidth<=dock.clientWidth));
  }
  await page.locator('.canvas-status',{hasText:/^Saved$/}).waitFor();
});

test('Canvas commands, architecture, review, layout, presentation and exports', async t => {
  const {page,click,submit}=await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Design');
  await submit('Create vault');
  await click('Canvas');
  await page.getByLabel('New file path').fill('System');
  await click('New Canvas');
  await page.locator('.react-flow__pane').click({button:'right',position:{x:250,y:160}});
  const action=name=>page.getByRole('menuitem',{name,exact:true}).click();
  await action('Add Markdown');
  await page.getByRole('textbox',{name:'Card text',exact:true}).fill('**Private Markdown**');
  await page.locator('.board-card').click({button:'right'});
  await action('Lock');
  await click('Unlock selection');
  await page.locator('.canvas-status',{hasText:/^Saved$/}).waitFor();
  await page.locator('.board-card').click({button:'right'});
  page.once('dialog',dialog=>dialog.accept('Architecture.md'));
  await action('Convert to Markdown file');
  await page.locator('.board-card.file strong',{hasText:'Private Markdown'}).waitFor();
  await click('Library');
  await click('Monolith');
  await page.getByText(/6 cards · 4 connections/).waitFor();
  await click('Library');
  await click('Checks');
  await page.getByText('Capacity & latency').waitFor();
  await click('Practice');
  assert.equal(await page.getByLabel('Design exercise').locator('option').count(),6);
  await click('Import');
  await page.getByLabel('Import format').selectOption('Compose');
  await page.getByLabel('Design input').fill('services:\n  api:\n    depends_on: [db]\n  db:\n    image: postgres:16');
  await click('Review changes');
  await click('Apply reviewed changes');
  await page.getByText(/8 cards · 5 connections/).waitFor();
  await click('Commands');
  await action('Auto-layout');
  await click('Present');
  await click('Next');
  await click('End presentation');
  await click('Export diagram');
  for (const format of ['JSON','Mermaid','SVG','PNG','Canvas']) {
    const wait=page.waitForEvent('download');
    await click(`Download ${format}`);
    const bytes=await readFile(await (await wait).path());
    assert.ok(bytes.length>30);
    if (format==='JSON') assert.ok(!bytes.includes('Private Markdown'));
    if (format==='Canvas') assert.equal(JSON.parse(bytes).nodes[0].file,'Architecture.md');
  }
  await page.setViewportSize(mobile);
  assert.ok(await fits(page));
});

test('Media library selects named storage, reports quota and preserves file locations',async t=>{
  const bytes=new Map();
  const storage={
    'store-fixture':{
      connection:{name:'store-images',kind:'s3',allowUploads:true,quotaBytes:1024**2},
      async put(key,path){bytes.set(key,await readFile(path));},
      async read(key,start,end){return Readable.from([bytes.get(key).subarray(start,end+1)]);},
      async remove(key){bytes.delete(key);},
    },
  };
  const {page,click,submit,newNote}=await workspace(t,{}, {storage});
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Images');
  await submit('Create vault');
  await newNote('Test','Hello');
  await click('Media library');
  const pick=page.getByRole('combobox',{name:/Upload destination/});
  await pick.selectOption('store-images');
  const large=Buffer.alloc(600*1024);
  png.copy(large);
  await page.getByLabel('Upload media').setInputFiles(['One.png','Two.png'].map(name=>({name,mimeType:'image/png',buffer:large})));
  await page.getByText(/batch exceeds the remaining quota/).waitFor();
  assert.equal(bytes.size,0);
  const upload=name=>page.getByLabel('Upload media').setInputFiles({name,mimeType:'image/png',buffer:png});
  await upload('Sketch.png');
  await page.getByText('Stored on store-images').waitFor();
  assert.equal(bytes.size,1);
  await page.getByText('Storage across all workspaces').click();
  await page.getByText(`${png.length} B of 1 MiB`,{exact:true}).waitFor();
  await pick.selectOption('local');
  await upload('Other.png');
  await page.getByText('Stored on local').waitFor();
  await button(page.getByRole('dialog'),'Sketch.png').click();
  await page.getByText('Stored on store-images').waitFor();
  await page.setViewportSize(mobile);
  assert.ok(await page.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth));
  page.once('dialog',d=>d.accept());
  await click('Delete file');
  await page.getByText('File deleted.').waitFor();
  assert.equal(bytes.size,0);
});

test('private media, explicit publication, anonymous reading and revocation', async (t) => {
  const { origin, publicOrigin, page, newPage, click, submit, editor, newNote } = await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Library');
  await submit('Create vault');
  await newNote('Secrets', 'Only in the private vault');
  await newNote('Folder/Start', '# First chapter\n\n');
  await editor.press('Control+End');
  await click('Media library');
  await page.getByLabel('Upload media').setInputFiles(['private.png', 'My image.png'].map((name) =>
    ({ name, mimeType: 'image/png', buffer: png })));
  await page.getByText('Uploaded 2 of 2 files.').waitFor();
  await page.waitForFunction(() => document.querySelector('.media-detail img')?.naturalWidth === 1);
  await page.setViewportSize(mobile);
  assert.ok(await page.locator('dialog').evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth));
  await page.setViewportSize({ width: 1280, height: 810 });
  await click('Insert into note');
  await editor.getByText(/!\[\[Media\/My image.png\]\]/).waitFor();
  await page.getByText('Saved', { exact: true }).waitFor();
  await click('split');
  const loaded = (target) => target.waitForFunction(() => document.querySelector('.prose img')?.naturalWidth === 1);
  await loaded(page);
  const privatePath = await page.locator('.prose img').getAttribute('src');
  await click('Site Studio');
  await page.getByLabel('Site title').fill('My published site');
  await click('Design');
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('paper');
  await click('Content');
  await page.getByLabel('Folder/Start.md').check();
  await click('Preview website');
  const reader = page.frameLocator('iframe[title="Private website preview"]');
  await reader.locator('.hero h1', { hasText: 'My published site' }).waitFor();
  await page.getByText(/Publishing health/).click();
  await page.getByText(/Unresolved references · 1/).waitFor();
  await reader.locator('.shelf-list a').first().click();
  await reader.locator('article.md .missing').waitFor();
  assert.equal(await reader.locator('article.md img').count(), 0);
  await page.getByRole('checkbox', { name: 'My image.png' }).check();
  await click('Design');
  await page.getByLabel('Cover image').selectOption({ label: 'My image.png' });
  await page.getByLabel('Logo and favicon').selectOption({ label: 'My image.png' });
  await click('Preview website');
  assert.match(await reader.locator('.hero-image').getAttribute('src'), /\/workspaces\//);
  await reader.locator('.shelf-list a').first().click();
  const imageReady = async scope => {
    const image = scope.locator('article.md img');
    await image.waitFor();
    assert.equal(await image.evaluate(async img => { await img.decode(); return img.naturalWidth; }), 1);
  };
  await imageReady(reader);
  await click('Tablet');
  assert.equal(await reader.locator('body').evaluate(() => innerWidth), 768);
  await click('Mobile');
  await click('Fullscreen preview');
  assert.equal(await reader.locator('body').evaluate(() => innerWidth), 390);
  const appearance = scope => scope.locator('html').evaluate(el => [
    el.style.getPropertyValue('--theme-bg'), getComputedStyle(document.querySelector('article')).fontFamily,
    ...Array.from(document.styleSheets, sheet => {
      if (!sheet.href) return null;
      const url = new URL(sheet.href);
      if (url.origin !== location.origin) throw Error('Reader loaded a cross-origin stylesheet');
      return url.pathname + url.search;
    }),
  ]);
  const previewLook = await appearance(reader);
  assert.equal(previewLook[0], '#f9f7f2');
  await click('Exit fullscreen preview');
  await click('Publish website');
  const url = await page.getByText('View site', { exact: true }).getAttribute('href');
  const visitor = await newPage({ viewport: mobile });
  const siteId = new URL(url).searchParams.get('site');
  await visitor.goto(`${publicOrigin}/reader/index.html?site=${siteId}`);
  assert.match(await visitor.locator('.hero-image').getAttribute('src'), /\/sites\//);
  await visitor.locator('.shelf-list a').first().click();
  assert.ok(visitor.url().startsWith(`${url}#notes/`));
  await imageReady(visitor);
  await visitor.reload();
  await visitor.getByRole('heading', { name: 'First chapter' }).waitFor();
  await imageReady(visitor);
  assert.deepEqual(await appearance(visitor), previewLook);
  assert.equal(await fits(visitor), true);
  assert.equal((await visitor.request.get(origin + privatePath)).status(), 401);
  const livePath = await visitor.locator('article.md img').getAttribute('src');
  assert.match(livePath, /\/sites\//);
  assert.equal(await visitor.getByText('private.png').count(), 0);
  assert.equal(await visitor.getByText('Only in the private vault').count(), 0);
  await page.getByText('My vaults', { exact: true }).click();
  await page.locator('.sites-home').getByText('My published site').waitFor();
  await click('Unpublished');
  await page.getByRole('heading', { name: 'Outside the live site' }).waitFor();
  await page.locator('.note-row').getByText('Secrets').waitFor();
  assert.equal(await page.locator('.note-row').count(), 1);
  await click('Websites');
  await page.getByRole('heading', { name: 'Websites', level: 1 }).waitFor();
  await page.getByRole('article').getByRole('link', { name: 'Site Studio' }).click();
  await page.getByRole('checkbox', { name: 'My image.png' }).uncheck();
  await click('Preview website');
  await button(page, 'Publish update').waitFor();
  assert.equal((await visitor.request.get(publicOrigin + livePath)).status(), 200);
  await click('Publish update');
  await page.getByText(/Website published/).waitFor();
  assert.equal((await visitor.request.get(publicOrigin + livePath)).status(), 404);
  await click('History');
  await page.getByText('Deployment history', { exact: true }).click();
  await page.getByRole('button', { name: /^Review deployment #/ }).click();
  await reader.locator('.hero-image').waitFor();
  assert.equal((await visitor.request.get(publicOrigin + livePath)).status(), 404);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: /^Republish deployment #/ }).click();
  await page.getByText(/Website published/).waitFor();
  assert.equal((await visitor.request.get(publicOrigin + livePath)).status(), 200);
  await click('Content');
  assert.equal(await page.getByRole('checkbox', { name: 'My image.png' }).isChecked(), false);
  await click('History');
  page.once('dialog', (dialog) => dialog.accept());
  await click('Unpublish site');
  await page.getByText(/Site unpublished/).waitFor();
  await visitor.reload();
  await visitor.getByText(/not published/).waitFor();
});

test('Studio author reader publishes reviewed articles and OPML independently of the private inbox',async t=>{
  let title='First edition';
  const {page,click,newPage,submit,newNote,origin,publicOrigin}=await workspace(t,{},{
    feedLoader:async url=>({url:url.href,title:'News & Science',entries:[{
      id:'a'.repeat(64),title,summary:'Excerpt <img src=x>',date:'2026-02-01T00:00:00.000Z',url:'https://example.org/post',
    }]}),
  });
  const headers={Origin:origin,'X-CSRF-Token':(await (await page.request.get(origin+'/api/v1/auth/me')).json()).csrf};
  const [{id}]=(await (await page.request.get(origin+'/api/v1/workspaces')).json()).workspaces;
  const inbox=origin+`/api/v1/workspaces/${id}/rss`;
  const change=data=>page.request.patch(inbox,{headers,data});
  await change({action:'add',version:0,url:'https://example.org/rss.xml',folder:'Private category'});
  await change({action:'add',version:1,url:'https://example.org/rss?token=private',folder:''});
  const feed=(await (await page.request.get(inbox)).json()).feeds[0];
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Journal');
  await submit('Create vault');
  await newNote('Welcome','# Welcome');
  await click('Site Studio');
  await page.getByLabel('Welcome.md',{exact:true}).check();
  await click('RSS & Feeds');
  await page.getByLabel('Show my selected feeds publicly').check();
  await page.getByLabel('News & Science').check();
  await page.getByText(/1 source excluded/).waitFor();
  await click('Preview website');
  const preview=page.frameLocator('iframe[title="Private website preview"]');
  await preview.locator('.home-feeds button').click();
  await preview.getByText(/First edition/).waitFor();
  title='Second edition';
  assert.ok((await change({action:'refresh',version:2,id:feed.id})).ok());
  await click('Publish website');
  const visitor=await newPage({viewport:mobile});
  const url=await page.getByText('View site',{exact:true}).getAttribute('href');
  await visitor.goto(url);
  await visitor.locator('.home-feeds button').click();
  await visitor.getByText(/First edition/).waitFor();
  const site=await (await visitor.request.get(publicOrigin+'/api/v1/sites/'+new URL(url).searchParams.get('site'))).text();
  assert.match(site,/First edition/);
  assert.doesNotMatch(site,/Second edition|Private category|token=|starred|refreshed|received/);
  assert.equal(await visitor.locator('.author-reader img,.rss-subscribe').count(),0);
  const download=visitor.waitForEvent('download');
  await button(visitor,'Download OPML').click();
  const xml=await readFile(await (await download).path(),'utf8');
  assert.match(xml,/News &amp; Science/);
  assert.match(xml,/xmlUrl="https:\/\/example.org\/rss.xml"/);
  assert.doesNotMatch(xml,/private/i);
  assert.ok(await fits(visitor));
});

test('RSS Reader organizes private subscriptions and saves safe Markdown',async t=>{
  const {page,click,submit}=await workspace(t,{},{
    feedLoader:async url=>({url:url.href,title:'Trail news',entries:[{
      id:'a'.repeat(64),title:'New trails',summary:'Walks [[Map]] ![image](https://example.org/photo)',date:'',
      url:'https://example.org/walks',
    }]}),
  });
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Clips');
  await submit('Create vault');
  await page.getByRole('link',{name:'My vaults'}).click();
  await click('RSS Reader');
  await click('Add feed');
  await page.getByLabel('Website or feed URL').fill('https://example.org/feed');
  await page.getByLabel('Folder (optional)').fill('Outdoors');
  await submit('Subscribe');
  await click('Outdoors');
  const search=page.getByRole('searchbox',{name:'Search articles'});
  await search.fill('missing title');
  await page.getByText('No matching articles in this view.').waitFor();
  await click('Clear search');
  await search.fill('tRAils');
  await page.getByLabel('Article order').selectOption('oldest');
  await page.locator('.feed-article').waitFor();
  await search.clear();
  const refreshStarted=new EventEmitter();
  const release=new EventEmitter();
  await page.route('**/rss',async route=>{
    if(route.request().method()==='PATCH' && route.request().postDataJSON().action==='refresh'){
      refreshStarted.emit('ready');
      await once(release,'go',{signal:AbortSignal.timeout(10000)});
    }
    await route.continue();
  });
  const started=once(refreshStarted,'ready',{signal:AbortSignal.timeout(20000)});
  await click('Refresh feeds');
  await started;
  try {
    await page.getByLabel('Feeds checked').waitFor();
    await click('Star article');
    assert.equal(await page.getByLabel('Star article').getAttribute('aria-pressed'),'true');
  } finally { release.emit('go'); }
  await page.getByText('Feeds refreshed.').waitFor();
  await page.unroute('**/rss');
  await click('Mark read');
  await click('Refresh feeds');
  await page.getByText('Feeds refreshed.').waitFor();
  await page.clock.setFixedTime(new Date(Date.now()+16*60000));
  const automatic=page.waitForResponse(response=>response.url().endsWith('/rss') &&
    response.request().method()==='PATCH' && response.request().postDataJSON().action==='refresh');
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert.equal((await automatic).status(),200);
  await page.getByRole('button',{name:/^Unread/}).click();
  await page.getByText(/caught up/).waitFor();
  await page.getByRole('button',{name:/^Starred/}).click();
  await page.setViewportSize(mobile);
  assert.ok(await fits(page));
  assert.equal(await page.getByLabel('Star article').getAttribute('aria-pressed'),'true');
  await page.locator('.source',{hasText:'Trail news'}).click();
  await click('Move');
  await page.getByLabel('Folder (optional)').fill('Nature');
  await submit('Save folder');
  await click('Nature');
  await click('Save as note');
  await submit('Save private note');
  await page.getByRole('link',{name:'Open note'}).click();
  await click('read');
  await page.locator('.prose a[href="https://example.org/walks"]').waitFor();
  assert.equal(await page.locator('.prose img,.prose .wikilink').count(),0);
  await click('Site Studio');
  assert.equal(await page.getByLabel('RSS/New trails.md',{exact:true}).isChecked(),false);
  await page.setViewportSize({width:1280,height:800});
  await page.getByRole('link',{name:'My vaults'}).click();
  await click('RSS Reader');
  await page.locator('.source',{hasText:'Trail news'}).click();
  page.once('dialog',dialog=>dialog.accept());
  await click('Unsubscribe');
  await button(page,'Follow your first feed').waitFor();
  await click('Recent');
  await page.locator('.note-row',{hasText:'New trails'}).waitFor();
});

test('Markdown pager follows the explorer across folders in Read, Split, preview and published notes',async t=>{
  const {page,click,submit,publicOrigin,newPage}=await workspace(t);
  await click('Import vault');
  await page.getByLabel('Vault name').fill('Guide');
  const zip=zipSync(Object.fromEntries(['B/Next','A/Start','Final','B/Hidden','Private'].map(path=>[path+'.md',strToU8('# '+path.split('/').at(-1))])));
  await page.locator('input[accept*="zip"]').setInputFiles({name:'guide.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await page.getByText(/5 notes selected/).waitFor();
  await submit('Import vault');
  await page.locator('button[title="A/Start.md"]').first().click();
  await click('read');
  const pager=page.locator('.note-pager');
  assert.equal(await pager.locator('.next strong').innerText(),'Hidden');
  await pager.locator('.next').click();
  await click('split');
  assert.equal(await pager.getByLabel('Position in note explorer').getAttribute('value'),'2');
  assert.deepEqual(await pager.locator('strong').allTextContents(),['Start','Next']);
  await pager.locator('.next').click();
  await page.locator('.prose h1',{hasText:'Next'}).waitFor();
  await page.locator('.cm-content',{hasText:'# Next'}).waitFor();
  await click('Site Studio');
  for(const path of ['A/Start','B/Next','B/Hidden','Final']) await page.getByLabel(path+'.md',{exact:true}).check();
  await page.getByText('Unlisted notes · 0').click();
  await page.getByLabel('Make unlisted: B/Hidden.md').check();
  await click('Address');
  assert.ok(await page.getByLabel('Publish RSS feed').isDisabled());
  await page.getByLabel('Custom path').fill('guide');
  await page.getByLabel('Publish RSS feed').check();
  await click('Preview website');
  const preview=page.frameLocator('iframe[title="Private website preview"]');
  await preview.locator('.shelf-list a',{hasText:'Start'}).first().click();
  const next=preview.locator('.note-pager .next');
  assert.equal(await next.locator('strong').innerText(),'Next');
  await next.click();
  await preview.locator('.note-pager .prev').waitFor();
  assert.equal(await preview.getByLabel('Position in note explorer').getAttribute('max'),'3');
  const order=await preview.locator('.note-pager strong').allTextContents();
  assert.deepEqual(order,['Start','Final']);
  assert.equal((await page.request.get(publicOrigin+'/s/guide/rss.xml')).status(),404);
  await click('Publish website');
  const url=await page.getByText('View site',{exact:true}).getAttribute('href');
  const visitor=await newPage();
  await visitor.goto(url);
  const rss=visitor.locator('.rss-subscribe a');
  assert.equal(await rss.getAttribute('href'),'/s/guide/rss.xml');
  assert.equal(await visitor.locator('link[type="application/rss+xml"]').getAttribute('href'),url+'/rss.xml');
  await visitor.context().grantPermissions(['clipboard-read','clipboard-write']);
  await button(visitor,'Copy RSS feed URL').click();
  assert.equal(await visitor.evaluate(()=>navigator.clipboard.readText()),url+'/rss.xml');
  const entries=await (await visitor.request.get(url+'/rss.xml')).text();
  assert.equal(entries.match(/<item>/g).length,3);
  assert.doesNotMatch(entries,/Private|Hidden/);
  await visitor.locator('.shelf-list a',{hasText:'Start'}).first().click();
  const nav=visitor.locator('.note-pager');
  await nav.locator('.next').click();
  await nav.locator('.prev').waitFor();
  assert.deepEqual(await nav.locator('strong').allTextContents(),order);
  assert.equal(await nav.getByLabel('Position in note explorer').getAttribute('value'),'2');
  assert.ok(visitor.url().startsWith(url+'/n/'));
  await visitor.setViewportSize(mobile);
  assert.ok(await fits(visitor));
  const widths=await nav.locator('a').evaluateAll(items=>items.map(a=>a.offsetWidth));
  assert.equal(widths.length,2);
  assert.equal(widths[0],widths[1]);
  await nav.locator('.next').click();
  await visitor.locator('article.md h1',{hasText:'Final'}).waitFor();
  assert.equal(await nav.locator('.next').count(),0);
  await nav.locator('.prev').click();
  await visitor.locator('article.md h1',{hasText:'Next'}).waitFor();
});

test('Studio imports visibility safely, autosaves, restores and publishes clean mobile reader links',async t=>{
  const {page,click,submit,newPage,publicOrigin}=await workspace(t);
  await click('Import vault');
  await page.getByLabel('Vault name').fill('Trails');
  const zip=zipSync({
    'Guide/First.md':strToU8('# First hike\n\n[[Other]]'),
    'Guide/Draft.md':strToU8('---\ndraft: true\n---\nPrivate material'),
    'Guide/Hidden.md':strToU8('Private exception'),
    'Other.md':strToU8('Unselected text'),
  });
  await page.locator('input[accept*="zip"]').setInputFiles({name:'notes.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await page.getByText(/4 notes selected/).waitFor();
  await submit('Import vault');
  await click('Site Studio');
  await page.getByLabel('Filter paths').fill('First');
  await page.getByLabel('Select visible files in Guide/').check();
  await page.getByLabel('Filter paths').clear();
  assert.equal(await page.getByLabel('Guide/Draft.md').isDisabled(),true);
  assert.equal(await page.getByLabel('Guide/Hidden.md').isChecked(),false);
  await click('Undo change');
  assert.equal(await page.getByLabel('Guide/First.md').isChecked(),false);
  await click('Redo change');
  await page.getByText('Excluded references · 1').waitFor();
  await click('Transfer');
  const preset=`---
profile: {title: Trail maps, name: Trail Team, unknown: private-extra}
appearance: {theme: paper, width: 75}
studio:
  version: 1
  visibility:
    - {path: Guide, state: published}
    - {path: Guide/Hidden.md, state: private}
    - {path: Other.md, state: unlisted}
  css: private-extra
projects: []
---
Private body`;
  await page.getByLabel('Import settings or theme').setInputFiles({name:'_Site.md',mimeType:'text/markdown',buffer:Buffer.from(preset)});
  await page.getByText('1 matching files').waitFor();
  await page.getByLabel('Replace selection and start page').check();
  await page.getByLabel('Replace saved rules for future review').check();
  await click('Apply to private draft');
  await click('Address');
  await page.getByLabel('Custom path').fill('trail-maps');
  await page.getByLabel('Search engines').selectOption('sitemap');
  await page.getByText('Draft saved',{exact:true}).waitFor();
  const preview=page.frameLocator('iframe[title="Private website preview"]');
  await preview.locator('.hero h1',{hasText:'Trail maps'}).waitFor();
  assert.equal(await button(page,'Publish website').count(),0);
  const url=publicOrigin+'/s/trail-maps';
  const visitor=await newPage({viewport:mobile});
  assert.equal((await visitor.request.get(url)).status(),404);
  assert.equal((await visitor.request.get(url+'/sitemap.xml')).status(),404);
  await page.reload();
  assert.ok(page.url().endsWith('/studio'));
  await preview.locator('.hero h1',{hasText:'Trail maps'}).waitFor();
  assert.equal(await button(page,'Publish website').count(),0);
  assert.equal(await page.getByLabel('Site title').inputValue(),'Trail maps');
  assert.equal(await page.getByLabel('Guide/First.md').isChecked(),true);
  assert.equal(await page.getByLabel('Other.md',{exact:true}).isChecked(),false);
  await page.getByText('Saved rules · 3 · 1 to review').click();
  await page.locator('.studio-rules .rule-list label',{hasText:'Other.md'}).waitFor();
  await click('Navigation');
  await page.getByText('Directory labels · 0').click();
  await page.getByLabel('Directory entry').selectOption('Guide');
  await page.getByLabel('Sidebar label').fill('Walks nearby');
  await click('Set directory label');
  await page.getByLabel('Navigation mode').selectOption('hybrid');
  await page.getByLabel('Shortcut destination').selectOption({label:'Guide/First.md'});
  await page.getByLabel('Shortcut label').fill('Trailhead');
  await page.getByLabel('Group (optional)').fill('Hikes');
  await click('Add shortcut');
  await click('Homepage');
  await page.getByLabel('Markdown block',{exact:true}).check();
  await page.getByLabel('Public Markdown').fill('Welcome to **the hills**');
  await click('Add Markdown block');
  await page.getByLabel('Public Markdown 2').fill('Remember **water**');
  await click('Identity');
  await page.getByLabel('Site language').selectOption('hi');
  await page.setViewportSize(mobile);
  await click('Transfer');
  const download=page.waitForEvent('download');
  await click('Export _Site.md');
  const exported=await readFile(await (await download).path(),'utf8');
  assert.match(exported,/Guide\/First.md/);
  assert.match(exported,/Walks nearby/);
  assert.match(exported,/Remember \*\*water\*\*/);
  assert.doesNotMatch(exported,/private-extra|Other\.md|Hidden\.md|Draft\.md|Private body/);
  await page.getByLabel('Import settings or theme').setInputFiles({name:'_Site.md',mimeType:'text/markdown',buffer:Buffer.from(exported)});
  await page.getByText('1 matching files').waitFor();
  await page.getByLabel('Replace selection and start page').check();
  await click('Apply to private draft');
  await page.getByLabel('Other.md',{exact:true}).check();
  await page.getByText('Unlisted notes · 0').click();
  await page.getByLabel('Make unlisted: Other.md').check();
  await click('Preview website');
  await preview.locator('.hero h1',{hasText:'Trail maps'}).waitFor();
  await preview.locator('.home-block strong',{hasText:'the hills'}).waitFor();
  await preview.locator('.home-block strong',{hasText:'water'}).waitFor();
  assert.equal(await fits(page),true);
  await click('Publish website');
  assert.equal(await page.getByText('View site',{exact:true}).getAttribute('href'),url);
  await visitor.goto(url);
  await visitor.locator('.hero h1',{hasText:'Trail maps'}).waitFor();
  assert.ok(await visitor.locator('.hero-image').evaluate(async img=>{await img.decode();return img.naturalWidth;}));
  const id=await visitor.locator('meta[name=vault-site]').getAttribute('content');
  const live=await (await visitor.request.get(`${publicOrigin}/api/v1/sites/${id}`)).json();
  assert.equal(await visitor.locator('html').getAttribute('lang'),'hi');
  assert.equal(await visitor.locator('#rail').getByText('Walks nearby',{exact:true}).count(),1);
  assert.equal(live.visibilityRules,undefined);
  assert.doesNotMatch(JSON.stringify(live),/private-extra|Private material|Private body|Private exception/);
  const unlisted=live.notes.find(n=>n.path==='Other.md');
  assert.equal(unlisted.unlisted,true);
  const sitemap=await visitor.request.get(url+'/sitemap.xml');
  assert.equal(sitemap.status(),200);
  assert.ok((await sitemap.text()).includes(live.notes[0].id));
  assert.ok(!(await sitemap.text()).includes(unlisted.id));
  assert.equal(await visitor.locator('.shelf-list a').count(),1);
  assert.equal(await visitor.locator('#rail a',{hasText:'Trailhead'}).count(),1);
  const direct=await visitor.request.get(`${url}/n/${unlisted.id}`);
  assert.equal(direct.headers()['x-robots-tag'],'noindex');
  await visitor.locator('.shelf-list a').first().click();
  await visitor.locator('article.md').waitFor();
  assert.equal(visitor.url(),`${url}/n/${live.notes[0].id}`);
  await visitor.reload();
  await visitor.locator('article.md').waitFor();
  assert.equal(await visitor.locator('link[rel=canonical]').getAttribute('href'),visitor.url());
  assert.equal(await fits(visitor),true);
  await visitor.goto(`${url}/n/${unlisted.id}`);
  await visitor.locator('article.md',{hasText:'Unselected text'}).waitFor();
  await visitor.goto(`${publicOrigin}/reader/index.html?site=${id}`);
  await visitor.locator('.hero h1',{hasText:'Trail maps'}).waitFor();
});

test('Studio presets restore reviewed selections and homepage collections in private and public readers',async t=>{
  const {page,newPage,click,submit,publicOrigin}=await workspace(t);
  const doc=await newPage();
  await doc.setContent('<p>Map of the river</p>');
  const pdf=await doc.pdf();
  await doc.close();
  await click('Import vault');
  await page.getByLabel('Vault name').fill('Journeys');
  await page.getByLabel(/Include supported media/).check();
  const zip=zipSync({
    'Walks/River.md':strToU8('# River route\n\n#outdoors'),
    'Walks/Side.md':strToU8('# Side trail\n\n#secret-tag'),
    'Private/Hidden.md':strToU8('Hidden entry'),
    'Media/Map.pdf':pdf,
    'Media/Trail.png':png,
    'Map.canvas':strToU8(JSON.stringify({nodes:[{type:'text',id:'start',text:'Trailhead',lessonTitle:'Hidden answer',
      x:0,y:0,width:200,height:120}],edges:[]})),
    'Routes.base':strToU8('views: [{type: table, name: Routes}]'),
  });
  await page.locator('input[accept*="zip"]').setInputFiles({name:'walks.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await page.getByText(/3 notes selected · 2 media/).waitFor();
  await submit('Import vault');
  await click('Site Studio');
  const file=path=>page.getByLabel(path,{exact:true});
  for(const path of ['Walks/River.md','Walks/Side.md','Media/Map.pdf','Media/Trail.png','Map.canvas','Routes.base']) await file(path).check();
  await page.getByText('Unlisted notes · 0').click();
  await page.getByLabel('Make unlisted: Walks/Side.md').check();
  await click('Navigation');
  await page.getByLabel('Navigation mode').selectOption('hybrid');
  const shortcuts=[
    ['Walks/','Trail folder','#files/Walks'],['#outdoors','Adventure','#tags/outdoors'],
    ['Map.canvas','Journey board','#canvas/Map.canvas'],['Routes.base','Trip index','#files/Routes.base'],
    ['Media/Map.pdf','Guide PDF','#files/Media%2FMap.pdf'],
  ];
  assert.doesNotMatch(await page.getByLabel('Shortcut destination').innerText(),/secret-tag|Hidden|Side\.md/);
  for(const [label,name] of shortcuts) {
    await page.getByLabel('Shortcut destination').selectOption({label});
    await page.getByLabel('Shortcut label').fill(name);
    await click('Add shortcut');
  }
  await click('Projects');
  await click('Add project');
  await page.getByLabel('Project name').fill('Weekend trip');
  await page.getByLabel('Project cover').selectOption({label:'Media/Trail.png'});
  await page.getByLabel('Include project in website').check();
  await click('Homepage');
  await click('Portfolio');
  for(const [kind,label,target] of [
    ['folders','Collections'],['folder','Featured walks','Walks'],['tag','In nature','#outdoors'],
    ['pdf','Field map','Media/Map.pdf'],['button','Visitor centre','https://example.org/centre'],
  ]) {
    await click('Add homepage block');
    await page.getByLabel('Block type').selectOption(kind);
    if(kind==='button') {
      await page.getByLabel('Button URL').fill('https://user:pass@example.org');
      assert.ok(await button(page,'Add to homepage').isDisabled());
      await page.getByLabel('Button URL').fill(target);
    } else if(target) {
      const options=page.getByLabel('Block destination');
      assert.doesNotMatch(await options.innerText(),/Private|secret-tag/);
      await options.selectOption({label:target});
    }
    await page.getByLabel('Block label').fill(label);
    await click('Add to homepage');
  }
  await click('Move Featured walks up');
  await click('Presets');
  await page.getByLabel('New preset name').fill('Weekend collection');
  await click('Save preset');
  await click('Rename');
  await page.getByLabel('Rename preset').fill('Private preset name');
  await click('Save name');
  await page.getByText('Private preset name',{exact:true}).waitFor();
  await click('Content');
  await page.getByLabel('Site title').fill('Another edition');
  await file('Walks/Side.md').uncheck();
  await file('Media/Map.pdf').uncheck();
  await file('Map.canvas').uncheck();
  await click('Homepage');
  await click('Blog');
  await page.getByText('Draft saved',{exact:true}).waitFor();
  await page.reload();
  await click('Presets');
  await click('Review preset');
  assert.equal(await page.getByLabel('Replace current file selection').isChecked(),false);
  await click('Apply preset to draft');
  assert.equal(await page.getByLabel('Site title').inputValue(),'Journeys');
  assert.equal(await file('Media/Map.pdf').isChecked(),false);
  await click('Undo change');
  assert.equal(await page.getByLabel('Site title').inputValue(),'Another edition');
  await page.setViewportSize(mobile);
  await click('Presets');
  await click('Review preset');
  await page.getByLabel('Replace current file selection').check();
  assert.equal(await fits(page),true);
  await click('Apply preset to draft');
  assert.equal(await file('Media/Map.pdf').isChecked(),true);
  await page.getByText('Unlisted notes · 1').waitFor();
  await page.getByText('Canvas display settings').click();
  assert.equal(await page.getByLabel('Guide for this board').inputValue(),'off');
  await page.getByLabel('Guide readers through cards in file order').check();
  await page.getByLabel('Publish authored lessons').check();
  await click('Transfer');
  const download=page.waitForEvent('download');
  await click('Export settings JSON');
  const buffer=await readFile(await (await download).path());
  const exported=JSON.parse(buffer.toString()).data;
  assert.deepEqual(exported.studio.sections.slice(-5).map(b=>b.kind),['folder','folders','tag','pdf','button']);
  assert.equal(exported.studio.sections.at(-2).target,'Media/Map.pdf');
  assert.equal(exported.projects[0].coverPath,'Media/Trail.png');
  assert.doesNotMatch(buffer.toString(),/Private preset name|secret-tag|Hidden\.md/);
  await page.getByLabel('Import settings or theme').setInputFiles({name:'settings.json',mimeType:'application/json',buffer});
  await page.getByLabel('Replace projects with private drafts').check();
  await click('Apply to private draft');
  await click('Projects');
  assert.equal(await page.getByLabel('Include project in website').isChecked(),false);
  assert.equal(await page.getByLabel('Project cover').locator('option:checked').innerText(),'Media/Trail.png');
  await page.getByLabel('Include project in website').check();
  const reviewed=page.waitForResponse(r=>r.request().method()==='PATCH' && r.request().postDataJSON().action==='preview');
  await click('Preview website');
  assert.equal((await reviewed).status(),200);
  const verify=async scope=>{
    const image=scope.locator('.project-card img');
    await image.scrollIntoViewIfNeeded();
    await image.evaluate(img=>img.decode());
    for(const [,name,href] of shortcuts)
      assert.equal(await scope.locator('#rail .site-menu a',{hasText:name}).getAttribute('href'),href);
    const walks=scope.locator('.folder-cards',{hasText:'Featured walks'});
    await walks.locator('.site-cards a',{hasText:'River route'}).waitFor();
    assert.doesNotMatch(await walks.innerText(),/Side trail/);
    assert.equal(await scope.locator('.folder-cards').count(),2);
    await scope.getByText('In nature',{exact:true}).waitFor();
    const viewer=scope.locator('.home-block .pdf-preview');
    await viewer.scrollIntoViewIfNeeded();
    await viewer.locator('iframe').waitFor();
    assert.equal(await scope.getByText('Visitor centre',{exact:true}).getAttribute('href'),'https://example.org/centre');
  };
  await verify(page.frameLocator('iframe[title="Private website preview"]'));
  await click('Publish website');
  const link=await page.getByText('View site',{exact:true}).getAttribute('href');
  const visitor=await newPage();
  await visitor.goto(link);
  await verify(visitor);
  const live=await visitor.request.get(`${publicOrigin}/api/v1/sites/${new URL(link).searchParams.get('site')}`);
  assert.doesNotMatch(await live.text(),/Private preset name|Hidden entry|Hidden answer/);
  await click('Back to settings');
  await click('Presets');
  await click('Delete');
  await click('Confirm deletion');
  await page.getByText('Private presets · 0/10').waitFor();
  await visitor.reload();
  await verify(visitor);
});

test('Studio reviews new files against saved rules and publishes only included projects and listed bookmarks',async t=>{
  const {page,click,newNote,submit,newPage}=await workspace(t);
  await click('Create vault');
  await page.getByLabel('Vault name').fill('Research');
  await submit('Create vault');
  await newNote('Work/Guide','# Field guide');
  await click('Searches & bookmarks');
  await page.getByLabel('Save as').fill('Fieldwork');
  await submit('Bookmark in new collection');
  await page.getByText('Fieldwork',{exact:true}).waitFor();
  await submit('Close');
  await click('Site Studio');
  await page.getByText('Saved rules · 0').click();
  await page.getByLabel('Rule target').selectOption('Work');
  await click('Save rule');
  assert.equal(await page.getByLabel('Work/Guide.md',{exact:true}).isChecked(),false);
  await click('Apply 1 to draft');
  await page.getByText('Draft saved',{exact:true}).waitFor();
  await click('Editor');
  await newNote('Work/Later','Keep this private');
  await click('Site Studio');
  await page.getByText('Saved rules · 1 · 1 to review').waitFor();
  assert.equal(await page.getByLabel('Work/Later.md',{exact:true}).isChecked(),false);
  await click('Navigation');
  await page.getByLabel('Navigation mode').selectOption('hybrid');
  await page.getByText('Import bookmarks').click();
  await page.getByLabel('Bookmark collection').selectOption('Fieldwork');
  await click('Add 1 shortcuts');
  await click('Projects');
  await click('Add project');
  await page.getByLabel('Project name').fill('Mountain survey');
  await page.getByLabel('Related note').selectOption({label:'Work/Guide.md'});
  await click('Add section');
  await page.getByLabel('Section heading').fill('Findings');
  await page.getByLabel('Section text').fill('Upper ridge');
  await page.getByLabel('Include project in website').check();
  await click('Add project');
  await page.getByLabel('Project name').fill('Private project');
  await click('Homepage');
  await click('Portfolio');
  await click('Transfer');
  const download=page.waitForEvent('download');
  await click('Export settings JSON');
  const preset=await readFile(await (await download).path());
  assert.doesNotMatch(preset.toString(),/Private project|Later\.md/);
  await page.getByLabel('Import settings or theme').setInputFiles({name:'preset.json',mimeType:'application/json',buffer:preset});
  await page.getByLabel('Replace projects with private drafts').check();
  await click('Apply to private draft');
  await click('Projects');
  assert.equal(await page.getByLabel('Include project in website').isChecked(),false);
  assert.equal(await page.getByLabel('Project name').inputValue(),'Mountain survey');
  await page.getByLabel('Include project in website').check();
  await click('Preview website');
  await click('Publish website');
  const url=await page.getByText('View site',{exact:true}).getAttribute('href');
  const visitor=await newPage();
  await visitor.goto(url);
  await visitor.locator('.project-card',{hasText:'Mountain survey'}).click();
  await visitor.locator('.detail-body',{hasText:'Upper ridge'}).waitFor();
  await visitor.locator('.detail-body .note-row').click();
  await visitor.locator('article.md',{hasText:'Field guide'}).waitFor();
  assert.equal(await visitor.locator('#rail').getByText('Fieldwork',{exact:true}).count(),1);
  const data=await (await visitor.request.get(new URL('/api/v1/sites/'+new URL(url).searchParams.get('site'),url).href)).text();
  assert.doesNotMatch(data,/Later\.md|Keep this private|Private project|visibilityRules/);
});

test('Studio unlisted boards, Bases and images open by link and stay out of the directory',async t=>{
  const {page,click,submit,newPage,publicOrigin}=await workspace(t);
  await click('Import vault');
  await page.getByLabel('Vault name').fill('Drawings');
  await page.getByLabel(/Include supported media/).check();
  const zip=zipSync({
    'Start.md':strToU8('# Welcome'),
    'Media/Map.png':png,
    'Index.base':strToU8('views: [{type: table, name: Summary, order: [file.name]}]'),
    'Trip.canvas':strToU8(JSON.stringify({nodes:[{type:'text',id:'x',text:'A detour',lessonTitle:'Private lesson',x:0,y:0,width:210,height:120}],edges:[]})),
  });
  await page.locator('input[accept*="zip"]').setInputFiles({name:'site.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await page.getByText(/1 notes selected · 1 media · 0 skipped · 2 Canvas/).waitFor();
  await submit('Import vault');
  await click('Site Studio');
  await click('Transfer');
  const preset={profile:{title:'Drawings'},projects:[],canvases:{'Trip.canvas':{draft:true,title:'Do not use'}},
    studio:{version:1,visibility:[{path:'/',state:'published'},{path:'Index.base',state:'unlisted'}]}};
  await page.getByLabel('Import settings or theme').setInputFiles({name:'boards.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(preset))});
  await page.getByText('Excluded disabled or unsupported board: Trip.canvas').waitFor();
  await page.getByText('2 matching files').waitFor();
  await page.getByLabel('Replace selection and start page').check();
  await page.getByLabel(/Include unlisted matches/).check();
  await click('Apply to private draft');
  assert.equal(await page.getByLabel('Trip.canvas',{exact:true}).isChecked(),false);
  await page.getByText('Unlisted files · 1').click();
  await page.getByLabel('Make unlisted: Index.base').uncheck();
  await page.getByText('Unlisted files · 0').click();
  const files=['Media/Map.png','Trip.canvas','Index.base'];
  for(const file of ['Start.md',...files]) await page.getByLabel(file,{exact:true}).check();
  await page.getByLabel('Guide readers through cards in file order').check();
  await page.getByLabel('Publish authored lessons').check();
  await page.getByText('Canvas display settings').click();
  await page.getByLabel('Canvas display title').fill('Detours');
  await page.getByLabel('Canvas summary').fill('River crossing');
  await page.getByLabel('Guide for this board').selectOption('off');
  await click('Homepage');
  await page.getByLabel('Featured Canvas').selectOption('Trip.canvas');
  await click('Content');
  await page.getByText('Unlisted files · 0').click();
  for(const file of files) await page.getByLabel(`Make unlisted: ${file}`).check();
  await click('Preview website');
  await click('Publish website');
  const url=await page.getByText('View site',{exact:true}).getAttribute('href');
  const visitor=await newPage();
  const site=await (await visitor.request.get(`${publicOrigin}/api/v1/sites/${new URL(url).searchParams.get('site')}`)).json();
  assert.deepEqual([...site.resources,...site.media].map(f=>f.unlisted),[true,true,true]);
  assert.equal(site.design.featuredCanvas,undefined);
  assert.doesNotMatch(JSON.stringify(site),/Private lesson|Do not use/);
  await visitor.goto(url+'#files');
  await visitor.locator('#rail a[href="#notes"]').waitFor();
  assert.doesNotMatch(await visitor.locator('body').innerText(),/Trip|Index\.base|Map\.png/);
  assert.equal(await visitor.locator('#rail a[href="#canvas"]').count(),0);
  await visitor.goto(url+'#files/Index.base');
  await visitor.locator('.base-results tbody tr',{hasText:'Welcome'}).waitFor();
  await visitor.goto(url+'#files/Media%2FMap.png');
  await visitor.locator('.file-preview-body img').waitFor();
  await visitor.goto(url+'#canvas/Trip.canvas');
  await visitor.getByText('A detour',{exact:true}).first().waitFor();
  await visitor.locator('.board-title h1',{hasText:'Detours'}).waitFor();
  await visitor.locator('.board-title p',{hasText:'River crossing'}).waitFor();
  assert.equal(await visitor.locator('[data-guide-mode]').count(),0);
});

test('Knowledge Explorer publishes only the reviewed library, graph, guided Canvas and Base', async (t) => {
  const { page, origin, publicOrigin, newPage, click, submit } = await workspace(t);
  const board = JSON.stringify({
    nodes: [
      { id: 'start', type: 'file', file: 'Start.md', x: 0, y: 0, width: 340, height: 250, plugin: 'private-plugin' },
      { id: 'finish', type: 'text', text: 'Read the map', x: 420, y: 0, width: 220, height: 150 },
    ],
    edges: [{ id: 'path', fromNode: 'start', toNode: 'finish',fromEnd:'arrow',toEnd:'none',
      vaultRoute:'elbow',vaultMeta:{fromOffset:.3,toOffset:.6,extra:'private-extension'} }],
  });
  const raw=JSON.parse(board);
  const geometry=edgePath(raw.nodes[0],raw.nodes[1],raw.edges[0]).d;
  async function checkConnection(scope) {
    const path=scope.locator('path[data-line-index="0"]').first();
    await path.waitFor({state:'attached'});
    assert.equal(await path.getAttribute('d'),geometry);
    assert.match(await path.getAttribute('marker-start'),/^url/);
    assert.equal(await path.getAttribute('marker-end'),null);
  }
  const files = {
    'Start.md': '---\ntags: [coast]\naliases: [Portside]\nkey: private-key\n---\n# Lighthouse\n\nTry [[Walk]]\n\n![[List.base]]\n\n```js\nconst flag = true;\n```\n\n```mermaid\nsequenceDiagram\n  autonumber\n  Browser->>Server: Send request\n  Server-->>Browser: Return rows\n  Note over Browser,Server: Complete\n```',
    'Walk.md': '---\nprerequisites: [Start.md, Secret.md]\nwriteup: Guide\nwriteup_canvas: Boards/Map.canvas\n---\n# Walking route\n\nFrom the shore',
    'Secret.md': 'Hidden-cabin',
    'session-notes.md': 'private-transcript',
    'Boards/Map.canvas': board,
    'List.base': '# private-comment\nviews:\n  - type: table\n    name: Trails\n    order: [file.name]\n    other: private-extra',
    'Private.base': 'views: [{ type: list, name: unpublished-base }]',
  };
  await click('Import vault');
  await page.getByLabel('Vault name').fill('Explorer');
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));
  await page.locator('input[accept*="zip"]').setInputFiles({ name: 'vault.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await page.getByText(/3 notes selected · 0 media · 1 skipped · 3 Canvas/).waitFor();
  await submit('Import vault');
  const download = page.waitForEvent('download');
  await click('Export vault');
  const exported = unzipSync(await readFile(await (await download).path()));
  for (const path of ['Boards/Map.canvas', 'List.base']) assert.equal(Buffer.from(exported[path]).toString(), files[path]);
  await click('Site Studio');
  await page.getByLabel('Boards/Map.canvas').check();
  await page.getByLabel('Walk.md').check();
  await click('Preview website');
  await page.getByText(/Include every file referenced/).waitFor();
  for (const label of ['Start.md', 'List.base', 'Publish reader metadata', 'Guide readers through cards in file order']) {
    await page.getByLabel(label, { exact: true }).check();
  }
  await page.getByLabel('Publish authored lessons').check();
  await page.getByText('Canvas display settings').click();
  await page.getByText('Lesson order and evidence · 2').click();
  await page.getByLabel('Lesson card').selectOption('finish');
  await click('Earlier');
  assert.doesNotMatch(await page.getByLabel('Evidence source').innerText(),/Secret\.md|Private\.base/);
  await page.getByLabel('Evidence source').selectOption({label:'Walk.md'});
  await page.getByLabel('Evidence label').fill('Route information');
  await click('Design');
  await page.getByRole('textbox', { name: 'Headline' }).fill('Field guide');
  await click('Homepage');
  await page.getByLabel('Code comparison example links to').selectOption({ label: 'Start.md' });
  await click('Preview website');
  const preview = page.frameLocator('iframe[title="Private website preview"]');
  await preview.locator('.hero h1', { hasText: 'Field guide' }).waitFor();
  await preview.locator('.board-preview .text-link').click();
  await checkConnection(preview);
  const url = await page.getByLabel('Open private preview').getAttribute('href');
  const visitor = await newPage();
  assert.equal((await visitor.goto(origin + url)).status(),404);
  assert.equal(await visitor.locator('.shelf-list').count(), 0);
  await click('Publish website');
  const live = await page.getByText('View site', { exact: true }).getAttribute('href');
  const response = await visitor.request.get(`${publicOrigin}/api/v1/sites/${new URL(live).searchParams.get('site')}`);
  assert.doesNotMatch(await response.text(), /private-|Secret\.md|Hidden-cabin|unpublished-base|issues|orphans/);
  await visitor.goto(live);
  const hero = visitor.locator('.hero h1');
  await hero.waitFor();
  assert.equal(await hero.textContent(), 'Field guide');
  await visitor.locator('[data-example="0"]').click();
  await visitor.locator('.diff-mode:visible').getByText(/Draft site/).first().waitFor();
  await visitor.locator('.board-preview .text-link').click();
  await checkConnection(visitor);
  await visitor.locator('.guide-progress', { hasText: 'Step 1 of 2' }).waitFor();
  await visitor.locator('.guide-description:visible',{hasText:'Read the map'}).first().waitFor();
  const published=await response.json();
  const walk=published.notes.find(n=>n.path==='Walk.md');
  const publishedBoard=JSON.parse(published.resources.find(r=>r.path==='Boards/Map.canvas').text);
  assert.deepEqual(publishedBoard.nodes.map(n=>n.id),['start','finish']);
  const exportedSvg=await visitor.evaluate(async raw=>{
    const {canvasSvg}=await import('/reader/canvas-image.js');
    return canvasSvg({...raw,title:'Map'},{palette:[],line:'#222',soft:'#555',text:'#111',node:'#eee',background:'#fff'}).svg;
  },publishedBoard);
  assert.ok(exportedSvg.includes(`d="${geometry}"`));
  assert.match(exportedSvg,/marker-start="url\(#image-arrow-0\)"/);
  assert.equal(await visitor.locator('.guide-evidence-link:visible',{hasText:'Route information'}).first().getAttribute('href'),`#notes/${walk.id}`);
  await visitor.locator('[data-guide-move="next"]').click();
  await visitor.locator('.guide-progress', { hasText: 'Step 2 of 2' }).waitFor();
  await visitor.locator('#rail a[href="#graph"]').click();
  await visitor.locator('[data-filter="connections"]').selectOption('prerequisite');
  await visitor.locator('[data-graph-node]').first().waitFor();
  assert.equal(await visitor.locator('[data-graph-node]').count(), 2);
  await visitor.locator('[data-action="search"]').click();
  const search = visitor.locator('#workspace-search');
  await search.fill('Hidden-cabin');
  await visitor.locator('.vault-search-status', { hasText: 'No results' }).waitFor();
  await search.fill('Portside');
  await visitor.locator('.vault-search-results .result').first().click();
  await visitor.locator('article.md .code-frame').waitFor();
  assert.equal(await visitor.locator('article.md .query-output tbody tr').count(), 2);
  const diagram=visitor.locator('.diagram-frame');
  await diagram.locator('text.actor').first().waitFor();
  assert.equal(await diagram.locator('text.actor').first().evaluate(el=>getComputedStyle(el).textAnchor),'middle');
  assert.equal(await diagram.locator('svg style,svg foreignObject,svg a').count(),0);
  await button(diagram,'Fullscreen diagram').click();
  await button(diagram,'Zoom in').click();
  assert.equal(await button(diagram,'Reset zoom').textContent(),'125%');
  await button(diagram,'Reset zoom').click();
  const image=visitor.waitForEvent('download');
  await button(diagram,'Download diagram as PNG').click();
  assert.equal((await readFile(await (await image).path())).subarray(1,4).toString(),'PNG');
  await button(diagram,'Close diagram').click();
  await visitor.locator('.reader-tools [data-bookmark]').click();
  await visitor.locator('[data-action="reader-settings"]').click();
  await visitor.locator('#reader-settings [value="paper"]').check();
  await button(visitor, 'Apply settings').click();
  await visitor.reload();
  await visitor.locator('.reader-tools [data-bookmark][aria-pressed="true"]').waitFor();
  assert.equal(await visitor.locator('html').evaluate(el => el.style.getPropertyValue('--theme-bg')), '#f9f7f2');
  await visitor.locator('#rail a[href="#bookmarks"]').click();
  await visitor.locator('#main').getByText('Lighthouse').first().waitFor();
  await visitor.goto(`${live}#files/List.base`);
  await visitor.locator('.file-preview-body .base-results tbody').waitFor();
  assert.equal(await visitor.locator('.base-results tbody tr').count(),2);
  await visitor.getByLabel('Result layout').selectOption('cards');
  await visitor.getByLabel('Search records').fill('Lighthouse');
  assert.equal(await visitor.locator('.base-results .base-cards li').count(),1);
  await visitor.locator('.base-results a').click();
  await visitor.locator('article.md .diagram-drawn').waitFor();
  await visitor.goto(`${live}#recover`);
  await visitor.getByText('Unavailable', { exact: true }).first().waitFor();
});

test('ZIP round trip omits private files, media deletion and logout', async (t) => {
  const { page, click, submit, editor } = await workspace(t);
  await click('Import vault');
  await page.getByLabel('Vault name').fill('Imported');
  await page.getByLabel(/Include supported media/).check();
  const input = page.locator('input[accept*="zip"]');
  for (const entries of [
    { '../outside.md': strToU8('invalid') },
    { 'Duplicate.md': strToU8('a'), 'duplicate.md': strToU8('b') },
    { 'large.md': new Uint8Array(2 * 1024 * 1024 + 1) },
  ]) {
    await input.setInputFiles({ name: 'invalid.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(entries)) });
    await page.getByText(/ZIP import stopped/).waitFor();
    assert.ok(await button(page.getByRole('dialog'), 'Import vault').isDisabled());
  }
  const note = strToU8('# Test ZIP\n\n![Imported](../Media/example.png)');
  const archive = zipSync({
    'Guides/Hello.md': note, 'Media/example.png': png,
    '_private/test.md': strToU8('Do not send'), '_private/private.png': png, '.obsidian/settings.json': strToU8('{}'),
  });
  await page.locator('input[accept*="zip"]').setInputFiles({
    name: 'notes.zip', mimeType: 'application/zip', buffer: Buffer.from(archive),
  });
  await page.getByText(/1 notes selected · 1 media · 3 skipped/).waitFor();
  await submit('Import vault');
  await editor.getByText('# Test ZIP').waitFor();
  await click('read');
  await page.waitForFunction(() => document.querySelector('.prose img')?.naturalWidth === 1);
  const download = page.waitForEvent('download');
  await click('Export vault');
  const exported = await download;
  assert.equal(exported.suggestedFilename(), 'Imported.zip');
  const entries = unzipSync(await readFile(await exported.path()));
  assert.deepEqual(Object.keys(entries).sort(), ['Guides/Hello.md', 'Media/example.png']);
  assert.deepEqual(Buffer.from(entries['Media/example.png']), png);
  assert.deepEqual(Buffer.from(entries['Guides/Hello.md']), Buffer.from(note));
  await click('Media library');
  page.once('dialog', (dialog) => dialog.accept());
  await click('Delete file');
  await page.getByText('File deleted.').waitFor();
  await click('Close');
  await page.locator('.prose .unresolved').waitFor();
  await page.getByText('My vaults', { exact: true }).click();
  await click('Imported releases');
  await page.getByText('Record release', { exact: true }).waitFor();
  await page.locator('.identity summary').click();
  await click('Sign out');
  await page.getByText(/Session closed/).waitFor();
});
