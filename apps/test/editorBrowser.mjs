import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { generateSync } from 'otplib';
import { origin,publicOrigin } from './editorContract.mjs';
import { ownerInput } from './enrollmentContract.mjs';
import { pixel } from './scanFixture.mjs';

export async function exerciseBrowser(token,send,handoff) {
  const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||undefined});
  try {
    const context=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'});
    context.setDefaultTimeout(45000);
    const page=await context.newPage();
    let errors=0;
    page.on('pageerror',()=>errors++);
    // All browser requests are intercepted. Let the browser manage Secure
    // cookies, Origin, CSP and CSRF, and never contact a real HTTPS host.
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==origin) return route.abort();
      const headers=Object.fromEntries(Object.entries(await req.allHeaders()).filter(([k])=>
        ['cookie','origin','user-agent','x-csrf-token','content-type','range'].includes(k)));
      const response=await send(url.href,{method:req.method(),headers,body:req.postDataBuffer()??undefined});
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),
        body:Buffer.from(await response.arrayBuffer())});
    });
    const click=(name,scope=page)=>scope.getByRole('button',{name,exact:true}).click();
    const submit=name=>click(name,page.getByRole('dialog'));
    const credentials=ownerInput();
    await page.goto(origin+'/setup');
    await page.getByLabel('Setup token').fill(token);
    await click('Verify token');
    await page.getByText('Create the owner account').waitFor();
    const [setup]=await context.cookies(origin);
    assert.ok(setup.name==='__Host-vaultcms.setup' && setup.httpOnly && setup.secure && setup.sameSite==='Strict');
    const secret=await page.locator('#secret').textContent();
    const enrollmentCode=generateSync({secret});
    await page.getByLabel('Email').fill(credentials.email);
    await page.getByLabel('Password ·').fill(credentials.password);
    await page.getByLabel('Repeat password').fill(credentials.password);
    await page.getByLabel('Six-digit code').fill(enrollmentCode);
    await click('Create owner');
    await page.getByText('Save your sign-in details').waitFor();
    const address=await page.locator('#address').textContent();
    assert.ok(address.startsWith(origin+'/') && address.length===origin.length+44);
    credentials.slug=address.slice(origin.length+1);
    const codes=(await page.locator('#codes').textContent()).split('\n');
    assert.equal(new Set(codes).size,8);
    assert.equal((await context.cookies(origin)).length,0);
    await page.getByRole('button',{name:/Clear screen/}).click();
    for(const id of ['secret','address','codes']) assert.ok(!(await page.locator('#'+id).textContent()));
    await handoff();
    await page.goto(origin+'/'+credentials.slug);
    await page.getByLabel('Email').fill(credentials.email);
    await page.getByLabel('Password').fill(credentials.password);
    await page.getByLabel('Authenticator or recovery code').fill(codes[1]);
    await click('Sign in');
    await click('Create vault');
    const [cookie]=await context.cookies(origin);
    assert.ok(cookie.name==='__Host-vaultcms.sid' && cookie.httpOnly && cookie.secure && cookie.sameSite==='Strict');
    assert.equal((await context.cookies(publicOrigin)).length,0);
    await page.getByLabel('Vault name').fill('Browser rehearsal');
    await submit('Create vault');
    await click('New note');
    await page.getByLabel('Note path').fill('Research');
    await submit('Create note');
    await page.getByRole('dialog').waitFor({state:'hidden'});
    const editor=page.locator('.cm-content');
    await editor.click();
    await page.keyboard.insertText('# Field observations');
    await page.getByText('Saved',{exact:true}).waitFor();
    await page.reload();
    assert.equal(await editor.innerText(),'# Field observations');
    await click('Media library');
    await page.getByLabel('Upload media').setInputFiles({name:'Field.png',mimeType:'image/png',buffer:pixel});
    await page.getByText('Uploaded 1 of 1 files.').waitFor();
    await page.waitForFunction(()=>document.querySelector('.media-detail img')?.naturalWidth===1);
    const image=await page.locator('.media-detail img').getAttribute('src');
    assert.ok(image.includes('/media/'));
    await page.keyboard.press('Escape');
    await click('Site Studio');
    await page.getByLabel('Research.md',{exact:true}).check();
    await click('Preview website');
    const frame=page.frameLocator('iframe[title="Private website preview"]');
    await frame.locator('.shelf-list a').first().click();
    await frame.locator('article.md h1',{hasText:'Field observations'}).waitFor();
    await page.goto(origin+'/');
    await page.getByLabel('Account menu').click();
    await click('Sign out');
    await page.getByText(/Session closed/).waitFor();
    assert.equal((await context.cookies(origin)).length,0);
    assert.equal((await page.goto(new URL(image,origin).href)).status(),401);
    assert.equal((await page.goto(origin+'/reader/index.html')).status(),404);
    assert.equal(errors,0);
    return {credentials,codes,enrollmentCode,secret,image:new URL(image,origin).href};
  } finally {await browser.close();}
}
