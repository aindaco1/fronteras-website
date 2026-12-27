import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { preview } from '../workers/forms/preview.mjs';

test('sponsor page, keyboard, no-script fallback, drafts and inbox on the festival origin', async t => {
  const {origin,dispose,db} = await preview(18809);
  let browser;
  t.after(async()=>{try {await browser?.close();} finally{await dispose();}});
  browser = await chromium.launch();
  const errors=[];
  async function open(path,width,javaScriptEnabled=true) {
    const page=await browser.newPage({viewport:{width,height:890},javaScriptEnabled});
    page.setDefaultTimeout(6000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    await page.goto(origin+path);
    return page;
  }
  const fallback=await open('/sponsor/',375,false);
  assert.ok(await fallback.locator('[data-fallback] a[href^="mailto:"]').isVisible());
  assert.equal(await fallback.locator('form').count(),0);
  const admin=await open('/admin/forms/',1280);
  const click=name=>admin.getByRole('button',{name,exact:true}).click();
  await click('Open local admin');
  await admin.getByRole('heading',{name:'Edit form'}).waitFor();
  assert.equal(await admin.locator('header nav [aria-current=page]').innerText(),'Forms');
  assert.equal(await admin.getByRole('link',{name:'Content',exact:true}).getAttribute('href'),'/admin/content/');
  await admin.locator('[data-appearance-toggle]').click();
  assert.equal(await admin.locator('html').getAttribute('data-theme'),'dark');
  for (const width of [320,390,1280]) {
    await admin.setViewportSize({width,height:890});
    assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await admin.getByText('alonso@dustwave.xyz',{exact:true}).waitFor();
  await admin.getByLabel('Send submissions to').fill('Team@example.test,TEAM@example.test');
  const included=admin.getByRole('checkbox',{name:'Include in email'});
  assert.equal(await included.count(),3);
  assert.ok(await included.first().isChecked());
  await included.first().uncheck();
  await click('Add question');
  assert.equal(await included.last().isChecked(),false);
  await included.last().check();
  await click('Remove field');
  await click('Add question');
  assert.equal(await included.last().isChecked(),false);
  await admin.locator('fieldset').last().getByLabel('Label').fill('Company website');
  await click('Save draft');
  await admin.getByText('Draft saved.',{exact:false}).waitFor();
  const visitor=await open('/sponsor/',375);
  await visitor.locator('[type=submit]:enabled').waitFor();
  for (const width of [1280,320,375]) {
    await visitor.setViewportSize({width,height:890});
    const widget=await visitor.locator('.sponsor-verification').boundingBox();
    assert.ok(widget.width>0 && widget.width<=300);
  }
  assert.equal(await visitor.getByLabel('Company website').count(),0);
  assert.equal(await visitor.locator('form[action*=formspree]').count(),0);
  assert.equal(await visitor.evaluate(()=>document.documentElement.scrollWidth),375);
  await visitor.getByLabel('Name *').fill('<b>Film</b>');
  await visitor.keyboard.press('Tab');
  assert.equal(await visitor.evaluate(()=>document.activeElement.name),'email');
  await visitor.keyboard.type('sponsor@example.test');
  await visitor.keyboard.press('Tab');
  assert.equal(await visitor.evaluate(()=>document.activeElement.name),'message');
  await visitor.keyboard.press('Tab');
  await visitor.keyboard.press('Enter');
  await visitor.locator('[role=status]').filter({hasText:'Thank you'}).waitFor();
  assert.equal(await db.prepare('SELECT count(*) AS n FROM sponsor_entries').first('n'),1);
  await click('Refresh inbox');
  await admin.locator('[data-workspace] summary').first().click();
  await admin.getByText('<b>Film</b>',{exact:true}).waitFor();
  admin.on('dialog',dialog=>dialog.accept());
  await click('Publish');
  await admin.locator('[role=status]').filter({hasText:'Updated'}).waitFor();
  await admin.getByText('team@example.test',{exact:true}).waitFor();
  assert.equal(await admin.locator('.admin-email-list .admin-items__item').count(),2);
  assert.equal(await included.first().isChecked(),false);
  assert.ok(await included.nth(1).isChecked());
  await visitor.reload();
  await visitor.getByLabel('Company website').waitFor();
  await admin.setViewportSize({width:375,height:900});
  assert.equal(await admin.evaluate(()=>document.documentElement.scrollWidth),375);
  assert.deepEqual(errors,[]);
});
