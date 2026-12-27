import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { contentPreview } from '../scripts/content/preview.mjs';

test('local editing uses real pages and only writes to the disposable review copy', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fronteras-test-'));
  const { origin, dispose } = await contentPreview(18846, dir);
  let browser;
  t.after(async () => {
    await browser?.close();
    await dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const url = origin + '/admin/content/';
  assert.equal((await fetch(url + 'catalog')).status, 401);
  const cookie = (await fetch(url)).headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(url + 'record', { method: 'POST', headers: { cookie, origin: 'https://example.org' } })).status, 403);
  browser = await chromium.launch();
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 940 } });
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  async function open(route) {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !m.text().includes('409')) errors.push(m.text().slice(0, 200)); });
    page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'https://example.org/' : undefined));
    await page.goto(url + '#' + route);
    await page.locator('h1').waitFor();
    return page;
  }
  const page = await open('films');
  const click = label => page.getByRole('button', { name: label, exact: true }).click();
  const frame = page.frameLocator('iframe');
  const status = text => page.locator('#status').filter({ hasText: text }).waitFor();
  assert.equal(await page.locator('.card').count(), 33);
  const years = page.getByLabel('Filter by year');
  const caret = el => {
    const css = getComputedStyle(el);
    return [css.appearance, css.backgroundImage, parseFloat(css.paddingInlineEnd), css.backgroundPosition];
  };
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 920 });
    await years.focus();
    const [appearance, image, padding, position] = await years.evaluate(caret);
    assert.equal(appearance, 'none');
    assert.ok(padding >= 38);
    assert.equal(image.match(/linear-gradient/g)?.length, 2);
    assert.match(position, /14px/);
    await years.selectOption('2025');
    assert.equal(await years.inputValue(), '2025');
    await years.selectOption('');
  }
  await years.press('2');
  assert.equal(await years.inputValue(), '2025');
  await years.press('Tab');
  await years.selectOption('');
  await page.emulateMedia({ forcedColors: 'active' });
  assert.equal((await years.evaluate(caret))[0], 'auto');
  await page.emulateMedia({ forcedColors: 'none' });
  await page.getByRole('searchbox').fill('Dusty Deen');
  await page.locator('a[href="#films/coyote"]').click();
  await page.getByLabel('Film Title').waitFor();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 960 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await click('Preview');
  await frame.locator('.hero-with-laurel').waitFor();
  assert.equal(await frame.locator('iframe').count(), 0);
  await click('Close');
  const title = 'films/border-wall-construction-2020';
  const path = 'src/extrapages/' + title + '.njk';
  const original = await readFile(path, 'utf8');
  await page.goto(url + '#' + title);
  await page.getByText('Filmmaker 2').waitFor();
  await click('Move filmmaker 1 down');
  const bio = page.getByRole('textbox', { name: 'Bio' }).first();
  await bio.fill('A private draft');
  await bio.selectText();
  const toolbar = page.locator('[data-rich=bio]').first();
  await toolbar.getByRole('button', { name: 'Bold' }).click();
  await toolbar.getByRole('button', { name: 'Link' }).click();
  await click('Save draft');
  await status('Draft saved');
  await page.reload();
  await status('Draft saved');
  await click('Preview');
  await frame.locator('a[href="https://example.org/"]').or(frame.getByText('A private draft')).first().waitFor();
  assert.equal(await frame.locator('strong').filter({ hasText: 'A private draft' }).count(), 1);
  await click('Phone view');
  assert.equal((await page.locator('iframe').boundingBox()).width, 390);
  // A separate editor committed a change after this preview was built.
  const local = join(dir, 'local');
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args],
    { cwd: local, encoding: 'utf8' }).trim();
  const external = original.replace('layout:', '# Another edit\nlayout:');
  await writeFile(join(local, path), external);
  git('-c', 'user.name=Local test', '-c', 'user.email=test@example.test', 'commit',
    '--no-gpg-sign', '-m', 'Simulate another edit', '--', path);
  const head = git('rev-parse', 'HEAD');
  await click('Publish locally');
  await page.getByRole('dialog', { name: 'Source changed' }).waitFor();
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(await readFile(join(local, path), 'utf8'), external);
  await click('Use my version as draft');
  await status('Draft saved');
  await click('Preview');
  await frame.locator('strong').filter({ hasText: 'A private draft' }).waitFor();
  await click('Publish locally');
  await status('Published');
  assert.equal(git('diff', '--name-only', head, 'HEAD'), path);
  const updated = await readFile(join(dir, 'local', path), 'utf8');
  assert.ok(updated.indexOf('Julie') < updated.indexOf('Matthew'));
  assert.ok(updated.includes('href='));
  assert.ok(updated.includes('# Another edit'));
  assert.equal(await readFile(path, 'utf8'), original);
  await click('Restore previous version');
  await status('Draft saved');
  await click('Preview');
  await click('Publish locally');
  await status('Published');
  assert.equal(await readFile(join(dir, 'local', path), 'utf8'), external);
  assert.equal(git('diff', '--name-only', head, 'HEAD'), '');
  await page.goto(url + '#sponsors');
  await page.locator('.sponsors.cards').waitFor();
  assert.equal(await page.locator('.card').count(), 11);
  await page.getByLabel('Filter by year').selectOption('2025');
  await page.locator('a[href="#sponsors/dust-wave"]').click();
  const other = await open('sponsors/dust-wave');
  const tier = page.getByLabel('Sponsorship Tier');
  await tier.selectOption('partner');
  await tier.selectOption('organizer');
  assert.ok(await page.getByRole('button', { name: 'Save draft' }).isDisabled());
  await tier.selectOption('partner');
  await click('Preview');
  await frame.locator('img[alt="Dust Wave"]').waitFor();
  await page.getByLabel('Preview page').selectOption('1');
  await frame.locator('img[alt="Dust Wave"]').waitFor();
  await click('Close');
  await other.getByLabel('Sponsorship Tier').selectOption('sponsor');
  await other.getByRole('button', { name: 'Save draft' }).click();
  await other.getByRole('dialog').waitFor();
  assert.match(await other.locator('.comparison pre').first().textContent(), /"tier": "partner"/);
  await other.getByRole('button', { name: 'Load saved draft' }).click();
  await other.locator('#status').filter({ hasText: 'Draft saved' }).waitFor();
  assert.equal(await other.getByLabel('Sponsorship Tier').inputValue(), 'partner');
  await click('Discard draft');
  await status('Published');
  assert.deepEqual(errors, []);
});

test('hosted dashboard uses a private draft, review and explicit approval', async t => {
  const { preview } = await import('../workers/forms/preview.mjs');
  const { origin, dispose, db } = await preview(18819);
  t.after(dispose);
  const url = origin + '/admin/forms/content/';
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', d => d.accept());
  await page.route('**/*', r => r.request().url().startsWith(origin+'/') ? r.continue() : r.abort());
  assert.notEqual((await page.request.get(origin+'/api/forms/admin/content/drafts')).status(),200);
  assert.ok((await page.request.post(origin+'/api/forms/review',{headers:{Origin:origin}})).ok());
  for (const kind of ['posts','installations','films','sponsors']) {
    await page.goto(url+'#'+kind);
    const card = page.locator('.card[href^="#'+kind+'/"]').first();
    await card.waitFor();
    await card.click();
    await page.locator('#editor').waitFor();
    if(kind==='posts'){
      const when=page.locator('[name=date]');
      assert.equal(await when.getAttribute('type'),'datetime-local');
      await when.fill('');
      assert.equal(await when.evaluate(el=>el.validity.valueMissing),true);
      await when.fill('2028-02-29T13:23:41');
      await page.locator('select[name=tags]').selectOption('__other__');
      await page.getByLabel('Custom tag').fill('festival-news');
      await page.getByRole('button',{name:'Save draft'}).click();
      await page.locator('#status').filter({hasText:'Draft saved'}).waitFor();
      await page.reload();
      assert.equal(await when.inputValue(),'2028-02-29T13:23:41');
      assert.equal(await page.getByLabel('Custom tag').inputValue(),'festival-news');
      await page.getByRole('button',{name:'Discard draft'}).click();
      await page.getByRole('button',{name:'Discard draft'}).waitFor({state:'detached'});
    }else if(kind==='installations'){
      const all=page.locator('[name=showAllFilms]');
      if(await all.isChecked())await all.uncheck();
      const first=page.locator('[name=filmsScreened]').first();
      await first.check();
      await page.locator('[data-filter]').fill('no such film in this test');
      assert.ok(await first.isVisible() && await first.isChecked());
      assert.equal(await page.locator('[name=filmsScreened]:not(:checked):visible').count(),0);
      if(!await page.locator('[data-action=revert]').isDisabled()&&await page.locator('[data-action=revert]').isVisible())await page.locator('[data-action=revert]').click();
    }else if(kind==='films'){
      const video=page.locator('[name=youtubeId]');
      await video.fill('https://fake.example/Ab-cd_12345');
      assert.equal(await video.evaluate(el=>el.validity.valid),false);
      await video.fill('https://youtu.be/Ab-cd_12345');
      assert.equal(await video.inputValue(),'Ab-cd_12345');
      await page.locator('select[name=backgroundcolor]').selectOption('__other__');
      await page.getByLabel('Hex color').fill('FF3200');
      assert.equal(await page.locator('[type=color]').inputValue(),'#ff3200');
      await page.getByRole('button',{name:'Undo edits'}).click();
    }
    await page.setViewportSize({width:320,height:850});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),kind);
  }
  await page.getByRole('link',{name:'Forms',exact:true}).click();
  await page.getByRole('tabpanel',{name:'Edit form'}).waitFor();
  assert.equal(await page.locator('header nav [aria-current]').innerText(),'Forms');
  await page.getByRole('link',{name:'Content',exact:true}).click();
  await page.locator('.cards').waitFor();
  assert.equal(await page.locator('header nav [aria-current]').innerText(),'Content');
  await page.goto(url+'#sponsors/dust-wave');
  const tier = page.getByLabel('Sponsorship Tier');
  await tier.selectOption('partner');
  const click = name => page.getByRole('button',{name,exact:true}).click();
  await click('Save draft');
  await page.locator('#status').filter({hasText:'Draft saved'}).waitFor();
  await page.reload();
  await tier.waitFor();
  assert.equal(await tier.inputValue(),'partner');
  await click('Preview');
  await page.frameLocator('iframe').getByText('Editorial preview',{exact:false}).waitFor();
  await click('Publish');
  await page.getByText(/Publishing · reload/).waitFor();
  assert.equal(await db.prepare('SELECT state FROM content_drafts WHERE state=\'queued\'').first('state'),'queued');
  assert.deepEqual(errors,[]);
});

test('sign-in, email entry, sponsorship and content pages keep the festival icons',async()=>{
  const icons=async path=>{
    const html=await readFile('docs/'+path+'index.html','utf8');
    return html.match(/<link rel="(?:icon|apple-touch-icon|mask-icon)"[^>]*>/g);
  };
  const site=await icons('');
  assert.ok(site?.length);
  for(const path of ['admin/','admin/enter/','admin/forms/','admin/forms/content/'])
    assert.deepEqual(await icons(path),site,path);
});
