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
  page.on('dialog',d=>d.accept());
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    const handle=await root.getFileHandle('2026年检验数据表.xlsx',{create:true});
    window.showOpenFilePicker=async()=>[handle];
    const b=XLSX.utils.book_new();
    const raw=[['序号','品名','规格','批号','数量','检验状态','产地','供应商','规格','检验日期','报告日期']];
    for(let i=1;i<=5;i++)raw.push(['','薄荷','统','YL123-26010'+i,10,i===5?'退货':'','安徽','','','2026.01.0'+i,'2026.01.09']);
    const product=[['成品名称','规格','批号','等级规格','数量','产地','检验日期','报告日期','','执行标准','检验项目']];
    for(const [title,data] of [['原料',raw],['成品',product]])XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet(data),title);
    const w=await handle.createWritable();await w.write(XLSX.write(b,{type:'array',bookType:'xlsx'}));await w.close();
  });
  const bar=page.locator('#ledger');await bar.locator('summary').click();await bar.locator('[data-ledger-file]').click();
  await bar.locator('[data-pick]').filter({hasText:'YL123-260101'}).click();
  await bar.locator('[data-card]').waitFor();await page.locator('[data-tab="ash"]').click();
  const weight=page.locator('[data-k="ash.Ws.1"]');await weight.fill('2.100');
  assert.match(await bar.innerText(),/草稿已保存/);
  await page.reload();await bar.locator('[data-resume]').click();
  await weight.waitFor();assert.equal(await weight.inputValue(),'2.100');
  assert.equal(await page.evaluate(()=>get('ash.Ws.1')),'2.100');
  for(let i=1;i<=4;i++){
    await page.waitForFunction(i=>document.querySelector('[data-sample]').textContent.includes('YL123-26010'+i),i,{timeout:4000});
    if(i!==1)assert.equal(await weight.inputValue(),'','换批不串值');
    const final=i===4?'10.2':'10.1';
    for(const [key,v] of Object.entries({W0a:'10',W0b:'10',Ws:'2',W1a:final,W1b:final}))for(const s of [1,2]) await page.locator(`[data-k="ash.${key}.${s}"]`).fill(v);
    if(i===4){assert.match(await bar.locator('[data-trend]').innerText(),/超出历史范围/);break;}
    await bar.locator('[data-archive]').click();await bar.locator('[data-next-batch]').click();
  }
  assert.equal(await bar.locator('[data-batch-list] option').count(),4);
  await bar.locator('[data-batch-list]').selectOption({index:0});
  await page.waitForFunction(()=>get('ash.W1b.1')==='10.1',null,{timeout:4000});
  assert.equal(await page.locator('[data-k="ash.W1b.1"]').inputValue(),'10.1');
  await page.locator('[data-initialize-project="ash"]').click();
  await page.reload();await bar.locator('[data-resume]').click();await weight.waitFor();
  assert.equal(await weight.inputValue(),'','初始化不能复活旧草稿');
  await bar.locator('[data-delete-draft]').click();assert.ok(await bar.locator('[data-resume]').isHidden());
  console.log('PASS reload, batch isolation, confirmed history, trend, skip returned goods');

  assert.deepEqual(errors,[]);
}finally{await browser.close()}
