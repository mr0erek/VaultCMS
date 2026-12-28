import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { chromium } from 'playwright';
import { generateSync } from 'otplib';
import { EventEmitter, once } from 'node:events';
import { fixture } from '../api/test/fixture.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const mobile = { width: 390, height: 844 };

async function openBrowser(t, registrationOpen = true, options = {}) {
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || undefined });
  const errors = [];
  // Node runs after hooks in registration order. Close the browser (and any PDF
  // viewer connections) before the fixture drains its HTTP server.
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  const { origin } = await fixture(t, { web: true, registrationOpen, ...options });
  const newPage = async (options) => {
    // Separate contexts ensure that visitors never inherit the editor's cookies.
    const page = await browser.newPage(options);
    page.setDefaultTimeout(20000);
    page.on('pageerror', (error) => errors.push(error.message));
    return page;
  };
  const page = await newPage();
  await page.goto(origin);
  return { origin, page, newPage };
}

async function workspace(t) {
  const { origin, page, newPage } = await openBrowser(t);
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
  await page.getByText('Get started').click();
  await page.getByLabel('Email').fill(`${randomUUID()}@example.com`);
  await page.getByLabel('Password').fill(randomUUID());
  await click('Create account');
  await button(page, 'Create vault').waitFor();
  return { origin, page, newPage, click, submit, editor, newNote };
}

test('email signup, authenticator enrollment, recovery login and password reset in the browser', async t => {
  const inbox = new EventEmitter();
  const { page, newPage, origin } = await openBrowser(t, true, { sendMail: async message => inbox.emit('mail', message.text) });
  const email = `${randomUUID()}@example.com`;
  const password = randomUUID();
  const receive = () => once(inbox, 'mail', { signal: AbortSignal.timeout(30000) }).then(([text]) => text.split('\n')[1]);
  await page.getByText('Get started').click();
  await page.getByLabel('Email').fill(email);
  const signup = receive();
  await button(page, 'Send signup link').click();
  await page.goto(await signup);
  await page.getByLabel('New password').fill(password);
  await button(page, 'Create account').click();
  await page.getByText(/Password saved/).waitFor();
  assert.ok(page.url().endsWith('#/account-link'));
  await page.getByText('Return to VaultCMS').click();
  const login = async (scope, value) => {
    await scope.getByLabel('Email').fill(email);
    await scope.getByLabel('Password', { exact: true }).fill(value);
    await button(scope, 'Sign in').click();
  };
  await login(page, password);
  await page.getByLabel('Account menu').click();
  await button(page, 'Account security').click();
  await page.getByText('Verified', { exact: true }).waitFor();
  await page.getByLabel('Current password').fill(password);
  await button(page, 'Set up authenticator').click();
  const secret = await page.locator('.security code').textContent();
  await page.getByLabel('Six-digit code').fill(generateSync({ secret }));
  await button(page, 'Confirm authenticator').click();
  const backup = (await page.locator('.security pre').textContent()).split('\n');
  assert.equal(backup.length, 8);
  await button(page, 'I saved my codes').click();
  await page.getByText('This device').waitFor();
  const other = await newPage();
  await other.goto(`${origin}/#/login`);
  await other.getByText('Forgot password?').click();
  await other.getByLabel('Email').fill(email);
  const reset = receive();
  await button(other, 'Send reset link').click();
  await other.goto(await reset);
  const next = randomUUID();
  await other.getByLabel('New password').fill(next);
  await button(other, 'Reset password').click();
  await other.getByText(/Password saved/).waitFor();
  await other.getByText('Return to VaultCMS').click();
  await login(other, next);
  await other.getByLabel('Authenticator or recovery code').fill(backup[0]);
  await button(other, 'Sign in').click();
  await button(other, 'Create vault').waitFor();
  await page.reload();
  await button(page, 'Sign in').waitFor();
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
  await page.getByLabel('New file path').fill('Reading');
  await click('New Base');
  await page.getByLabel('View name').fill('Course list');
  await page.getByLabel('Layout').selectOption('cards');
  await page.getByLabel('View filter').fill('file.hasTag("lesson")');
  await click('Add view');
  await page.getByLabel('View name').fill('Table view');
  await click('Save files');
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

test('Canvas workspace supports gestures, autosave, history, trash and scoped coediting', async t => {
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
  await page.locator('.board-tools').click({ position: { x: 1, y: 1 } });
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
  await click('File history');
  await page.locator('dialog summary').first().click();
  page.once('dialog', dialog => dialog.accept());
  await submit('Restore version');
  await cards.locator('strong', { hasText: 'Sketch' }).waitFor();
  await saved(page);
  page.once('dialog', dialog => dialog.accept());
  await click('Delete file');
  await click('File trash (1)');
  await submit('Restore file');
  await cards.nth(1).waitFor();
  const guest = await newPage();
  await guest.goto(`${origin}/#/signup`);
  await guest.getByLabel('Email').fill(`${randomUUID()}@example.com`);
  await guest.getByLabel('Password').fill(randomUUID());
  await button(guest, 'Create account').click();
  const inbox = async () => {
    await guest.getByLabel('Account menu').click();
    await button(guest, 'Shared canvases').click();
  };
  await inbox();
  await button(guest, 'Create recipient code').click();
  const code = await guest.getByLabel('Your recipient code').inputValue();
  await click('Share');
  await page.getByLabel('Private label').fill('Review partner');
  await page.getByLabel('Recipient code').fill(code);
  await submit('Grant edit access');
  await page.getByText('Review partner').waitFor();
  await submit('Close');
  await guest.reload();
  await inbox();
  await guest.getByRole('link', { name: 'Shared.canvas' }).click();
  await guest.locator('.board-card').first().waitFor();
  assert.doesNotMatch(await guest.locator('body').innerText(), /Owner-only|Review partner/);
  assert.equal(await button(guest, 'Share').count(), 0);
  await guest.getByLabel('Selected card').selectOption({ index: 1 });
  await guest.getByRole('textbox', { name: 'Card text', exact: true }).fill('Shared update');
  await saved(guest);
  await cards.getByText('Shared update').waitFor();
  await page.getByLabel('Selected card').selectOption({ index: 1 });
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
    await guest.route('**/api/v1/shared-canvases/**', intercept);
    try {
      await guest.getByRole('textbox', { name: 'Card text', exact: true }).fill(value);
      await Promise.race([held.promise, new Promise((_, reject) => {
        AbortSignal.timeout(15000).onabort = () => reject(Error('No guest save'));
      })]);
      await editOwner();
      await saved(page);
    } finally { release.resolve(); }
    await sent.promise;
    await guest.unroute('**/api/v1/shared-canvases/**', intercept);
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
  await click('Share');
  await submit('Revoke');
  await guest.getByText(/access revoked/i).waitFor();
  await submit('Close');
  await page.setViewportSize(mobile);
  assert.ok(await fits(page));
  await click('Hide details');
  assert.ok((await page.locator('.board-surface').boundingBox()).width >= 380);
});

test('closed beta offers sign-in even on a direct signup link', async (t) => {
  const { origin, page } = await openBrowser(t, false);
  await page.getByText('Open your workspace').waitFor();
  assert.equal(await page.locator('a[href="#/signup"]').count(), 0);
  await page.goto(`${origin}/#/signup`);
  await page.getByText('New registrations are closed.').waitFor();
  await button(page, 'Sign in').waitFor();
  assert.equal(await button(page, 'Create account').count(), 0);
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
  await page.getByText('Welcome back').waitFor();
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
  await click('silence.wav');
  await page.waitForFunction(() => document.querySelector('.media-detail audio')?.duration === 1);
  await click('Insert into note');
  await page.getByText('Saved', { exact: true }).waitFor();
  await click('read');
  await page.locator('.prose iframe').waitFor();
  await page.locator('.prose audio').waitFor();
});

test('private media, explicit publication, anonymous reading and revocation', async (t) => {
  const { origin, page, newPage, click, submit, editor, newNote } = await workspace(t);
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
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('paper');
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
  await page.getByText('Branding & typography').click();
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
    ...Array.from(document.styleSheets, sheet => sheet.href),
  ]);
  const previewLook = await appearance(reader);
  assert.equal(previewLook[0], '#f9f7f2');
  await click('Exit fullscreen preview');
  await click('Publish website');
  const url = await page.getByText('View site', { exact: true }).getAttribute('href');
  const visitor = await newPage({ viewport: mobile });
  const siteId = new URL(url).searchParams.get('site');
  await visitor.goto(`${origin}/#/site/${siteId}`);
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
  await page.locator('.note-row').getByText('Secrets').waitFor();
  assert.equal(await page.locator('.note-row').count(), 1);
  await click('Websites');
  await page.getByRole('heading', { name: 'Websites', level: 1 }).waitFor();
  await page.getByRole('article').getByRole('link', { name: 'Site Studio' }).click();
  await page.getByRole('checkbox', { name: 'My image.png' }).uncheck();
  await click('Preview website');
  await button(page, 'Publish update').waitFor();
  assert.equal((await visitor.request.get(origin + livePath)).status(), 200);
  await click('Publish update');
  await page.getByText(/Website published/).waitFor();
  assert.equal((await visitor.request.get(origin + livePath)).status(), 404);
  await page.getByText('Deployment history', { exact: true }).click();
  await page.getByRole('button', { name: /^Review deployment #/ }).click();
  await reader.locator('.hero-image').waitFor();
  assert.equal((await visitor.request.get(origin + livePath)).status(), 404);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: /^Republish deployment #/ }).click();
  await page.getByText(/Website published/).waitFor();
  assert.equal((await visitor.request.get(origin + livePath)).status(), 200);
  assert.equal(await page.getByRole('checkbox', { name: 'My image.png' }).isChecked(), false);
  page.once('dialog', (dialog) => dialog.accept());
  await click('Unpublish site');
  await page.getByText(/Site unpublished/).waitFor();
  await visitor.reload();
  await visitor.getByText(/not published/).waitFor();
});

test('Knowledge Explorer publishes only the reviewed library, graph, guided Canvas and Base', async (t) => {
  const { page, origin, newPage, click, submit } = await workspace(t);
  const board = JSON.stringify({
    nodes: [
      { id: 'start', type: 'file', file: 'Start.md', x: 0, y: 0, width: 340, height: 250, plugin: 'private-plugin' },
      { id: 'finish', type: 'text', text: 'Read the map', x: 420, y: 0, width: 220, height: 150 },
    ],
    edges: [{ id: 'path', fromNode: 'start', toNode: 'finish' }],
  });
  const files = {
    'Start.md': '---\ntags: [coast]\naliases: [Portside]\nkey: private-key\n---\n# Lighthouse\n\nTry [[Walk]]\n\n![[List.base]]\n\n```js\nconst flag = true;\n```',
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
  await page.getByText('Branding & typography').click();
  await page.getByRole('textbox', { name: 'Headline' }).fill('Field guide');
  await page.getByText('Homepage & navigation').click();
  await page.getByLabel('Code comparison example links to').selectOption({ label: 'Start.md' });
  await click('Preview website');
  const preview = page.frameLocator('iframe[title="Private website preview"]');
  await preview.locator('.hero h1', { hasText: 'Field guide' }).waitFor();
  const url = await page.getByLabel('Open private preview').getAttribute('href');
  const visitor = await newPage();
  await visitor.goto(origin + url);
  await visitor.getByText(/Sign in and rebuild/).waitFor();
  assert.equal(await visitor.locator('.shelf-list').count(), 0);
  await click('Publish website');
  const live = await page.getByText('View site', { exact: true }).getAttribute('href');
  const response = await visitor.request.get(`${origin}/api/v1/sites/${new URL(live).searchParams.get('site')}`);
  assert.doesNotMatch(await response.text(), /private-|Secret\.md|Hidden-cabin|unpublished-base|issues|orphans/);
  await visitor.goto(live);
  const hero = visitor.locator('.hero h1');
  await hero.waitFor();
  assert.equal(await hero.textContent(), 'Field guide');
  await visitor.locator('[data-example="0"]').click();
  await visitor.locator('.diff-mode:visible').getByText(/Draft site/).first().waitFor();
  await visitor.locator('.board-preview .text-link').click();
  await visitor.locator('.guide-progress', { hasText: 'Step 1 of 2' }).waitFor();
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
  await visitor.locator('.reader-tools [data-bookmark]').click();
  await visitor.locator('[data-action="reader-settings"]').click();
  await visitor.locator('#reader-settings [value="paper"]').check();
  await button(visitor, 'Apply settings').click();
  await visitor.reload();
  await visitor.locator('.reader-tools [data-bookmark][aria-pressed="true"]').waitFor();
  assert.equal(await visitor.locator('html').evaluate(el => el.style.getPropertyValue('--theme-bg')), '#f9f7f2');
  await visitor.locator('#rail a[href="#bookmarks"]').click();
  await visitor.locator('#main').getByText('Lighthouse').first().waitFor();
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
  await page.getByText('Welcome back').waitFor();
});
