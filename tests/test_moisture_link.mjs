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
  await page.evaluate(()=>applyAssayTemplate('patchouli-patchoulol'));
  const panel=page.locator('.sheet.active .water-link');
  assert.equal(await panel.count(),1,'气相水分关联栏');
  for(const [variant,name] of [['national','砂仁'],['shanghai','去壳砂仁'],['beijing','砂仁米']]){
    await page.evaluate(v=>applyAssayTemplate('amomum-bornyl-acetate-finished-'+v),variant);
    assert.equal(await panel.locator('strong').textContent(),'网页水分 · '+name);
  }
  await page.evaluate(()=>applyAssayTemplate('patchouli-patchoulol'));
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    const handle=await root.getFileHandle('水分 .xls',{create:true});
    window.showOpenFilePicker=async()=>[handle];
    window.updateWater=async value=>{
      const book=XLSX.utils.book_new();
      for(const [kind,name,batch] of [['原料','广藿香','YL-01'],['成品','巴戟肉',231101]]){
        const sheet=XLSX.utils.aoa_to_sheet([['品名','规格','批号','请验日期','检验日期','水分'],
          [name,'统',batch,'','',value],[name,'统','02','','','8.5%实测13.4%'],
          [name,'统','03','','','9%'],[name,'选','03','','','7%'],['阿胶','统','04','','','10%'],
          [name,'统','YL001-260801','','','11.7%'],['其他','统','YL002-260801','','','8%'],
          [name,'统','YL003-260802','','','9%'],[name,'统','YLD003-260802','','','7%']]);
        sheet.F2.z='0.00%'; XLSX.utils.book_append_sheet(book,sheet,kind);
      }
      const w=await handle.createWritable(); await w.write(XLSX.write(book,{type:'array',bookType:'xls'}));await w.close();
    };
    await updateWater(0.12);
  });
  await panel.getByText('关联水分表',{exact:true}).click();
  const batch=panel.locator('[data-batch]');
  const q=page.locator('.sheet.active input[data-k*=".Q"]');
  const expectQ=async value=>page.waitForFunction(v=>{
    const fields=[...document.querySelectorAll('.sheet.active input[data-k*=".Q"]')];
    return fields.length&&fields.every(t=>t.value===v && get(t.dataset.k)===v);
  },value,{timeout:5000});
  await batch.fill('260801');await expectQ('11.7');
  assert.match(await panel.innerText(),/YL001-260801/);
  await batch.fill('260802');await panel.getByText(/多条/).waitFor({timeout:2500});await expectQ('');
  await batch.fill('YLD003-260802');await expectQ('7.0');
  await batch.fill('YL999-260801');await panel.getByText(/未找到/).waitFor({timeout:2500});await expectQ('');
  await batch.fill('YL-01');await expectQ('12.0');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem(LS_KEY)).store['assay.Q']),undefined);
  await page.evaluate(()=>updateWater(0.135));
  await page.locator('.sheet.active input[data-k="assay.Ws.1"]').first().fill('1.2',{timeout:3000});
  await expectQ('13.5');
  await batch.fill('02');await expectQ('');await panel.getByText(/异常/).waitFor({timeout:3000});
  await batch.fill('03');await panel.getByText(/多条/).waitFor({timeout:3000});await expectQ('');
  await panel.locator('[data-spec]').fill('选');await expectQ('7.0');
  await page.evaluate(()=>applyQualityTemplate('extract','q-extract-nbym9r'));
  await panel.getByText(/已关联 水分 \.xls/).waitFor({timeout:2000});
  await batch.fill('260801');await panel.getByText(/未找到/).waitFor({timeout:2500});await expectQ('');
  await batch.fill('231101');await expectQ('13.5');
  for(const [field,value] of Object.entries({W0b:'10',W1:'10.1',Ws:'2',V:'100',Vs:'25'})){
    await page.locator(`[data-k="extract.${field}.1"]`).fill(value);
  }
  await expectQ('13.5');
  const output=page.locator('[id="extract.out.X.1"]');
  assert.equal(Number(await output.textContent()),Number((20/(1-0.135)).toFixed(2)));
  await batch.fill('23110');assert.equal(await output.textContent(),'');
  await panel.getByText(/未找到/).waitFor({timeout:3000});
  await page.evaluate(()=>applyAssayTemplate('hplc-effye8-1ch93u6'));
  await batch.fill('04');await expectQ('10.0');assert.ok(await q.count()>1);
  await page.reload();await page.evaluate(()=>showTab('assay'));await expectQ('10.0');
  await panel.getByText('手动填写',{exact:true}).click();await q.first().fill('6.2');
  await page.waitForTimeout(400);assert.equal(await q.first().inputValue(),'6.2');
  await page.reload();await page.evaluate(()=>showTab('assay'));
  await panel.getByText('自动匹配',{exact:true}).click();await expectQ('10.0');
  await page.evaluate(()=>{
    const original=FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile=async()=>{throw new DOMException('denied','NotAllowedError')};
    FileSystemFileHandle.prototype.requestPermission=async function({mode}){
      if(mode!=='read') throw Error('not read-only');
      FileSystemFileHandle.prototype.getFile=original;
      return 'granted';
    };
  });
  await panel.locator('[data-check]').click();await expectQ('');
  await panel.getByText('重新授权',{exact:true}).click({timeout:2500});await expectQ('10.0');
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    await root.removeEntry('水分 .xls');
  });
  await panel.locator('[data-check]').click();await expectQ('');
  await panel.getByText(/无法读取/).waitFor({timeout:3000});
  await page.evaluate(()=>showTab('ash'));assert.equal(await panel.count(),0);
  await page.evaluate(()=>applyAssayTemplate('patchouli-patchoulol'));
  assert.equal(await batch.inputValue(),'');
  await page.locator('.sheet.active [data-k="assay.dryBasis"]').uncheck();
  assert.equal(await panel.count(),0);
  assert.deepEqual(errors,[]); console.log('水分关联浏览器测试通过');
}finally{await browser.close()}
