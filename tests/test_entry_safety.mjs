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
  page.setDefaultTimeout(4000);
  const field=k=>page.locator(`[data-k="${k}"]`).first();
  const shown=id=>page.locator(`[id="${id}"]`).innerText();
  await page.evaluate(()=>applyQualityTemplate('ash',qualityTemplatesFor('ash').find(t=>QUANTITATIVE_RECORD_LAYOUTS.templates[t.id].status==='mapped').id));
  for (const s of [1,2]) for(const [k,v] of Object.entries({Ws:'2',W0a:'10',W0b:'10',W1a:'10.1',W1b:'10.1'})) await field(`ash.${k}.${s}`).fill(v);
  assert.equal(Number(await shown('ash.out.MEAN')),5);
  for (const bad of ['-1','0','abc']){
    await field('ash.Ws.2').fill(bad);
    assert.equal(await shown('ash.out.MEAN'),'','无效称样量不能生成均值');
    assert.equal(await field('ash.Ws.2').getAttribute('aria-invalid'),'true');
  }
  await field('ash.Ws.2').fill('2');await field('ash.W1b.2').fill('9');
  assert.equal(await shown('ash.out.X.2'),'');assert.equal(await shown('ash.out.X.1'),'5.00');
  assert.match(await page.locator('.sheet.active .lab-check').innerText(),/空器皿/);
  await field('ash.W1b.2').fill('');await page.locator('.sheet.active [data-find-gap]').click();
  assert.ok(await field('ash.W1b.2').evaluate(t=>document.activeElement===t));
  await page.evaluate(()=>applyAssayTemplate('mint-menthol'));
  for(const [k,v] of Object.entries({Cref:'1',Q:'10','Ws.1':'1','Ws.2':'1',plates:'30000'}))await field('assay.'+k).fill(v);
  const peaks=page.locator('.sheet.active input[data-k^="assay.refA."],.sheet.active input[data-k^="assay.smpA."]');
  for(const input of await peaks.all())await input.fill('100');
  assert.ok(Number(await shown('assay.out.MEAN'))>0);
  for(const k of ['refA.4','smpA.2.1']){
    await field('assay.'+k).fill('');
    assert.equal(await shown('assay.out.MEAN'),'','缺针不得计算平均值');
    await field('assay.'+k).fill('100');
  }
  await field('assay.plates').fill('10');assert.match(await shown('assay.judge'),/系统适用性/);
  await field('assay.plates').fill('30000');await field('assay.refA.4').fill('900');
  assert.match(await shown('assay.judge'),/系统适用性/);
  assert.match(await page.locator('.sheet.active .lab-check').innerText(),/RSD/);
  await field('assay.refA.4').fill('100');await field('assay.Ws.1').fill('-1');
  assert.equal(await shown('assay.out.X.1'),'');
  await field('assay.Ws.1').fill('1');await field('assay.plates').fill('');
  assert.equal(await shown('assay.judge'),'系统适用性待核');
  await field('assay.plates').fill('30000');
  assert.ok(await page.locator('.sheet.active [data-trial-note]').isVisible());
  console.log('PASS: weights, gap navigation, required injections, plate count and RSD');

  assert.deepEqual(errors,[]);
}finally{await browser.close()}
