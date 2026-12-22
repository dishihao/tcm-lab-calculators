/* SheetJS CE 0.20.3 (assets/vendor, Apache-2.0). Only the read handle is stored in IndexedDB. */
'use strict';
function createMoistureLink(XLSX, serverOnly=false){
  let handle, current, timer, revision = 0, cache;
  const mobile = !serverOnly && !!document.head.querySelector('meta[name="lab-mobile"]');
  const database = !serverOnly && !mobile && new Promise((resolve, reject) => {
    const r = indexedDB.open('tcm-moisture', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => resolve(r.result);
    r.onerror = reject;
  });
  async function remember(file){
    const db = await database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', file ? 'readwrite' : 'readonly');
      const files = tx.objectStore('files');
      const req = file ? files.put(file, 'source') : files.get('source');
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = reject;
    });
  }
  const desktop = !serverOnly && location.hostname==='127.0.0.1' && !!document.head.querySelector('meta[name="lab-desktop"]');
  const defaultName = '水分 .xls';
  if (mobile) handle = { name:'公司电脑 · 单条查询' };
  if (desktop){
    handle = { name:defaultName, async getFile(){
      const response = await fetch('./water', {mode:'same-origin',cache:'no-store',headers:{'X-Lab-Read':'1'},signal:AbortSignal.timeout(12000)});
      const modified = Number(response.headers.get('X-Modified-Ms'));
      if (!response.ok || !(modified>0)) throw new Review('共享表不可用或正在更新，请检查网络后重新核对');
      return new File([await response.arrayBuffer()], defaultName, {lastModified:modified});
    }};
  }
  const ready = desktop || mobile || serverOnly ? Promise.resolve() : remember().then(file => {
    if (file?.name===defaultName) handle = file;
  }).catch(() => {});

  class Review extends Error {}
  const text = cell => String(cell?.v ?? '').trim();
  // Index by sheet identity: a changed workbook gets a fresh index.
  const sheetRows = new WeakMap();
  function productRows(sheet,end,name){
    if (!sheetRows.has(sheet)){
      const index = new Map();
      for (let row=2; row<=end.r+1; row++){
        const product = text(sheet['A'+row]);
        if (!product) continue;
        if (!index.has(product)) index.set(product, []);
        index.get(product).push(row);
      }
      sheetRows.set(sheet,index);
    }
    return sheetRows.get(sheet).get(name) || [];
  }
  function match(book, kind, name, batch, spec){
    const sheet = book.Sheets[kind];
    const headers = ['品名','规格','批号','请验日期','检验日期','水分'];
    if (!sheet?.['!ref'] || headers.some((h,i) => text(sheet['ABCDEF'[i]+'1']) !== h))
      throw new Review(`${kind}表缺失或表头改变，请核对文件`);
    const end = XLSX.utils.decode_range(sheet['!ref']).e;
    const short = kind==='原料' && /^\d{6}$/.test(batch);
    const matchingBatches = productRows(sheet,end,name).filter(i => {
      const full = text(sheet['C'+i]);
      const matches = full===batch || (short && /^YLD?\d{3}-\d{6}$/.test(full) && full.endsWith(batch));
      return matches;
    });
    const rows=matchingBatches.filter(i=>!spec || text(sheet['B'+i])===spec);
    if (!rows.length && matchingBatches.length) throw new Review('同品名、批号的水分记录与当前规格不一致，请核对原表');
    if (!rows.length) throw new Review('未找到匹配记录，请核对品名、批号和规格');
    if (rows.length !== 1){
      const choices = rows.map(i=>`${text(sheet['C'+i])} / ${text(sheet['B'+i]) || '未填规格'}（第${i}行）`);
      throw new Review(`匹配多条记录：${choices.join('、')}。请核对完整批号及规格`);
    }
    const row = rows[0], cell = sheet['F'+row];
    const fail = reason => { throw new Review(`${kind}第 ${row} 行：${reason}`); };
    for (let c=0; c<=end.c; c++){
      const col = XLSX.utils.encode_col(c), item = sheet[col+row];
      if (item?.c?.length || (c<=5 && item?.f) || (text(item) && !text(sheet[col+'1']))) fail('有批注、公式或额外备注，请人工核对');
    }
    const code = sheet['C'+row];
    if (code.t==='n' && (!Number.isSafeInteger(code.v) || code.w!==batch)) fail('批号显示格式异常');
    if (!text(cell)) fail('尚未填写水分');
    let value;
    if (cell.t==='n' && /^0(?:\.0+)?%$/.test(cell.z)) value = cell.v*100;
    else if (cell.t==='s' && /^\d+(?:\.\d+)?%$/.test(text(cell))) value = Number(text(cell).slice(0,-1));
    if (!(value>0 && value<100) || Math.abs(value-Number(value.toFixed(1)))>1e-9) fail('水分数值、单位或精度异常，请人工核对');
    return { row, batch:text(code), spec:text(sheet['B'+row]), value:value.toFixed(1) };
  }

  async function read(fileHandle){
    const file = await fileHandle.getFile();
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Do not trust timestamps alone on a network share. Reuse parsing only for identical bytes.
    if (!cache || cache.bytes.length!==bytes.length || !sameBytes(cache.bytes,bytes)){
      cache = { bytes, book:XLSX.read(bytes,{cellNF:true, sheets:['原料','成品']}) };
    }
    return { book:cache.book, source:`${file.name} · 更新于 ${new Date(file.lastModified).toLocaleString('zh-CN',{hour12:false})}` };
  }

  function sameBytes(previous, next){
    for (let i=0; i<next.length; i++) if (next[i]!==previous[i]) return false;
    return true;
  }

  if (serverOnly) return { match, Review };

  async function queryMobile(kind,name,batch,spec){
    const response = await fetch('/lookup',{
      mode:'same-origin', method:'POST', cache:'no-store', redirect:'error',
      headers:{'Content-Type':'application/json','X-Lab-Query':'1'},
      body:JSON.stringify({kind,name,batch,spec}), signal:AbortSignal.timeout(15000)
    });
    if (response.status===429) throw new Review('查询过于频繁，请稍后再试');
    if (!response.ok) throw new Review('公司电脑暂时无法读取共享表，请稍后重新核对');
    const result = await response.json();
    if (result.error) throw new Review(result.error);
    const found = result.found;
    if (!found || !/^\d{1,2}\.\d$/.test(found.value) || !(Number(found.value)>0) ||
        !Number.isInteger(found.row) || !result.source) throw new Review('返回数据异常，请重新核对');
    return result;
  }

  function snapshot(data){
    if (!current?.auto) return data;
    const saved = {...data};
    for (const field of current.fields) delete saved[field.dataset.k];
    return saved;
  }
  function fill(ctx, value){
    for (const field of ctx.fields){
      field.value = value;
      set(field.dataset.k, value);
    }
  }
  function refresh(){
    const ctx = current;
    const token = ++revision;
    clearTimeout(timer);
    if (!ctx?.auto) return;
    fill(ctx, '');
    const batch = ctx.batch.value.trim(), spec = ctx.spec.value.trim();
    if (!batch) return ctx.status(handle ? `已关联 ${handle.name} · 请输入${ctx.batch.placeholder}` : '请先关联共享目录中的水分表');
    if (!ctx.kind.value) return ctx.status('请选择原料或成品');
    ctx.status('正在核对水分表…');
    timer = setTimeout(async () => {
      let source = '';
      try {
        await ready;
        if (token!==revision) return;
        if (!handle) throw new Review('网页模式：请先点击「关联水分表」授权，或双击桌面「化验室计算器（自动水分）」直接读取');
        const result = mobile ? await queryMobile(ctx.kind.value,ctx.name,batch,spec) : await read(handle);
        if (token!==revision) return;
        ctx.authorize.hidden = true;
        source = result.source;
        const found = mobile ? result.found : match(result.book, ctx.kind.value, ctx.name, batch, spec);
        fill(ctx, found.value);
        ctx.status(`水分 ${found.value}% · 批号 ${found.batch} · 规格 ${found.spec || '未填'} · ${ctx.kind.value}第 ${found.row} 行 · ${source}`, 'matched');
        computeRecords(curTab);
      } catch (err){
        if (token!==revision) return;
        fill(ctx, '');
        if (mobile && !(err instanceof Review)){
          ctx.status('查询中断，请检查网络或刷新页面重新登录','error');
        } else if (desktop && !(err instanceof Review)){
          ctx.status('无法读取共享表，请检查网络或重新双击桌面入口','error');
        } else if (err.name==='NotAllowedError'){
          ctx.authorize.hidden = false;
          ctx.status('水分表读取权限已失效，请重新授权或关联文件','error');
        } else {
          ctx.status(err instanceof Review ? [err.message,source].filter(Boolean).join(' · ') : '无法读取水分表，请检查共享连接并重新关联', 'error');
        }
        computeRecords(curTab);
      }
    }, 180);
  }

  function mount(id){
    if (current?.auto) fill(current,'');
    current?.panel.remove();
    current = null;
    refresh();
    if (!['extract','assay'].includes(id)) return;
    const sheet = document.querySelector('.sheet.active');
    const tpl = id==='assay' ? assayTemplate(get(AP+'template')) : qualityTemplateForCalc(id);
    const fields = $$('input[data-k]', sheet).filter(field => {
      const key = field.dataset.k;
      const m = key.match(/^(.+\.)Q(?:\.[12])?$/);
      return m && (id==='extract' || tpl?.recordMoisture || dryBasisOf(m[1]));
    });
    if (!fields.length) return;
    const prefix = id+'.water.';
    // GC groups several distinct finished products under one picker name.
    const finishedName = tpl?.tech==='gc' && tpl.kind==='成品'
      ? tpl.recordLabel?.match(/^成品（([^·（）]+)(?:·[^（）]+)?）$/)?.[1] : '';
    const linked = window.LedgerLink?.sample(id);
    const name = linked?.name || finishedName || tpl?.product || get(id+'.productName');
    if (!name) return;
    const panel = document.createElement('div');
    panel.className = 'water-link no-print';
    panel.innerHTML = `<strong>${mobile ? '手机查表' : desktop ? '桌面直连' : '网页水分'} · ${esc(name)}</strong>
      <select aria-label="样品类别"><option value="">选择类别</option><option>原料</option><option>成品</option></select>
      <label>批号<input data-batch autocomplete="off" placeholder="完整批号"></label>
      <label>规格<input data-spec autocomplete="off" placeholder="可选"></label>
      <button type="button" data-link>关联水分表</button>
      <button type="button" data-authorize hidden>重新授权</button>
      <button type="button" data-check>重新核对</button>
      <button type="button" data-manual></button>
      <div role="status"></div>`;
    sheet.querySelector('.sheet-heading').after(panel);
    const batch = $('[data-batch]',panel), spec = $('[data-spec]',panel), kind = $('select',panel);
    const manual = $('[data-manual]',panel), line = $('[role=status]',panel);
    const ctx = current = { panel, fields, batch, spec, kind, name,
      authorize:$('[data-authorize]',panel),
      status(message, state=''){ line.textContent=message; line.className=state; }
    };
    kind.disabled = Boolean(tpl);
    const link = $('[data-link]',panel);
    link.hidden = desktop || mobile;
    for (const [key,input] of Object.entries({batch,spec,kind})){
      input.value = linked ? linked[key] : key==='kind' && tpl ? tpl.kind : get(prefix+key);
      if (linked && key!=='kind') input.readOnly=true;
      input.oninput = () => {
        set(prefix+key,input.value);
        fill(ctx,'');
        mode(!get(prefix+'manual'));
      };
    }
    function mode(auto){
      batch.placeholder = kind.value==='原料' ? '后六位或完整批号' : '完整批号';
      ctx.auto = auto;
      for (const field of fields) field.readOnly = auto;
      manual.textContent = auto ? '手动填写' : '自动匹配';
      if (!auto) ctx.status('手动填写水分 · 输入批号可关联水分表，变更批次会清空水分');
      recompute(id);
    }
    manual.onclick = () => {
      set(prefix+'manual',ctx.auto?'1':'');
      fill(ctx,'');
      mode(!ctx.auto);
    };
    $('[data-check]',panel).onclick = () => {
      set(prefix+'manual','');
      mode(true);
    };
    ctx.authorize.onclick = async () => {
      const token = revision;
      try {
        const permission = await handle.requestPermission({mode:'read'});
        if (token!==revision) return;
        if (permission==='granted') return $('[data-check]',panel).click();
      } catch { /* 浏览器拒绝授权时保留重新选文件的入口 */ }
      if (token===revision) ctx.status('未获得只读权限，请重新关联水分表','error');
    };
    link.onclick = async () => {
      if (!window.showOpenFilePicker) return ctx.status('当前环境不能持续读取文件，请用桌面版 Edge 或 Chrome 打开，或手动填写','error');
      try {
        const [file] = await window.showOpenFilePicker({id:'lab-moisture',multiple:false,types:[{description:'水分表',accept:{'application/vnd.ms-excel':['.xls']}}]});
        if (current!==ctx) return;
        await ready;
        if (current!==ctx) return;
        if (file.name!==defaultName) return ctx.status(`未更换文件，请选择共享目录的「${defaultName}」`,'error');
        handle = file;
        link.textContent='更换水分表';
        ctx.authorize.hidden = true;
        cache = null;
        set(prefix+'manual','');
        mode(true);

        remember(file).catch(()=>{ if (current===ctx) $('[data-link]',panel).textContent='仅本次关联'; });
      } catch (err){
        if (err.name!=='AbortError') ctx.status('关联失败，请检查浏览器权限','error');
      }
    };
    const canDefault = () => !get(prefix+'manual') && !fields.some(f=>f.value);
    // Keep previously entered clove moisture when upgrading records without a link mode.
    if (tpl?.recordMoisture && fields.some(f=>f.value) && !get(prefix+'manual')) set(prefix+'manual','1');
    mode(!get(prefix+'manual') && (Boolean(batch.value) || (handle && canDefault())));
    ready.then(async () => {
      if (current!==ctx || !handle) return;
      link.textContent='更换水分表';
      if (!ctx.auto && canDefault()) mode(true);
      if (desktop || !ctx.auto || batch.value || !handle.queryPermission) return;
      const state = await handle.queryPermission({mode:'read'}).catch(()=>'prompt');
      if (current===ctx && ctx.auto && !batch.value && state!=='granted'){
        ctx.authorize.hidden=false;
        ctx.status('已记住水分表，请重新授权读取','error');
      }
    });
  }
  window.addEventListener('focus',()=>{ if (current?.auto) recompute(curTab); });
  return { mount, refresh, snapshot };
}
if (typeof window==='undefined') module.exports=createMoistureLink;
else window.MoistureLink=createMoistureLink(window.XLSX);
