'use strict';
// Explicitly confirmed results are separate from editable drafts. Neither is written to a workbook.
window.BatchBook=(()=>{
  const prefix='tcm-batches:v1:', lastKey=prefix+'last', resultsKey=prefix+'results';
  let root,current,group=[],switchTo,revision,conflict=false;
  const field=key=>root.querySelector(`[data-${key}]`);
  const identity=r=>[r.kind,r.name,r.batch,r.spec,r.grade,r.exam,r.row,r.standard,r.report];
  const id=r=>JSON.stringify(identity(r));
  const key=r=>prefix+'draft:'+id(r);
  const read=k=>JSON.parse(localStorage.getItem(k)||'null');
  function last(){
    try{return read(lastKey);}catch{return null;}
  }
  function resumeLabel(){
    const btn=field('resume'),saved=last();
    btn.hidden=!!current||!saved;
    if(saved)btn.textContent=`恢复草稿 · ${saved.name} ${saved.batch}`;
  }
  function init(panel,select,resume){
    root=panel;switchTo=select;
    const btn=document.createElement('button');btn.dataset.resume='';btn.onclick=()=>resume(last());
    root.querySelector('details').after(btn);
    const controls=document.createElement('div');controls.className='batch-tools';
    controls.innerHTML=`<div class="ledger-tools"><button data-prev-batch>上一批</button><select data-batch-list aria-label="同品种批次"></select><button data-next-batch>下一批</button><small data-draft role="status"></small><button data-delete-draft>清空本批草稿</button></div>
      <div class="ledger-tools"><button data-archive>确认记入历史</button><div data-trend></div></div>`;
    field('card').append(controls);
    field('batch-list').onchange=e=>jump(e.target.selectedIndex);
    field('prev-batch').onclick=()=>jump(position()-1);
    field('next-batch').onclick=()=>jump(position()+1);
    field('archive').onclick=archive;
    field('delete-draft').onclick=()=>{
      if(!current||!confirm('清空本批全部项目的草稿并返回普通表单？已确认的历史结果不受影响。'))return;
      try{
        localStorage.removeItem(key(current));
        if(last()?.id===id(current))localStorage.removeItem(lastKey);
        window.LedgerLink.discard();
      }catch{field('draft').textContent='清除失败，请检查浏览器存储权限';}
    };
    window.addEventListener('storage',e=>{
      if(current && (e.key===key(current)||e.key===null)){
        conflict=true;field('draft').textContent='另一窗口已修改草稿，暂停覆盖，请先留存本页数据';
      }
      if(e.key===resultsKey)render();
    });
    resumeLabel();
  }
  const position=()=>group.findIndex(r=>r.key===current?.key);
  function jump(i){
    field('batch-list').selectedIndex=position();
    if(group[i] && i!==position())switchTo(group[i]);
  }
  function batches(rows){
    if(!current)return;
    group=rows.filter(r=>!r.reason&&r.name===current.name&&r.kind===current.kind)
      .sort((a,b)=>a.exam.localeCompare(b.exam)||a.batch.localeCompare(b.batch)||a.row-b.row);
    const select=field('batch-list');
    select.replaceChildren(...group.map((r,i)=>new Option(`${r.batch} · ${r.spec||'未填规格'} · 第${r.row}行`,String(i))));
    select.selectedIndex=position();
    field('prev-batch').disabled=position()<=0;
    field('next-batch').disabled=position()<0||position()===group.length-1;
  }
  function enter(row,rows){
    current=row;conflict=false;revision=null;resumeLabel();batches(rows);
    try{
      const saved=read(key(row));
      if(saved && saved.id===id(row) && typeof saved.data==='object'){
        revision=saved.version;
        field('draft').textContent='已恢复本批草稿 · 自动值重新核对';
        return saved;
      }
      field('draft').textContent='本批独立录入 · 输入后自动保存';
    }catch{conflict=true;field('draft').textContent='无法读取草稿，请勿关闭页面';}
    return null;
  }
  function save(data){
    if(!current || conflict)return false;
    try{
      if((read(key(current))?.version??null)!==revision){
        conflict=true;field('draft').textContent='草稿有其他版本，暂停覆盖';return false;
      }
      const version=crypto.randomUUID();
      const values=Object.fromEntries(Object.entries(data).filter(([k,v])=>!k.startsWith('__') && ['string','number','boolean'].includes(typeof v)));
      localStorage.setItem(key(current),JSON.stringify({id:id(current),tab:curTab,data:values,version}));
      revision=version;
      localStorage.setItem(lastKey,JSON.stringify({id:id(current),name:current.name,batch:current.batch}));
      field('draft').textContent='草稿已保存 · '+new Date().toLocaleTimeString('zh-CN',{hour12:false});
      return true;
    }catch{field('draft').textContent='保存失败，请勿刷新或关闭页面';return false;}
  }
  function leave(){current=null;group=[];resumeLabel();}
  function records(){
    const row=window.LedgerLink.sample(curTab);
    if(!row||curTab==='physicochemical')return [];
    const assay=curTab==='assay';
    const items=assay?assayGroupFromStore():[qualityTemplateForCalc(curTab)];
    return items.map((tpl,i)=>{
      const pre=assay?assayPrefixFor(i,tpl):curTab+'.';
      const value=document.getElementById(pre+'out.MEAN')?.textContent.replace(/[^0-9.\-]/g,'')||'';
      const judge=document.getElementById(pre+'judge');
      const unit=assay?assayUnit(pre):curTab==='sulfur'?'mg/kg':'%';
      const label=assay?get(pre+'name'):CALCS.find(c=>c.id===curTab).tab;
      const series=JSON.stringify([row.name,row.kind,row.spec,row.grade,row.standard,curTab,tpl.id,label,unit,get(pre+'mode'),get(pre+'dryBasis'),get(pre+'limop'),get(pre+'limval'),get(pre+'limmax')]);
      const valid=!!value && Number.isFinite(+value) && !!judge?.matches('.pass,.fail');
      return {series,batch:row.batch,date:row.exam,value,label,unit,valid};
    });
  }
  function allowed(items){
    const sheet=document.querySelector('.sheet.active');
    return items.length>0 && items.every(r=>r.valid) && !sheet.querySelector('.lab-gap,.lab-danger,[data-expiry-note].error,[data-expiry-note][aria-busy=true]');
  }
  function archive(){
    const items=records();
    if(!allowed(items) || !confirm('请确认本批数据已核对。保存各项平均值供同模板对比，同批结果将更新。仅用于本机趋势参考。'))return;
    try{
      const prior=read(resultsKey)||[];
      const next=prior.filter(r=>!items.some(x=>x.series===r.series&&x.batch===r.batch));
      localStorage.setItem(resultsKey,JSON.stringify([...next,...items]));
      render();
    }catch{field('trend').textContent='历史保存失败，请检查本地存储';}
  }
  function render(){
    if(!current)return;
    const items=records(),box=field('trend'),button=field('archive');
    button.hidden=!items.length;
    button.disabled=!allowed(items);
    button.title=button.disabled?'请先补全数据、核对效期和系统适用性':'';
    box.replaceChildren();
    let history;
    try{history=read(resultsKey)||[];}catch{box.textContent='本地历史不可用';return;}
    for(const item of items){
      const all=history.filter(r=>r.series===item.series && r.date<=item.date);
      const saved=all.find(r=>r.batch===item.batch);
      const comparable=all.filter(r=>r.batch!==item.batch).sort((a,b)=>a.date.localeCompare(b.date)||a.batch.localeCompare(b.batch)).slice(-10);
      const numbers=comparable.map(r=>Number(r.value));
      const low=Math.min(...numbers),high=Math.max(...numbers);
      const outside=numbers.length>=3 && item.value && (+item.value<low||+item.value>high);
      const line=document.createElement('div');
      const flag=saved ? (saved.value===item.value?'本批已记录 · ':'本批曾记录 · '):'';
      const range=numbers.length?`近 ${numbers.length} 批 ${low}–${high} ${item.unit}`:'暂无同规格、同模板历史';
      line.textContent=`${item.label} · ${flag}${range}${outside?' · 超出历史范围，请复核（非限度判定）':''}`;
      if(outside)line.className='trend-alert';
      box.append(line);
      if(comparable.length){
        const detail=document.createElement('details');
        const title=document.createElement('summary');title.textContent='查看各批平均值';detail.append(title);
        detail.append(document.createTextNode(comparable.map(r=>`${r.date} / ${r.batch}：${r.value} ${r.unit}`).join('　→　')));
        box.append(detail);
      }
    }
  }
  return {init,save,enter,leave,batches,render,id};
})();
