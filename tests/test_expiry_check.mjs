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
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    async function create(name,title,data,bookType='xlsx'){
      const h=await root.getFileHandle(name,{create:true}),b=XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet(data),title);
      const w=await h.createWritable();await w.write(XLSX.write(b,{type:'array',bookType}));await w.close();return h;
    }
    const files={};
    files['lab-reference']=await create('含量对照品配置信息.xlsx','2026年',[
      ['对照品名称','对照品批号','溶液配制批号','称样量（mg)','纯度（%）','配置浓度','备注'],['薄荷脑','R-12',2026013101,2,99.8,0.2012]]);
    files['lab-period']=await create('对照品对照药材效期.xls','Sheet1',[['品名','效期'],['薄荷脑','3个月']],'xls');
    files['lab-stock']=await create('标准对照品-对照药材库存.xlsx','标准对照品',[
      ['','序号','名称','批号','规格','未开封库存','已开封库存','状态','有效使用期限'],['',1,'薄荷脑','R-12','','','','','2026年2月28日'],['',2,'薄荷脑','R-13','','','','','2030年1月1日']]);
    window.showOpenFilePicker=async opt=>[files[opt.id]];
    applyAssayTemplate('mint-menthol');
  });
  const p=page.locator('.sheet.active .reference-link');
  assert.equal(await p.locator('[data-expiry-date]').count(),1,'效期核对入口');
  await p.locator('[data-ref-link]').click();await p.locator('[data-period]').click();await p.locator('[data-stock]').click();
  const date=p.locator('[data-expiry-date]');
  await date.fill('2026-01-30');await p.getByText(/配制晚于检验/).waitFor();
  await date.fill('2026-05-01');await p.getByText(/超过库存期限/).waitFor();
  const line=await p.locator('[data-expiry-note]').innerText();
  assert.match(line,/2026-04-30/);assert.match(line,/超过参考期/);assert.match(line,/待核/);
  assert.equal(await page.locator('[data-k="assay.Cref"]').inputValue(),'0.2012');
  await date.fill('2026-02-28');await p.getByText(/未见日期冲突/).waitFor();
  await page.evaluate(async()=>{const root=await navigator.storage.getDirectory();await root.removeEntry('标准对照品-对照药材库存.xlsx')});
  await p.locator('[data-ref-refresh]').click();await p.getByText(/库存表不可用/).waitFor();
  assert.doesNotMatch(await p.innerText(),/未见日期冲突/);
  console.log('PASS expiry dates, exact lot, inclusive date, missing source, trial');

  assert.deepEqual(errors,[]);
}finally{await browser.close()}
