'use strict';
// Batch drafts and ordinary forms are isolated. Do not persist the workbook.
window.LedgerLink = (() => {
  const desktop=location.hostname==='127.0.0.1' && !!document.querySelector('meta[name="lab-desktop"]');
  const filename='2026年检验数据表.xlsx';
  let root,handle,rows=[],active,original,stale=false,dirty=false,request=0,limit=25,loading=false;
  const el=key=>root.querySelector(`[data-${key}]`);
  const clean=value=>String(value??'').trim();
  const day=date=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  function dateOf(value){
    if (value instanceof Date) return day(value);
    const m=clean(value).match(/^(\d{4})[./、-](\d{1,2})[./、-](\d{1,2})$/);
    if (!m) return '';
    const d=new Date(+m[1],m[2]-1,+m[3]);
    return d.getMonth()===+m[2]-1 && d.getDate()===+m[3] ? day(d) : '';
  }
  function parse(bytes){
    const book=XLSX.read(bytes,{cellDates:true,sheets:['原料','成品']});
    const result=[];
    for (const kind of ['原料','成品']){
      const raw=kind==='原料', sheet=book.Sheets[kind];
      const head=raw ? ['序号','品名','规格','批号','数量','检验状态','产地','供应商','规格','检验日期','报告日期'] :
        ['成品名称','规格','批号','等级规格','数量','产地','检验日期','报告日期','','执行标准','检验项目'];
      if (!sheet?.['!ref'] || head.some((h,i)=>h && clean(sheet[XLSX.utils.encode_col(i)+'1']?.v)!==h)) throw Error('表头不一致');
      const end=XLSX.utils.decode_range(sheet['!ref']).e.r+1;
      if (end>50000) throw Error('范围异常');
      for (let row=2;row<=end;row++){
        const cell=c=>sheet[c+row], val=c=>clean(cell(c)?.v);
        const name=val(raw?'B':'A'), code=cell(raw?'D':'C');
        if (!name) continue;
        const batch=clean(code?.t==='n'?code.w:code?.v);
        const spec=val(raw?'C':'B'), grade=val(raw?'I':'D'), origin=val(raw?'G':'F');
        const status=val(raw?'F':'K'), standard=raw?'':val('J');
        const exam=dateOf(cell(raw?'J':'G')?.v), report=dateOf(cell(raw?'K':'H')?.v);
        const note=[status,raw?val('A'):val('I'),raw?val('AA'):val('X')].filter(v=>v&&!/^\d+$/.test(v)).join(' · ');
        const special=[name,spec,grade,note,batch].join(' ').match(/退货|小样|样品|复测|复检|不做台账|不合格|撤销|作废/);
        let reason=special?.[0] || '';
        if (!reason && !(raw?/^YLD?\d{3}-\d{6}$/:/^\d{6}$/).test(batch)) reason='批号待核';
        if (!reason && (!exam || (val(raw?'K':'H') && (!report || report<exam)))) reason='日期待核';
        if (!reason && [...'ABCDEFGHIJK'].some(c=>cell(c)?.f || cell(c)?.t==='e')) reason='公式或异常值';
        const item={kind,name,batch,spec,grade,origin,note,standard,exam,report,reason,row,qty:val('E'),supplier:raw?val('H'):''};
        item.key=JSON.stringify(item);
        result.push(item);
      }
    }
    return result.sort((a,b)=>b.exam.localeCompare(a.exam)||a.row-b.row);
  }
  async function remember(file){
    return new Promise((resolve,reject)=>{
      const db=indexedDB.open('tcm-ledger',1);
      db.onupgradeneeded=()=>db.result.createObjectStore('source');
      db.onerror=reject;
      db.onsuccess=()=>{
        const tx=db.result.transaction('source',file?'readwrite':'readonly');
        const store=tx.objectStore('source');
        const op=file?store.put(file,filename):store.get(filename);
        tx.oncomplete=()=>{db.result.close();resolve(op.result);};tx.onabort=reject;
      };
    });
  }
  async function read(){
    if (!desktop) return handle.getFile();
    const response=await fetch('./ledger',{mode:'same-origin',cache:'no-store',headers:{'X-Lab-Read':'1'},signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('WPS 文件不可用');
    return new File([await response.arrayBuffer()],filename,{lastModified:Number(response.headers.get('X-Modified-Ms'))});
  }
  function render(){
    const q=el('query').value.trim().toLowerCase(),kind=el('kind').value,date=el('date').value,filter=el('filter').value;
    const terms=q.split(/\s+/);
    const matches=rows.filter(r=>(!kind||r.kind===kind)&&(!date||r.exam===date)&&
      terms.every(term=>r.name.toLowerCase().includes(term)||r.batch.toLowerCase().includes(term))&&
      (filter==='all'||(filter==='pending'&&!r.report&&!r.reason)||(filter==='special'&&r.reason)||(filter==='today'&&r.exam===day(new Date()))));
    const n=matches.filter(r=>r.kind==='原料').length;
    el('count').textContent=`原料 ${n} · 成品 ${matches.length-n}　按台账行计，含重复记录`;
    const box=el('rows');box.replaceChildren();
    for (const item of matches.slice(0,limit)){
      const button=document.createElement('button');button.type='button';button.dataset.pick='';
      button.disabled=!!item.reason || loading;
      const values=[`${item.name} · ${item.kind}`,item.batch||'无批号',[item.spec,item.grade].filter(Boolean).join(' / '),item.exam||'日期待核',item.reason||item.report||'未填报告日期'];
      for (const v of values){const span=document.createElement('span');span.textContent=v;button.append(span);}
      const desc=document.createElement('small');desc.textContent=[`第 ${item.row} 行`,item.origin,item.supplier,item.note,item.standard].filter(Boolean).join(' · ');button.append(desc);
      button.onclick=()=>reload(item);box.append(button);
    }
    el('more').hidden=matches.length<=limit;
    if (!matches.length && rows.length) box.textContent='没有符合条件的记录，请核对品名、批号或筛选条件。';
  }
  function markStale(message){
    stale=true;
    el('alert').textContent=message;
    if (active){
      document.getElementById('sheets').hidden=true;
      el('projects').replaceChildren();
    }
  }
  async function reload(pick){
    if (!desktop&&!handle) return;
    const token=++request;
    loading=true;el('source').textContent='正在核对台账…';
    try{
      const file=await read(), bytes=await file.arrayBuffer();
      if (token!==request) return;
      rows=parse(bytes);
      const last=rows[0]?.exam||'无';
      el('source').textContent=`${filename} · 最近检验 ${last} · 文件时间 ${new Date(file.lastModified).toLocaleString('zh-CN',{hour12:false})}`;
      el('auth').hidden=true;
      if (active && !rows.some(r=>r.key===active.key)) markStale('台账已变化，请重新选择批次。');
      else if (active && stale){stale=false;el('alert').textContent='';document.getElementById('sheets').hidden=false;showTab(curTab);}
      else if (!active) el('alert').textContent='';
      if (active) BatchBook.batches(rows);
      if (pick){
        const found=rows.find(r=>pick.resume ? BatchBook.id(r)===pick.resume : r.key===pick.key);
        if (!found) el('alert').textContent='台账已变化，请重新选择批次。';
        else if (!found.reason) choose(found,!!pick.resume);
        else el('alert').textContent='当前台账标记为特殊记录，禁止自动恢复';
      }
    }catch(error){
      if (token!==request) return;
      rows=[];el('source').textContent='台账未连接';el('auth').hidden=desktop||error.name!=='NotAllowedError';
      markStale('无法核对台账，请检查 WPS 同步、文件权限和表头。');
    }finally{if (token===request){loading=false;render();}}
  }
  function nameOf(t){
    const gc=t.tech==='gc' && t.kind==='成品' && t.recordLabel?.match(/^成品（([^·（）]+)(?:·[^（）]+)?）$/);
    return gc ? gc[1] : t.product.replace(/（(?:国炮|(?:上海|北京|浙江|江苏|安徽|广东|山东|四川)\d{4}(?:年版)?)）$/,'');
  }
  function standardOf(label){
    if (/国炮|国家中药饮片炮制规范/.test(label)) return '国炮';
    const m=label.match(/(上海|北京|浙江|江苏|安徽|广东|山东|四川)[^\d]{0,24}(\d{4})/);
    if (m) return m[1]+m[2];
    if (/炮制规范|地方标准|省标/.test(label)) return '待核';
    return /中国药典》?2025/.test(label) ? '药典2025' : '';
  }
  function candidates(id){
    const all=id==='assay'?ASSAY_TEMPLATES:id==='physicochemical'?identificationTemplatesFor(id):qualityTemplatesFor(id);
    const list=all.filter(t=>{
      if (t.kind!==active.kind || nameOf(t)!==active.name || t.methodOnly) return false;
      if (id==='assay') return t.tech==='gc' ? !!preciseGcLayout(t) : !!window.HplcRecordTables?.layout(t);
      return id==='physicochemical' || window.QUANTITATIVE_RECORD_LAYOUTS?.templates[t.id]?.status==='mapped';
    });
    return id==='assay' ? [...new Map(list.map(t=>[t.tech+':'+t.recordKey,t])).values()] : list;
  }
  function standard(t){return standardOf([t.product,t.variant,t.recordLabel,t.label].join(' '));}
  function recommend(list){
    if (active.kind==='原料') return list.length===1 ? list[0] : null;
    const rule=standardOf(active.standard);
    if (!rule || rule==='待核') return null;
    const matched=list.filter(t=>standard(t)===rule);
    if (rule!=='待核' && matched.length===1) return matched[0];
    return rule==='药典2025' && list.length===1 && !standard(list[0]) && !list[0].variant ? list[0] : null;
  }
  function template(id){return id==='assay'?assayTemplate(get('assay.template')):id==='physicochemical'?identificationTemplateForProject(id):qualityTemplateForCalc(id);}
  function sample(id){
    if (!active || stale) return null;
    const t=template(id);
    return t && t.kind===active.kind && nameOf(t)===active.name ? active : null;
  }
  function apply(id,t){
    if (id==='assay') applyAssayTemplate(t.id);
    else if (id==='physicochemical') applyIdentificationTemplate(id,t.id);
    else applyQualityTemplate(id,t.id);
  }
  function openProject(id){
    if (!active) return false;
    if (stale) return true;
    const options=candidates(id);
    if (!options.length) return true;
    const best=recommend(options);
    if (!template(id) && best) apply(id,best);
    else showTab(id);
    return true;
  }
  function bind(id){
    if (!active || stale) return;
    const choices=candidates(id), t=template(id), ok=sample(id), best=recommend(choices);
    const area=el('projects');area.replaceChildren();
    const msg=document.createElement('span');area.append(msg);
    if (ok){
      msg.textContent=`当前模板：${t.recordLabel||t.label} · 请核对适用标准`;

    } else if (t) msg.textContent='品名或原料／成品不一致，未关联此模板。';
    else msg.textContent=choices.length?'请核对执行标准后选择模板':'当前品种和类别暂无可用模板，请核对台账或退出联动。';
    const panel=document.querySelector('.sheet.active');
    panel.hidden=!ok;
    panel.classList.toggle('ledger-unmatched',!ok);
    const tech=panel.querySelector('[data-k="assay.tech"]');
    if (tech) tech.disabled=true;
    for (const tab of document.querySelectorAll('#tabs [data-tab]')){
      const available=candidates(tab.dataset.tab).length>0;
      tab.hidden=!available;
      tab.title='有同名同类别模板，需核对适用标准';
    }
    panel.querySelectorAll('[data-quality-picker],[data-identification-picker],[data-assay-picker]').forEach(p=>p.hidden=true);
    for (const option of choices){
      if (option.id===t?.id || (id==='assay'&&t?.recordKey===option.recordKey)) continue;
      const label=option.recordLabel||option.label;
      const button=document.createElement('button');button.type='button';
      button.textContent=(option.tech==='gc'?'气相 · ':option.tech==='hplc'?'液相 · ':'')+label;
      const rule=standardOf(active.standard), target=standard(option);
      if (rule && target && rule!==target){button.disabled=true;button.textContent+='（标准不同）';}
      button.onclick=()=>{
        if ((t || option!==best) && !confirm(`请确认 ${label} 与台账执行标准一致。切换模板会清空当前项目录入。`)) return;
        dirty=true;
        apply(id,option);
      };
      area.append(button);
    }
  }
  function resetLinks(){window.ReferenceLink?.mount('');window.MoistureLink?.mount('');}
  function autosave(data){
    if(active && dirty && !stale && BatchBook.save(data)) dirty=false;
  }
  function choose(row,resume=false){
    if (active?.key===row.key){root.querySelector('details').open=false;return;}
    if (dirty&&!confirm('存在未保存的录入，更换批次会丢失这些更改，继续吗？')) return;
    resetLinks();
    if (!active) original={store,tab:curTab};
    active=row;dirty=false;stale=false;
    const draft=BatchBook.enter(row,rows);
    store=draft?.data||{};
    if(resume && draft?.tab)curTab=draft.tab;
    el('alert').textContent='';el('card').hidden=false;
    el('sample').textContent=`${row.kind} · ${row.name}　${row.batch}`;
    el('facts').textContent=[`第 ${row.row} 行`,row.spec,row.grade,row.qty&&`数量 ${row.qty}`,row.origin,row.supplier,`检验 ${row.exam}`,`报告 ${row.report||'未填'}`,row.note].filter(Boolean).join(' · ');
    el('standard').textContent=row.kind==='成品'?`执行标准：${row.standard||'未填，请人工核对'}`:'原料台账未列执行标准，请核对模板';
    root.querySelector('details').open=false;
    document.getElementById('sheets').hidden=false;
    if (!candidates(curTab).length){
      const available=['assay',...CALCS.map(c=>c.id),'physicochemical'].find(id=>candidates(id).length);
      if (available) curTab=available;
    }
    build();openProject(curTab);
  }
  function leave(){
    if (dirty && !confirm('尚有未保存的录入，确定退出？')) return;
    BatchBook.leave();
    ++request;loading=false;resetLinks();active=null;dirty=false;stale=false;
    store=original.store;curTab=original.tab;original=null;el('card').hidden=true;el('alert').textContent='';
    root.querySelector('details').open=false;document.getElementById('sheets').hidden=false;build();render();
  }
  function init(){
    root=document.getElementById('ledger');if (!root) return;
    root.innerHTML=`<details><summary>检验台账 <span>按品名、批号或检验日期查找</span></summary>
      <div class="ledger-tools"><button data-ledger-file>关联台账</button><button data-auth hidden>重新授权</button><button data-ledger-refresh>刷新台账</button><small data-source>请选择 WPS 共享原表，避免使用旧副本</small></div>
      <div class="ledger-tools"><input data-query type="search" placeholder="品名 / 批号 / 后六位" aria-label="检索台账"><select data-kind aria-label="类别"><option value="">全部类别</option><option>原料</option><option>成品</option></select>
      <select data-filter aria-label="台账筛选"><option value="all">全部记录</option><option value="today">今日检验</option><option value="pending">未填报告日期（常规）</option><option value="special">特殊 / 待核</option></select>
      <input type="date" data-date aria-label="检验日期"><button data-clear>重置筛选</button></div>
      <small data-count></small><div data-rows></div><button data-more hidden>查看更多</button></details>
      <div data-alert role="alert"></div><div data-card hidden><div class="ledger-tools"><strong data-sample></strong><button data-leave>退出联动</button></div>
      <div data-facts></div><div data-standard></div><div data-projects></div></div>`;
    BatchBook.init(root,reload,async saved=>{
      if (!saved) return;
      if (!desktop && !handle){
        const file=await remember().catch(()=>null);
        if (file?.name===filename) handle=file;
      }
      if (!desktop && !handle){root.querySelector('details').open=true;el('alert').textContent='请先关联台账后恢复';return;}
      await reload({resume:saved.id});
      if(!active)root.querySelector('details').open=true;
    });
    el('ledger-file').hidden=desktop;
    el('ledger-file').onclick=async()=>{
      try{
        const [file]=await window.showOpenFilePicker({id:'lab-ledger',multiple:false,types:[{description:'年度检验台账',accept:{'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':['.xlsx']}}]});
        if (file.name!==filename){el('alert').textContent='请选择 '+filename;return;}
        handle=file;remember(file).catch(()=>{el('ledger-file').textContent='仅本次关联';});await reload();
      }catch(e){if(e.name!=='AbortError') el('alert').textContent='请使用电脑 Chrome 或 Edge 关联原表';}
    };
    el('auth').onclick=async()=>{if(await handle.requestPermission({mode:'read'})==='granted') reload();};
    el('ledger-refresh').onclick=()=>desktop||handle?reload():el('ledger-file').click();
    for (const key of ['query','kind','filter','date']) el(key).oninput=()=>{limit=25;render();};
    el('clear').onclick=()=>{for(const k of ['query','date','kind'])el(k).value='';el('filter').value='all';limit=25;render();};
    el('more').onclick=()=>{limit+=25;render();};el('leave').onclick=leave;
    root.querySelector('details').ontoggle=e=>{if(e.target.open) reload();};
    for(const type of ['change','input']) document.getElementById('sheets').addEventListener(type,e=>{
      if(active && (e.target.dataset.k || e.target.closest('.reference-link')))dirty=true;
    },true);
    window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
    window.addEventListener('focus',()=>{if(active)reload();});
    if (!desktop) remember().then(file=>{if (!handle&&file?.name===filename){handle=file;if(root.querySelector('details').open)reload();}}).catch(()=>{});
  }
  function edited(){if(active)dirty=true;}
  return {init,bind,sample,openProject,autosave,edited,discard(){dirty=false;leave();},active:()=>!!active,examDate:()=>active?.exam||'',reportDate:()=>active?.report.replaceAll('-','')||''};
})();
