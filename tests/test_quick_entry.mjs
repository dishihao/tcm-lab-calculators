import assert from 'node:assert/strict';

import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/37475/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1100}});
  const errors=[];page.on('pageerror',error=>errors.push(String(error)));
  // Chrome requires a secure origin (not file://) for test file handles.
  await page.route('http://localhost/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if (path!=='/index.html' && !path.startsWith('/assets/')) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('..'+path,import.meta.url))});
  });
  await page.goto(process.env.TEST_BASE_URL || 'http://localhost/index.html',{timeout:90000});
  page.setDefaultTimeout(3500);
  await page.locator('[data-tab="moisture"]').click();
  const search=page.locator('[data-quality-search="moisture"]');
  await search.fill('薄荷');
  await search.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.sheet.active .quality-product-selected b').textContent(),'薄荷');
  await page.locator('.sheet.active [data-quality-template]').first().click();
  const inputs=page.locator('.sheet.active input[type=text][data-k]:not([readonly]):not(:disabled):visible');
  await page.evaluate(()=>{
    const original=computeCalc;
    window.calls=[];
    computeCalc=c=>{calls.push(c.id);return original(c)};
  });
  await inputs.first().fill('1.000');
  await inputs.first().press('Enter');
  assert.ok(await inputs.nth(1).evaluate(e=>document.activeElement===e));
  await page.keyboard.press('Shift+Enter');
  assert.ok(await inputs.first().evaluate(e=>document.activeElement===e));
  assert.deepEqual(await page.evaluate(()=>[...new Set(calls)]),['moisture']);
  await page.locator('[data-tab="assay"]').click();
  await page.locator('[data-k="assay.tech"]').selectOption('gc');
  const filter=page.locator('[data-assay-filter]');
  await filter.fill('薄荷');await filter.press('Enter');
  assert.equal(await page.locator('.sheet.active .quality-product-selected b').textContent(),'薄荷');
  await page.locator('[data-assay-template-button="mint-menthol"]').click();
  assert.equal(await page.locator('.sheet.active [data-batch]').getAttribute('placeholder'),'后六位或完整批号');
  assert.deepEqual(errors,[]);
  console.log('PASS: keyboard search, bidirectional entry, scoped calculations, GC quick filter');
}finally{await browser.close()}
