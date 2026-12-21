'use strict';
window.ExpiryCheck=(()=>{
  const desktop=location.hostname==='127.0.0.1' && !!document.querySelector('meta[name="lab-desktop"]');
  const sources={period:'对照品对照药材效期.xls',stock:'标准对照品-对照药材库存.xlsx'};
  const handles={},cache={};
  const db=!desktop && new Promise((resolve,reject)=>{
    const req=indexedDB.open('tcm-expiry',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('handles');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=reject;
  });
  async function remember(key,file){
    const database=await db;
    return new Promise((resolve,reject)=>{
      const tx=database.transaction('handles',file?'readwrite':'readonly');
      const files=tx.objectStore('handles');
      const req=file?files.put(file,key):files.get(key);
      tx.oncomplete=()=>resolve(req.result);tx.onabort=reject;
    });
  }
  const ready=desktop?Promise.resolve():Promise.all(Object.keys(sources).map(async key=>{
    const file=await remember(key);if(file?.name===sources[key]) handles[key]=file;
  })).catch(()=>{});
  const iso=d=>d.toISOString().slice(0,10);
  function date(raw){
    if(raw instanceof Date) return iso(new Date(Date.UTC(raw.getFullYear(),raw.getMonth(),raw.getDate())));
    const m=String(raw).trim().match(/^(\d{4})[年.\/-]?(\d{2}|\d)[月.\/-]?(\d{2}|\d)日?$/);
    if(!m)return '';
    const d=new Date(Date.UTC(+m[1],m[2]-1,+m[3]));
    return d.getUTCMonth()===+m[2]-1 && d.getUTCDate()===+m[3]?iso(d):'';
  }
  function until(prep,period){
    const m=period.match(/^(\d{1,3})(个月|月|天|日|年)$/);
    if(!m || !Number(m[1]) || !prep)return '';
    const d=new Date(prep+'T00:00:00Z');
    if (/天|日/.test(m[2])) d.setUTCDate(d.getUTCDate()+Number(m[1]));
    else {
      const n=d.getUTCDate();d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth()+m[1]*(m[2]==='年'?12:1));
      const last=new Date(d);last.setUTCMonth(last.getUTCMonth()+1,0);d.setUTCDate(Math.min(n,last.getUTCDate()));
    }
    return iso(d);
  }
  const text=v=>String(v??'').trim();
  async function read(key){
    await ready;
    const source=desktop?await fetch('./'+key,{mode:'same-origin',cache:'no-store',headers:{'X-Lab-Read':'1'},signal:AbortSignal.timeout(9000)}):await handles[key]?.getFile();
    if(!source || source.ok===false) return null;
    const bytes=new Uint8Array(await source.arrayBuffer()),last=cache[key];
    if(last && bytes.length===last.bytes.length && bytes.every((v,i)=>v===last.bytes[i])) return last.rows;
    const book=XLSX.read(bytes,{cellDates:true});
    const stock=key==='stock', sheet=book.Sheets[stock?'标准对照品':'Sheet1'];
    const headers=stock?{C:'名称',D:'批号',I:'有效使用期限'}:{A:'品名',B:'效期'};
    if(!sheet?.['!ref'] || Object.entries(headers).some(([c,h])=>text(sheet[c+'1']?.v)!==h))return null;
    const rows=[];
    for(let i=2;i<=XLSX.utils.decode_range(sheet['!ref']).e.r+1;i++){
      const cell=col=>sheet[col+i];
      const value=cell(stock?'I':'B');
      rows.push({i,name:text(cell(stock?'C':'A')?.v),lot:text(cell('D')?.v),
        value:value?.f||value?.c?.length?'':stock?date(value?.v):text(value?.v)});
    }
    cache[key]={rows,bytes};return rows;
  }
  function reset(ctx){
    ctx.ticket=(ctx.ticket||0)+1;
    for(const item of ctx.items) if(item.expiry){item.expiry.textContent='效期待核…';item.expiry.className='';item.expiry.setAttribute('aria-busy','true');}
  }
  async function update(ctx){
    const ticket=ctx.ticket;
    if(!ctx.panel.isConnected)return;
    const [period,stock]=await Promise.all(['period','stock'].map(k=>read(k).catch(()=>null)));
    if(ticket!==ctx.ticket || !ctx.panel.isConnected)return;
    for(const item of ctx.items){
      const name=text(item.name.value),lot=text(item.fields.find(([k])=>k==='lot')?.[1].value);
      const exam=ctx.date.value,prep=date(item.prep?.slice(0,8));
      const p=period?.filter(r=>r.name===name),s=stock?.filter(r=>lot&&r.name===name&&r.lot===lot);
      const limit=s?.length===1?s[0].value:'',expiry=p?.length===1?until(prep,p[0].value):'';
      const details=[],issues=[];
      if(!exam)issues.push('未填检验日期');
      if(!prep)issues.push('配制日期待核');
      else if(exam && prep>exam)issues.push('配制晚于检验');
      if(!period)issues.push('效期表不可用');
      else if(!expiry)issues.push('效期规则缺失或不唯一');
      else{
        details.push(`效期表第${p[0].i}行 · 按配制日推算 ${p[0].value} 至 ${expiry}`);
        if(exam>expiry) issues.push('超过参考期');
      }
      if(!stock)issues.push('库存表不可用');
      else if(!limit)issues.push('库存批号或期限缺失、不唯一');
      else{
        details.push(`库存第${s[0].i}行 · 至 ${limit}`);
        if(prep>limit)issues.push('配制时已超过库存期限');
        else if(exam>limit)issues.push('检验日超过库存期限');
      }
      item.expiry.removeAttribute('aria-busy');
      item.expiry.className=issues.length?'error':'';
      item.expiry.textContent=[issues.length?'效期待核（仅试算）':'未见日期冲突，请核对原证书',...issues,...details].join(' · ');
    }
    for (const item of ctx.items) trial(item.prefix);
    window.BatchBook?.render();
  }
  function trial(prefix){
    const tag=document.getElementById(prefix+'trial');
    const verdict=document.getElementById(prefix+'judge');
    if(!tag || !verdict) return;
    const note=document.querySelector(`[data-expiry-note="${CSS.escape(prefix)}"]`);
    const pending=!note || note.classList.contains('error') || note.hasAttribute('aria-busy');
    tag.hidden=!pending || !verdict.matches('.pass,.fail');
    verdict.classList.toggle('trial-only',!tag.hidden);
  }
  function mount(ctx){
    const controls=document.createElement('div');controls.className='expiry-controls';
    controls.innerHTML='<label>检验日期 <input type="date" data-expiry-date></label><button type="button" data-period>关联效期表</button><button type="button" data-stock>关联库存表</button><small></small>';
    ctx.panel.querySelector('header').after(controls);
    ctx.date=controls.querySelector('input');ctx.date.value=window.LedgerLink?.examDate()||get('assay.examDate');
    ctx.date.readOnly=!!window.LedgerLink?.examDate();
    ctx.date.onchange=()=>{set('assay.examDate',ctx.date.value);recompute('assay');};
    for(const item of ctx.items){item.expiry=document.createElement('small');item.expiry.dataset.expiryNote=item.prefix;item.info.after(item.expiry);}
    for(const key of Object.keys(sources)){
      const button=controls.querySelector(`[data-${key}]`);button.hidden=desktop;button.title=sources[key];
      button.onclick=async()=>{
        const msg=controls.querySelector('small');
        try{
          const [file]=await window.showOpenFilePicker({id:'lab-'+key,multiple:false});
          if(file.name!==sources[key]){msg.textContent='请选择 '+sources[key];return;}
          await ready;handles[key]=file;msg.textContent='已关联 '+sources[key];
          remember(key,file).catch(()=>{msg.textContent='仅本次关联 '+sources[key];});
          recompute('assay');
        }catch(err){if(err.name!=='AbortError')msg.textContent='请用电脑浏览器重新授权';}
      };
    }
  }
  return {mount,reset,update,trial};
})();
