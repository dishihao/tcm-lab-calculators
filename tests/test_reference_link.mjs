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
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    const h=await root.getFileHandle('含量对照品配置信息.xlsx',{create:true});
    window.showOpenFilePicker=async()=>[h];
    window.prepare=async (extra=[])=>{
      const book=XLSX.utils.book_new();
      const head=['对照品名称','对照品批号','溶液配制批号','称样量（mg)','纯度（%）','配置浓度','备注','首次峰面积'];
      const sheet=XLSX.utils.aoa_to_sheet([head,['薄荷脑','R2',2026020201,2,99.8,0.201,'',999],['薄荷脑','R1',2026010101,3,99,0.3],['芍药苷','P1',2026020201,1,97,0.1],...extra]);
      sheet.F2.z='0.0000';
      XLSX.utils.book_append_sheet(book,sheet,'2026年');
      const w=await h.createWritable();await w.write(XLSX.write(book,{bookType:'xlsx',type:'array'}));await w.close();
    };
    await prepare();applyAssayTemplate('mint-menthol');
  });
  const panel=page.locator('.sheet.active .reference-link');
  assert.equal(await panel.count(),1,'应显示对照品关联栏');
  const key=k=>page.locator(`[data-k="assay.${k}"]`).first();
  const wait=async value=>page.waitForFunction(v=>get('assay.Cref')===v&&document.querySelector('[data-k="assay.Cref"]').value===v,value,{timeout:5000});
  await panel.locator('[data-ref-link]').click();await wait('0.2010');
  assert.equal(await key('refBatch').inputValue(),'R2');assert.equal(await key('refPurity').inputValue(),'99.8');
  assert.equal(await key('refA.0').inputValue(),'');assert.ok(await key('useS').isDisabled());
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem(LS_KEY)).store['assay.Cref']),undefined);
  await page.evaluate(()=>prepare([['薄荷脑','R2',2026020201,2,99.8,0.0201]]));
  await panel.locator('[data-ref-refresh]').click();await panel.getByText(/多条/).last().waitFor({timeout:5000});await wait('');
  const sel=panel.locator('select').first();await sel.selectOption({index:2});await wait('0.0201');
  await page.evaluate(()=>prepare());await panel.locator('[data-ref-refresh]').click();
  await panel.getByText(/原选记录已变化/).waitFor({timeout:4000});await wait('');
  await sel.selectOption({value:''});await wait('0.2010');
  await page.evaluate(()=>prepare([['薄荷脑','R3',2026030301,2,99,'']]));
  await panel.locator('[data-ref-refresh]').click();await panel.getByText(/数据不全/).waitFor({timeout:4000});await wait('');
  await page.evaluate(()=>applyAssayTemplate('hplc-7xd890-1pe6alj'));await wait('0.1');
  assert.equal(await key('refBatch').inputValue(),'P1');
  await page.reload();await page.evaluate(()=>showTab('assay'));await wait('0.1');
  await panel.locator('[data-ref-manual]').first().click();await key('Cref').fill('0.42');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(450);await wait('0.42');
  assert.deepEqual(errors,[]);console.log('PASS: reference link, latest lot, duplicate choice, GC/HPLC, reload, manual');
}finally{await browser.close()}
