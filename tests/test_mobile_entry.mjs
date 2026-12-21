import assert from 'node:assert/strict';

import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/37475/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try{
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',error=>errors.push(String(error)));
  await page.goto(process.env.TEST_BASE_URL || new URL('../index.html',import.meta.url).href,{timeout:90000});page.setDefaultTimeout(5000);
  const shot=async n=>page.screenshot({path:`output/playwright/mobile-${n}.png`});
  const group=page.locator('#tabs .tab:visible');
  assert.equal(await group.count(),7);
  assert.ok((await group.first().boundingBox()).height>=44,'手机项目按钮需易点按');
  const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'页面不应左右溢出');
  await shot('home');
  await page.locator('[data-tab="moisture"]').tap();
  const search=page.locator('[data-quality-search="moisture"]');await search.fill('薄荷');
  await page.locator('[data-quality-product="薄荷"]').tap();
  await page.locator('.sheet.active [data-quality-template]').filter({hasText:'原料'}).first().tap();
  const entry=k=>page.locator(`[data-phone-field="${k}"]`);
  const original=k=>page.locator(`[data-k="${k}"]`).first();
  const field=entry('moisture.Ws.1');await field.waitFor();
  assert.equal(await field.getAttribute('inputmode'),'decimal');
  await field.fill('2.000');await field.press('Enter');
  assert.ok(await entry('moisture.Ws.2').evaluate(e=>document.activeElement===e));
  await entry('moisture.Ws.2').fill('2');await entry('moisture.Vwater.1').fill('0.2');
  assert.equal(await page.locator('[id="moisture.out.MEAN"]').textContent(),'','缺一份不汇总');
  await entry('moisture.Vwater.2').fill('0.204');
  await page.keyboard.press('Tab');await page.waitForTimeout(150);
  assert.equal(await original('moisture.Ws.1').inputValue(),'2.000');
  assert.equal(await page.locator('[id="moisture.out.MEAN"]').textContent().then(t=>parseFloat(t)),10.1);
  assert.match(await page.locator('.sheet.active .phone-totals').innerText(),/10.1/);
  await fits();await page.locator('[data-phone-jump="entry"]').tap();await page.waitForTimeout(350);await shot('water');
  await page.locator('.sheet.active [data-phone-view="paper"]').tap();await original('moisture.Ws.1').fill('2.100');
  await page.locator('.sheet.active [data-phone-view="entry"]').tap();assert.equal(await field.inputValue(),'2.100');
  await page.emulateMedia({media:'print'});assert.ok(await field.isHidden());assert.ok(await original('moisture.Ws.1').isVisible());await page.emulateMedia({media:'screen'});
  await page.evaluate(()=>applyAssayTemplate('mint-menthol'));
  await entry('assay.refA.0').fill('1065');assert.equal(await original('assay.refA.0').inputValue(),'1065');
  await entry('assay.smpA.2.1').fill('1200');assert.equal(await original('assay.smpA.2.1').inputValue(),'1200');
  await page.locator('[data-phone-step="prev"]').tap();
  assert.ok(await entry('assay.smpA.2.0').evaluate(e=>e===document.activeElement));
  await page.locator('[data-phone-step="done"]').tap();
  await page.locator('[data-phone-jump="entry"]').tap();await page.waitForTimeout(350);await shot('assay');
  for(const [width,height] of [[320,640],[360,780],[375,812],[430,930],[812,375]]){
    await page.setViewportSize({width,height});await fits();
    for(const id of ['impurity','ash','extract','sulfur','physicochemical','moisture','assay']){
      await page.locator(`[data-tab="${id}"]`).tap();await fits();
    }
  }
  await page.setViewportSize({width:1280,height:900});assert.ok(await page.locator('.phone-head').isHidden());assert.ok(await original('assay.refA.0').isVisible());
  assert.deepEqual(errors,[]);console.log('PASS six phone sizes, 7 tabs, two-way precision, second sample, keyboard, print, desktop');

}finally{await browser.close()}
