import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/37475/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1100}});
  const errors=[];page.on('pageerror',error=>errors.push(String(error)));
  await page.goto(process.env.TEST_BASE_URL || new URL('../index.html',import.meta.url).href);
  const coverage=await page.evaluate(()=>{
    const templates=[...QUALITY_TEMPLATES,...SULFUR_DIOXIDE_TEMPLATES],asset=QUANTITATIVE_RECORD_LAYOUTS,failures=[];
    for(const t of templates)if(!asset.templates[t.id])failures.push('missing status '+t.id);
    for(const [id,entry] of Object.entries(asset.templates)){
      if(entry.status==='mapped'&&entry.tableKeys.some(key=>!asset.tables[key]))failures.push('missing table '+id);
    }
    for(const [key,table] of Object.entries(asset.tables)){
      const holder=document.createElement('div');holder.innerHTML=GcWordTableRenderer.render({...table,templateId:'audit'},
        {input:binding=>`<input data-k="${binding.field}">`,output:binding=>`<div id="${binding.field}"></div>`,inlineInput:run=>`<input data-k="${run.field}">`});
      if(holder.querySelectorAll('table').length!==1)failures.push('bad table '+key);
      for(const binding of table.bindings){
        const selector=binding.role==='input'?`[data-k="${binding.field}"]`:`[id="${binding.field}"]`;
        if(holder.querySelectorAll(selector).length!==1)failures.push('binding '+key+' '+binding.field);
      }
    }
    return {failures,templates:templates.length,mapped:Object.values(asset.templates).filter(x=>x.status==='mapped').length,models:Object.keys(asset.tables).length};
  });
  assert.deepEqual(coverage.failures,[]);
  assert.equal(coverage.templates,5438);
  assert(coverage.mapped>5000);
  const cases={impurity:{M:100,M1:2},moisture:{W0a:10,W0b:10,Ws:2,W1a:11.8,W1b:11.8},ash:{W0a:10,W0b:10,Ws:2,W1a:10.1,W1b:10.1},extract:{W0a:10,W0b:10,Ws:2,W1:10.1,V:50,Vs:25,Q:0}};
  for(const [project,values] of Object.entries(cases)){
    const choice=await page.evaluate(project=>QUALITY_TEMPLATES.find(t=>t.item===project&&QUANTITATIVE_RECORD_LAYOUTS.templates[t.id]?.status==='mapped'&&(project!=='moisture'||t.methodType!=='fourth')),project);
    assert(choice);
    await page.evaluate(({project,id})=>{applyQualityTemplate(project,id);showTab(project);},{project,id:choice.id});
    for(const [key,value] of Object.entries(values))for(const sample of [1,2]){
      const input=page.locator(`[data-k="${project}.${key}.${sample}"]`);
      if(await input.count())await input.fill(String(value));
    }
    if(project==='extract'&&await page.locator('[data-k="extract.Q"]').count())await page.locator('[data-k="extract.Q"]').fill('0');
    const actual=Number((await page.locator(`[id="${project}.out.MEAN"]`).innerText()).replace(/[^\d.+-]/g,''));
    assert(Math.abs(actual-({impurity:2,moisture:10,ash:5,extract:10}[project]))<0.06,`${project}: unexpected result ${actual}`);
    const meanStep=page.locator(`[id="${project}.subst"] .mean-calculation`);
    assert.equal(await meanStep.count(),1,`${project}: 平均值缺少代入计算过程`);
    const sampleTexts=await Promise.all([1,2].map(i=>page.locator(`[id="${project}.out.X.${i}"]`).innerText()));
    assert.equal(await meanStep.locator('.num').innerText(),sampleTexts.map(s=>s.replace(/[^\d.+-]/g,'')).join(' + '));
    assert.equal(await meanStep.locator('.den').innerText(),'2');
    const second=page.locator(`[data-k="${project}.${project==='impurity'?'M':'Ws'}.2"]`);
    const previous=await second.inputValue();
    await second.fill('');
    assert.equal((await page.locator(`[id="${project}.out.MEAN"]`).innerText()).trim(),'',`${project}: 单份结果不得作为平行平均值`);
    assert.equal(await page.locator(`[id="${project}.judge"]`).innerText(),'待补第2份');
    await second.fill(previous);
    assert.equal(await meanStep.count(),1);
    if(project==='moisture'){
      assert(!(await page.locator('[id="moisture.out.X.1"]').innerText()).endsWith('%'),
        '左侧已有 % 单位时水分单值右侧不应重复显示');
      assert(!(await page.locator('[id="moisture.out.MEAN"]').innerText()).endsWith('%'),
        '左侧已有 % 单位时水分平均值右侧不应重复显示');
      const unitRendering=await page.locator('[id="moisture.out.MEAN"]').evaluate(element=>({
        spans:element.querySelectorAll('.word-cell-unit').length,
        pseudo:getComputedStyle(element,'::after').content,
      }));
      assert.equal(unitRendering.spans,0,'左侧已有 % 单位时水分结果不应再显示后缀');
      assert(['none','normal'].includes(unitRendering.pseudo),
        `水分结果不应通过伪元素重复显示单位：${unitRendering.pseudo}`);
    }
    if(project==='extract'){
      const qLayout=await page.locator('[data-k="extract.Q"]').locator('xpath=..').evaluate(wrapper=>{
        const input=wrapper.querySelector('[data-k="extract.Q"]').getBoundingClientRect();
        const unit=wrapper.querySelector('.word-cell-unit').getBoundingClientRect();
        const cell=wrapper.closest('td').getBoundingClientRect();
        return { gap:unit.left-input.right, unitRight:unit.right, cellRight:cell.right };
      });
      assert(qLayout.gap>=0, `浸出物水分 % 遮挡数值：${qLayout.gap.toFixed(1)}px`);
      assert(qLayout.unitRight<=qLayout.cellRight+1, '浸出物水分 % 超出单元格');
    }
    const table=page.locator('.sheet.active .word-record-table');
    assert.equal(await table.count(),1);
    const width=await table.evaluate(t=>t.getBoundingClientRect().width);
    await page.setViewportSize({width:390,height:844});
    assert(Math.abs((await table.evaluate(t=>t.getBoundingClientRect().width))-width)<0.2,project+' mobile width changed');
    await page.setViewportSize({width:1440,height:1100});
    await page.emulateMedia({media:'print'});
    assert(Math.abs((await table.evaluate(t=>t.getBoundingClientRect().width))-width)<0.2,project+' print width changed');
    await page.emulateMedia({media:'screen'});
    if(project==='moisture'){
      // 原记录的温度／时间空格已改为标准或原记录确定的固定文字（黑体），不再是可填输入框。
      const fixed=await page.locator('.sheet.active [data-fixed-field^="moisture.record."]').count();
      assert(fixed>0,'source temperature/hour conditions missing');
      assert.equal(await page.locator('.sheet.active [data-k^="moisture.record."]').count(),0,'fixed moisture conditions must not stay editable');
      assert.equal(await page.locator('.sheet.active [data-fixed-field^="moisture.record."].word-standard-value').count(),fixed,'fixed conditions must render as standard text');
    }
    fs.mkdirSync(new URL('../output/record-table-browser/',import.meta.url),{recursive:true});
    await page.locator('.sheet.active').screenshot({path:fileURLToPath(new URL(`../output/record-table-browser/${project}.png`,import.meta.url))});
  }
  await page.evaluate(() => {
    applyAssayProduct('公式精度测试品种');
    Object.assign(store, {
      'assay.name':'测试成分', 'assay.tech':'hplc', 'assay.mode':'external',
      'assay.dryBasis':'1', 'assay.Cref':'1.00', 'assay.Q':'11.10',
      'assay.Ws.1':'2.6272', 'assay.Ws.2':'2.5841',
      'assay.f.1':'10', 'assay.f.2':'10', 'assay.plates':'10000', 'assay.limval':'0'
    });
    for(let i=0;i<5;i++) store[`assay.refA.${i}`]='100.00';
    for(const sample of [1,2]) for(let i=0;i<2;i++) store[`assay.smpA.${sample}.${i}`]='50.00';
    computeAssay();
    showTab('assay');
  });
  const assayMeanStep=page.locator('[id="assay.subst"] .mean-calculation');
  assert.equal(await assayMeanStep.count(),1,'含量测定平均值缺少代入过程');
  const assayXs=await Promise.all([1,2].map(i=>page.locator(`[id="assay.out.X.${i}"]`).innerText()));
  assert.equal(await assayMeanStep.locator('.num').innerText(),assayXs.map(s=>s.replace(/[^\d.+-]/g,'')).join(' + '));
  assert.equal(await assayMeanStep.locator('.den').innerText(),'2');
  const assaySubstitution=await page.locator('#assay\\.subst').innerText();
  assert(assaySubstitution.includes('11.10%'), '含量测定公式没有保留水分源数据的两位小数');
  assert(assaySubstitution.includes('2.6272') && assaySubstitution.includes('2.5841'),
    '含量测定公式没有保留取样量源数据的四位小数');
  const moisturePrecisionTemplate=await page.evaluate(() => QUALITY_TEMPLATES.find(item =>
    item.item==='moisture' && item.methodType!=='fourth' && QUANTITATIVE_RECORD_LAYOUTS.templates[item.id]?.status==='mapped'));
  await page.evaluate(id => { applyQualityTemplate('moisture',id); showTab('moisture'); }, moisturePrecisionTemplate.id);
  for(const [key,value] of Object.entries({W0a:'100.00',W0b:'100.00',Ws:'10.00',W1a:'109.00',W1b:'109.00'})){
    for(const sample of [1,2]) await page.locator(`[data-k="moisture.${key}.${sample}"]`).fill(value);
  }
  const moistureSubstitution=await page.locator('#moisture\\.subst').innerText();
  assert(moistureSubstitution.includes('100.00 + 10.00 − 109.00'),
    '质量项目公式没有保留源数据的小数位');
  assert.deepEqual(errors,[]);
  console.log(`PASS: ${coverage.mapped}/${coverage.templates} mapped quantitative presets, ${coverage.models} distinct models; source bindings, computations, inline parameters and mobile widths`);
}finally{await browser.close();}
