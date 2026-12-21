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
  page.setDefaultTimeout(5000);
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    const file=await root.getFileHandle('含量对照品配置信息.xlsx',{create:true});
    window.showOpenFilePicker=async()=>[file];
    window.prepare=async (broken=false)=>{
      const book=XLSX.utils.book_new();
      const sheet=XLSX.utils.aoa_to_sheet([
        ['对照品名称','对照品批号','溶液配制批号','称样量（mg)','纯度（%）','配置浓度','备注'],
        ['桉油精','SINGLE',2026111101,9,98,9],
        ['艾叶混合对照品','1 桉：A-1',2026010101,2,99,0.3],['','2 龙：B-1','',1,98,0.1],
        ['艾叶混合对照品','龙:B-2',2026020201,3,97,0.4,'示例有限公司'],['',broken?'未知:X':'桉：A-2','',4,96,0.5]]);
      sheet['!merges']=['A3:A4','C3:C4','A5:A6','C5:C6'].map(XLSX.utils.decode_range);
      XLSX.utils.book_append_sheet(book,sheet,'2026年');const stream=await file.createWritable();await stream.write(XLSX.write(book,{type:'array',bookType:'xlsx'}));await stream.close();
    };
    await prepare();applyAssayTemplate('mugwort-borneol');
  });
  const panel=page.locator('.sheet.active .reference-link');
  const values=()=>page.evaluate(()=>assayGroupFromStore().map((t,i)=>['refBatch','refPurity','Cref'].map(k=>get(assayPrefixFor(i,t)+k))));
  await panel.locator('[data-ref-link]').click();await panel.locator('header small').filter({hasText:/更新于/}).first().waitFor();
  assert.deepEqual(await values(),[['B-2','97','0.4'],['A-2','96','0.5']]);
  assert.equal(await page.locator('[data-fixed-field="assay.refSource"]').innerText(),'待核对');
  await panel.locator('select:visible').first().selectOption({index:2});
  await page.waitForFunction(()=>get('assay.refBatch')==='B-1');
  assert.deepEqual(await values(),[['B-1','98','0.1'],['A-1','99','0.3']]);
  await page.evaluate(async()=>{await prepare(true);applyAssayTemplate('mugwort-eucalyptol-finished');});
  await panel.getByText(/混合记录待核/).first().waitFor();
  assert.deepEqual(await values(),[['','',''],['','','']]);
  assert.deepEqual(errors,[]);console.log('PASS mixed pair, reversed order, shared lot, no fallback');
} finally {await browser.close();}
