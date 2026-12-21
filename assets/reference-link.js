'use strict';
window.ReferenceLink = (() => {
  const title='含量对照品配置信息.xlsx';
  const desktop=location.hostname==='127.0.0.1' && !!document.querySelector('meta[name="lab-desktop"]');
  let handle, cache, current, revision=0, timer;
  const db = !desktop && new Promise((resolve,reject)=>{
    const request=indexedDB.open('tcm-reference',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('files');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=reject;
  });
  async function remember(file){
    const database=await db;
    return new Promise((resolve,reject)=>{
      const tx=database.transaction('files',file?'readwrite':'readonly');
      const files=tx.objectStore('files');
      const req=file ? files.put(file,'source') : files.get('source');
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=reject;
    });
  }
  const ready=desktop ? Promise.resolve() : remember().then(file=>{
    if (file?.name===title) handle=file;
  }).catch(()=>{});

  const number=s=>/^\d+(?:\.\d+)?$/.test(s) && Number.isFinite(+s) && +s>0;
  function text(cell){
    const display=String(cell?.w ?? '').trim();
    if (cell?.t==='n' && number(display) && Number(display)===cell.v) return display;
    return String(cell?.v ?? '').trim();
  }
  function indexBook(bytes){
    const book=XLSX.read(bytes,{cellNF:true});
    const index=new Map();
    for (const year of book.SheetNames.filter(n=>/^\d{4}年$/.test(n))){
      const sheet=book.Sheets[year];
      const expected=[/^对照品名称$/, /^对照品批号$/, /^(溶液)?配制批号$/, /^称样量[（(]mg[)）]$/, /^纯度[（(]%[）)]$/, /^配[置制]浓度(?:[（(]mg\/ml[）)])?$/i, /^备注$/];
      if (!sheet['!ref'] || expected.some((re,i)=>!re.test(text(sheet['ABCDEFG'[i]+'1'])))) throw Error('表头变化');
      // Only real vertical merged cells may inherit values, not ordinary blanks.
      const last=XLSX.utils.decode_range(sheet['!ref']).e.r+1;
      if (last>50000) throw Error('范围异常');
      for (const {s,e} of sheet['!merges']||[]){
        if (s.c!==e.c || s.c>6 || e.r>=last) continue;
        const col='ABCDEFG'[s.c];
        for (let i=s.r+2;i<=e.r+1;i++){
          const cell=sheet[col+i];
          if (!text(cell) && !cell?.f && !cell?.c && cell?.t!=='e') sheet[col+i]=sheet[col+(s.r+1)];
        }
      }
      for (let row=2;row<=last;row++){
        const cells=[...'ABCDEFG'].map(col=>sheet[col+row]);
        const [name,rawLot,prep,mass,purity,conc,note]=cells.map(text);
        if (!name) continue;
        const mixed=/混合(?:对照品?)?$/.test(name);
        const parts=mixed && rawLot.match(/^(?:\d+\s+)?(.+?)\s*[:：]\s*([A-Za-z0-9._-]+)$/);
        const lot=parts ? parts[2] : rawLot;
        const tag=parts ? parts[1].trim() : '';
        const supplier=mixed && /^[\u4e00-\u9fff]{2,40}有限公司$/.test(note) && !/异常|作废|过期|停用|不合格|更改/.test(note);
        const validDate=/^\d{8}(?:\d{2})?$/.test(prep) &&
          new Date(Date.UTC(+prep.slice(0,4),+prep.slice(4,6)-1,+prep.slice(6,8))).toISOString().slice(0,10).replaceAll('-','')===prep.slice(0,8);
        const unsafe=!validDate || !lot || !/^[A-Za-z0-9._-]+$/.test(lot) || (note && !supplier) ||
          cells.some(c=>c?.c?.length || c?.f || c?.t==='e') || !number(mass) ||
          !number(purity) || +purity>100 || !number(conc) || /%/.test(cells[5]?.z||'');
        if (!index.has(name)) index.set(name,[]);
        index.get(name).push({year,row,lot,prep,mass,purity,conc,unsafe,validDate,tag,note});
      }
    }
    if (!index.size) throw Error('缺少年份表');
    return index;
  }
  async function read(){
    let file;
    if (desktop){
      const response=await fetch('./reference',{cache:'no-store',mode:'same-origin',headers:{'X-Lab-Read':'1'},signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw Error('共享表不可用');
      file=new File([await response.arrayBuffer()],title,{lastModified:Number(response.headers.get('X-Modified-Ms'))});
    } else file=await handle.getFile();
    const bytes=new Uint8Array(await file.arrayBuffer());
    if (!cache || bytes.length!==cache.bytes.length || bytes.some((v,i)=>v!==cache.bytes[i])){
      cache={bytes,index:indexBook(bytes)};
    }
    return {index:cache.index,stamp:new Date(file.lastModified).toLocaleString('zh-CN',{hour12:false})};
  }

  function fill(item,record){
    item.prep=record?.prep || '';
    if(item.source && (record?.mixed || item.source.dataset.mixed)){
      item.source.dataset.mixed='1';
      item.source.textContent='待核对';
    }
    for (const [key,field] of item.fields){
      const value=record?.[key] ?? '';
      field.value=value;
      set(field.dataset.k,value);
    }
  }
  function lock(item,on){
    item.auto=on;
    for (const [,field] of item.fields) field.readOnly=on;
    item.select.disabled=!on;
    item.button.textContent=on?'手动填写':'自动匹配';
    if (item.useS){
      item.useS.disabled=on;
      if (on){ item.useS.checked=false; set(item.useS.dataset.k,''); }
    }
    if (!on) item.info.textContent='手动填写，不覆盖当前录入';
  }
  // Abbreviations belong to a product, never to a global first-character lookup.
  const aliases={
    艾叶:{桉:'桉油精',龙:'龙脑'},香薷:{麝:'麝香草酚',香:'香荆芥酚'},
    柴胡:{a:'柴胡皂苷a',d:'柴胡皂苷d'},独活:{蛇:'蛇床子素',二:'二氢欧山芹醇当归酸酯'},
    木香:{木香:'木香烃内酯',去氢:'去氢木香内酯'},枳壳:{新:'新橙皮苷',柚:'柚皮苷'},
    枇杷叶:{齐:'齐墩果酸',熊:'熊果酸'},补骨脂:{补:'补骨脂素',异:'异补骨脂素'},
    大青叶:{红:'靛玉红',蓝:'靛蓝'},大血藤:{红:'红景天苷',绿:'绿原酸'},
    车前子:{京:'京尼平苷酸',毛:'毛蕊花糖苷'},天麻:{天:'天麻素',对:'对羟基苯甲醇'},
    山茱萸:{莫:'莫诺苷',马:'马钱苷'},防己:{粉:'粉防己碱',防:'防己诺林碱'},
    秦艽:{龙:'龙胆苦苷',马:'马钱苷酸'},知母:{芒:'芒果苷',新:'新芒果苷'},
    人参:{Rg1:'人参皂苷Rg1',Re:'人参皂苷Re',Rb1:'人参皂苷Rb1'},
    红参:{Rg1:'人参皂苷Rg1',Re:'人参皂苷Re',Rb1:'人参皂苷Rb1'}
  };
  function applyMixed(ctx,index){
    const product=ctx.product;
    const rows=['混合对照品','混合对照','混合'].flatMap(s=>index.get(product+s)||[]);
    if (!ctx.grouped || (!rows.length && !aliases[product] && !get('assay.mixedRequired'))) return false;
    if (ctx.items.some(item=>!item.auto)){
      for (const item of ctx.items){
        lock(item,false);
        item.info.textContent='已有手填值，混合记录需整组核对；切换自动匹配将重新读取整组';
      }
      set('assay.mixedRequired','1');
      return true;
    }
    set('assay.mixedRequired','1');
    const items=ctx.items, first=items[0];
    const names=items.map(item=>item.name.value.trim());
    const groups=new Map();
    for(const r of rows){
      if(!groups.has(r.prep)) groups.set(r.prep,[]);
      groups.get(r.prep).push(r);
    }
    const lots=[...groups.keys()].sort().reverse();
    const identity=prep=>JSON.stringify(groups.get(prep).map(r=>[r.year,r.row,r.prep,r.tag,r.lot,r.mass,r.purity,r.conc]));
    const choice=get('assay.mixedChoice');
    const selected=choice?lots.find(p=>identity(p)===choice):lots[0];
    const batch=groups.get(selected)||[];
    first.select.replaceChildren(new Option('混合对照品 · 最新配制批号',''),...lots.map(p=>new Option(`混合 · ${p} · ${groups.get(p).map(r=>r.tag+' '+r.conc).join(' / ')} mg/ml`,identity(p))));
    if(choice && !selected){
      first.select.add(new Option('原记录已变化，请重选','missing'),0);
      first.select.options[0].disabled=true;first.select.value='missing';
    }else first.select.value=choice;
    for(const item of items){
      item.select.hidden=item!==first;
      item.button.hidden=item!==first;
      item.info.className='error';
    }
    const resolved=names.map(name=>batch.filter(r=>r.tag===name || aliases[product]?.[r.tag]===name));
    const invalid=!selected || (!choice && rows.some(r=>!r.validDate)) ||
      items.length!==ctx.groupSize || new Set(names).size!==items.length || batch.length!==items.length ||
      items.some(item=>!item.auto || item.name.value.trim()!==item.expected) ||
      new Set(batch.map(r=>r.year)).size!==1 || batch.some(r=>r.unsafe || !r.tag) ||
      resolved.some(parts=>parts.length!==1) || new Set(resolved.flat()).size!==items.length;
    const late=selected && window.LedgerLink?.reportDate() && selected.slice(0,8)>window.LedgerLink.reportDate();
    if(invalid || late){
      for(const item of items) item.info.textContent=late ? `配制 ${selected} 晚于台账报告日期，请重选` : '混合记录待核：成分、批号或备注不明确，未使用单独配制记录';
      return true;
    }
    items.forEach((item,i)=>assign(item,resolved[i][0],product+'混合对照品 · '));
    return true;
  }
  function apply(item,index){
    const name=item.name.value.trim();
    const list=[...(index.get(name)||[])].sort((a,b)=>b.prep.localeCompare(a.prep));
    const top=list[0];
    const ambiguous=top && list.some((r,i)=>i>0 && (r.prep===top.prep ||
      (r.prep.length===8 && top.prep.startsWith(r.prep))));
    const identity=r=>JSON.stringify([name,r.year,r.row,r.prep,r.lot,r.conc,r.mass,r.purity]);
    const options=list.map(r=>new Option(`${r.prep} · ${r.conc} mg/ml · ${r.lot} · ${r.year}第${r.row}行`,identity(r)));
    item.select.replaceChildren(new Option('自动 · 最新配制批号',''),...options);
    const choice=get(item.prefix+'refChoice');
    const chosen=choice ? list.find(r=>identity(r)===choice) : top;
    item.select.value=choice && !chosen ? '__changed__' : choice;
    item.info.className='error';
    if (!top) item.info.textContent='未找到同名对照品，请核对成分名或手动填写';
    else if (!chosen){
      item.select.add(new Option('原记录已变化，请重选','__changed__',true,true),0);
      item.select.options[0].disabled=true;
      item.info.textContent='原选记录已变化，请重新选择配制记录';
    }
    else if (!choice && list.some(r=>!r.validDate)) item.info.textContent='含异常配制批号，请核对并选择记录';
    else if (!choice && ambiguous) item.info.textContent=`最新配制批号 ${top.prep} 有多条记录，请选择实际使用的浓度`;
    else if (chosen.unsafe) item.info.textContent=`${chosen.year}第${chosen.row}行数据不全、有备注或格式异常，请人工核对`;
    else if (window.LedgerLink?.reportDate() && chosen.prep.slice(0,8)>window.LedgerLink.reportDate()){
      item.info.textContent=`配制批号 ${chosen.prep} 晚于台账报告日期，请选实际使用的历史记录`;
    }
    else assign(item,chosen);
  }
  function assign(item,chosen,source=''){
      const {year,row,prep,lot,mass,purity,conc,note}=chosen;
      // CrefMicro is expressed in µg/ml; avoid floating point multiplication artifacts.
      const [whole,frac='']=conc.split('.');
      const digits=whole+frac.padEnd(3,'0');
      const point=whole.length+3;
      const micro=digits.slice(0,point).replace(/^0+(?=\d)/,'')+(digits.length>point?'.'+digits.slice(point):'');
      fill(item,{lot,purity,conc,micro,prep,mixed:!!source});
      item.info.className='';
      item.info.textContent=`${source}${year}第${row}行 · 配制 ${prep} · 对照品 ${lot} · 称样 ${mass} mg · 纯度 ${purity}% · ${conc} mg/ml（已折纯）${note?' · 原表备注：'+note:''}`;
  }
  function snapshot(data){
    if (!current) return data;
    const saved={...data};
    for (const item of current.items) if (item.auto){
      for (const [,field] of item.fields) delete saved[field.dataset.k];
    }
    return saved;
  }
  function refresh(){
    const ctx=current, token=++revision;
    clearTimeout(timer);
    if (!ctx) return;
    window.ExpiryCheck?.reset(ctx);
    const active=ctx.items.filter(i=>i.auto);
    if (!active.length || (!desktop && !handle)){
      timer=setTimeout(()=>window.ExpiryCheck?.update(ctx),180);
      return;
    }
    for (const item of active){ fill(item); item.info.textContent='正在核对配制信息…'; }
    timer=setTimeout(async()=>{
      try {
        const {index,stamp}=await read();
        if (token!==revision) return;
        ctx.auth.hidden=true;
        ctx.status.textContent=`${title} · 更新于 ${stamp}`;
        if (!applyMixed(ctx,index)) for (const item of active) apply(item,index);
      } catch(err){
        if (token!==revision) return;
        ctx.auth.hidden=err.name!=='NotAllowedError';
        ctx.status.textContent='未能核对原表';
        for (const item of active){
          fill(item); item.select.replaceChildren();item.info.className='error';
          item.info.textContent=desktop?'请重新打开桌面入口，检查共享连接或表头':'请重新授权或关联原表，检查表头';
        }
      }
      window.ExpiryCheck?.update(ctx);
      computeRecords('assay');
    },180);
  }
  function mount(id){
    if (current){
      for (const item of current.items) if (item.auto) fill(item);
      current.panel.remove();current=null;
    }
    refresh();
    if (id!=='assay') return;
    const sheet=document.querySelector('.sheet.active');
    const panel=document.createElement('div');
    panel.className='reference-link no-print';
    panel.innerHTML=`<header><strong>对照品配制</strong><small></small>
      <button type="button" data-ref-link>关联对照品表</button>
      <button type="button" data-ref-auth hidden>重新授权</button>
      <button type="button" data-ref-refresh>重新核对</button></header>`;
    const group=assayGroupFromStore();
    const ctx={panel,items:[],status:$('small',panel),auth:$('[data-ref-auth]',panel),
      product:group[0]?.product,grouped:group.length>1,groupSize:group.length};
    const link=$('[data-ref-link]',panel);
    link.hidden=desktop;
    for (const name of $$('input[data-k]',sheet).filter(el=>/^assay\.(component\.[^.]+\.)?name$/.test(el.dataset.k))){
      const prefix=name.dataset.k.slice(0,-4);
      const field=key=>sheet.querySelector(`input[data-k="${CSS.escape(prefix+key)}"]`);
      const fields=[['lot',field('refBatch')],['purity',field('refPurity')],['conc',field('Cref')],['micro',field('CrefMicro')]].filter(([,el])=>el);
      if (!fields.some(([key])=>key==='conc'||key==='micro')) continue;
      const row=document.createElement('section');
      row.innerHTML='<b></b><select aria-label="溶液配制批号及浓度"></select><button type="button" data-ref-manual></button><small role="status"></small>';
      const item={name,prefix,fields,useS:field('useS'),info:$('small',row),select:$('select',row),button:$('button',row)};
      item.expected=group.find((t,i)=>assayPrefixFor(i,t)===prefix)?.name;
      item.source=sheet.querySelector(`[data-fixed-field="${CSS.escape(prefix+'refSource')}"]`);
      const label=$('b',row);
      label.textContent=name.value;
      name.addEventListener('input',()=>{label.textContent=name.value;set(prefix+'refChoice','');});
      item.button.onclick=()=>{
        if (!item.auto && !desktop && !handle) return link.click();
        const auto=!item.auto;
        for(const target of get('assay.mixedRequired')?ctx.items:[item]){
          fill(target);set(target.prefix+'refManual',auto?'':'1');lock(target,auto);
        }
        window.LedgerLink?.edited();recompute('assay');
      };
      item.select.onchange=()=>{set(get('assay.mixedRequired')?'assay.mixedChoice':prefix+'refChoice',item.select.value);recompute('assay');};
      ctx.items.push(item);panel.append(row);
    }
    if (!ctx.items.length) return;
    current=ctx;
    sheet.querySelector('.sheet-heading').after(panel);
    window.ExpiryCheck?.mount(ctx);
    function activate(){
      if (ctx!==current) return;
      link.textContent='更换对照品表';
      for (const item of ctx.items){
        const manual=get(item.prefix+'refManual') || item.fields.some(([,el])=>el.value && !item.auto) || item.useS?.checked;
        lock(item,!manual);
      }
      refresh();computeRecords('assay');
    }
    for (const item of ctx.items) lock(item,false);
    ctx.status.textContent='按待测成分查找最新配制记录';
    link.onclick=async()=>{
      if (!window.showOpenFilePicker){ctx.status.textContent='请用桌面版 Chrome 或 Edge 打开';return;}
      try {
        const [file]=await window.showOpenFilePicker({id:'lab-reference',multiple:false,types:[{description:'对照品配置表',accept:{'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':['.xlsx']}}]});
        await ready;
        if (ctx!==current) return;
        if (file.name!==title){ctx.status.textContent=`请选择 ${title}`;return;}
        handle=file;cache=null;activate();
        remember(file).catch(()=>{link.textContent='仅本次关联';});
      } catch(err){ if (err.name!=='AbortError') ctx.status.textContent='无法关联对照品表'; }
    };
    ctx.auth.onclick=async()=>{
      try {if (await handle.requestPermission({mode:'read'})==='granted') return activate();}catch{}
      ctx.status.textContent='请重新关联原表';
    };
    $('[data-ref-refresh]',panel).onclick=()=>{if (!desktop && !handle) link.click();else recompute('assay');};
    refresh();
    if (desktop || handle) activate();
    else ready.then(()=>{if (handle) activate();});
  }
  window.addEventListener('focus',()=>{if (current) recompute('assay');});
  return {mount,refresh,snapshot};
})();
