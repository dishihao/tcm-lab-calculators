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
  page.setDefaultTimeout(4500);
  assert.equal(await page.locator('#ledger').count(),1,'检验台账入口');
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    const handle=await root.getFileHandle('2026年检验数据表.xlsx',{create:true});
    window.showOpenFilePicker=async()=>[handle];
    window.fixture=async(spec='统')=>{
      const b=XLSX.utils.book_new();
      const raw=[['序号','品名','规格','批号','数量','检验状态','产地','供应商','规格','检验日期','报告日期'],
        ['','薄荷',spec,'YL123-260101',5,'农残','安徽','样例供应商','大货','2026.01.02','2026.01.09'],
        ['','薄荷','选','YL124-260101',8,'退货','','','','2026.01.02',''],
        ['','桑白皮','统','YL999-260102',5,'','','','','2026.01.03','']];
      const product=[['成品名称','规格','批号','等级规格','数量','产地','检验日期','报告日期','','执行标准','检验项目'],
        ['去壳砂仁','净制',260111,'选',2,'云南','2026.01.11','','','《上海市中药饮片炮制规范》2018年版及《中国药典》2025年版四部'],
        ['去壳砂仁','净制',260112,'选',2,'云南','2026.01.11','','','《北京市中药饮片炮制规范》2023年版'],
        ['小样','复测水分','','','','','','','','']];
      for(const [title,data] of [['原料',raw],['成品',product]]) XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet(data),title);
      const w=await handle.createWritable();await w.write(XLSX.write(b,{type:'array',bookType:'xlsx'}));await w.close();
    };
    await fixture(); applyAssayTemplate('mint-menthol');set('assay.Ws.1','8.01');save();
  });
  const bar=page.locator('#ledger');
  await bar.locator('summary').click();await bar.locator('[data-ledger-file]').click();
  await bar.getByText(/原料 3/).first().waitFor();
  const tabs=page.locator('#tabs [data-tab]:visible');
  const total=await tabs.count();
  await page.locator('[data-tab="extract"]').click();
  await bar.locator('[data-query]').fill('桑白皮');
  await bar.locator('[data-pick]').first().click();await bar.locator('[data-card]').waitFor();
  assert.deepEqual(await tabs.evaluateAll(nodes=>nodes.map(n=>n.dataset.tab)),['sulfur']);
  assert.equal(await page.evaluate(()=>curTab),'sulfur');
  await bar.locator('[data-leave]').click();assert.equal(await tabs.count(),total);
  await bar.locator('summary').click();
  await bar.locator('[data-query]').fill('260101');
  const rows=bar.locator('[data-pick]');assert.equal(await rows.count(),2);
  assert.ok(await rows.last().isDisabled());await rows.first().click();
  await bar.locator('[data-card]').waitFor();
  await page.locator('[data-tab="assay"]').click();
  assert.equal(await page.locator('.sheet.active [data-batch]').inputValue(),'YL123-260101');
  assert.equal(await page.locator('.sheet.active [data-spec]').inputValue(),'统');
  assert.equal(await page.evaluate(()=>get('assay.Ws.1')),'');
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    const create=async (name,title,rows,bookType)=>{
      const h=await root.getFileHandle(name,{create:true}), b=XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet(rows),title);
      const out=await h.createWritable();await out.write(XLSX.write(b,{type:'array',bookType}));await out.close();return h;
    };
    const water=await create('水分 .xls','原料',[['品名','规格','批号','请验日期','检验日期','水分'],['薄荷','选','YL123-260101','','','9%']],'xls');
    const ref=await create('含量对照品配置信息.xlsx','2026年',[
      ['对照品名称','对照品批号','溶液配制批号','称样量（mg)','纯度（%）','配置浓度','备注'],
      ['薄荷脑','R1',2026010801,1,99,0.15],['薄荷脑','R2',2026011001,2,99,0.25]],'xlsx');
    window.showOpenFilePicker=async options=>[options.id==='lab-reference'?ref:water];
  });
  await page.locator('.sheet.active [data-link]').click();
  await page.locator('.sheet.active [data-ref-link]').click();
  await page.getByText(/与当前规格不一致/).waitFor();
  await page.getByText(/晚于台账报告日期/).waitFor();
  assert.deepEqual(await page.evaluate(()=>[get('assay.Q'),get('assay.Cref')]),['','']);
  await page.locator('.sheet.active .reference-link select').first().selectOption({index:2});
  await page.waitForFunction(()=>get('assay.Cref')==='0.15',null,{timeout:4000});
  page.on('dialog',d=>d.accept());
  await page.locator('[data-tab="moisture"]').click();
  assert.equal(await page.evaluate(()=>qualityTemplateForCalc('moisture').product),'薄荷');
  await page.evaluate(()=>fixture('新规格'));await bar.locator('summary').click();
  await bar.locator('[data-ledger-refresh]').click();
  await bar.getByText(/台账已变化/).first().waitFor();
  await bar.locator('[data-leave]').click();assert.equal(await page.evaluate(()=>get('assay.Ws.1')),'8.01');
  await bar.locator('summary').click();await bar.locator('[data-query]').fill('260111');
  await rows.first().click();await bar.locator('[data-card]').waitFor();await page.locator('[data-tab="assay"]').click();
  assert.equal(await page.evaluate(()=>get('assay.template')),'amomum-bornyl-acetate-finished-shanghai');
  assert.equal(await page.evaluate(()=>LedgerLink.reportDate()),'');
  await bar.locator('[data-leave]').click();await bar.locator('summary').click();await bar.locator('[data-query]').fill('260112');
  await rows.first().click();await bar.locator('[data-card]').waitFor();await page.locator('[data-tab="assay"]').click();
  assert.equal(await page.evaluate(()=>get('assay.template')),'');
  assert.match(await bar.innerText(),/标准/);assert.deepEqual(errors,[]);
  console.log('PASS ledger: separate batches, special rows, date change, navigation and standards');
}finally{await browser.close()}
