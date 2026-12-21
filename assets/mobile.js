/* Small-screen editing layer. Original record fields remain the only calculation inputs. */
'use strict';
(() => {
  if(document.querySelector('link[href="portable.css"]') || document.querySelector('meta[name="lab-desktop"]')) return;
  const media=matchMedia('(max-width:820px)');
  const sheets=document.getElementById('sheets'),tabs=document.getElementById('tabs');
  let active=null,view=navigator.maxTouchPoints>0?'entry':'paper',pairs=[],summaries=[],frame=0;
  const header=document.createElement('header');
  header.className='phone-head no-print';
  header.innerHTML=`<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><path d="M9 4h12M12 5v8L4 26q-1 2 2 2h20q2 0 1-2l-6-9" stroke="white" stroke-width="2.6" stroke-linecap="round" fill="none"/><path fill="#b8eda9" d="M17 16Q15 8 28 5q-1 11-11 11M9 24q7-7 13-2l2 3H9Z"/></svg><b>化验室计算器</b><button type="button" data-find>搜索品名</button>`;
  document.body.prepend(header);
  const dock=document.createElement('nav');dock.className='phone-dock no-print';dock.setAttribute('aria-label','录入快捷操作');
  dock.innerHTML='<button data-phone-jump="top">选项目</button><button data-phone-jump="entry">去录入</button><button data-phone-jump="result">看结果</button>';
  document.body.append(dock);
  const pad=document.createElement('nav');pad.className='phone-dock phone-pad no-print';pad.hidden=true;
  pad.innerHTML='<button data-phone-step="prev">上一格</button><button data-phone-step="next">下一格</button><button data-phone-step="done">完成</button>';
  document.body.append(pad);
  const editors=()=>pairs.map(p=>p.edit).filter(t=>!t.disabled&&!t.readOnly);
  function step(edit,offset){
    const fields=editors(),index=fields.indexOf(edit);
    const next=fields[index+offset];
    if(next && offset){next.focus();next.select();goto(next.closest('label'));}
    else edit.blur();
  }
  pad.onpointerdown=e=>e.preventDefault();
  pad.onclick=e=>{
    const edit=document.activeElement;
    if(edit.matches('[data-phone-field]'))step(edit,({prev:-1,next:1,done:0})[e.target.dataset.phoneStep]);
  };
  sheets.addEventListener('focusin',e=>{
    if(!e.target.matches('[data-phone-field]'))return;
    const fields=editors();pad.hidden=false;
    pad.firstChild.disabled=fields[0]===e.target;
    pad.children[1].disabled=fields.at(-1)===e.target;
  });
  sheets.addEventListener('focusout',e=>{if(e.target.matches('[data-phone-field]'))pad.hidden=true;});
  const labels={M:'样品总重 (g)',M1:'杂质重 (g)',Ws:'称样量 (g)',W0a:'空器皿初重 (g)',W0b:'空器皿恒重 (g)',W1a:'总重初称 (g)',W1b:'总重恒重 (g)',W1:'蒸发皿与残渣 (g)',V:'溶剂体积 (ml)',Vs:'取液体积 (ml)',Vwater:'馏出水量 (ml)',C:'滴定液浓度 (mol/L)',Vblank:'空白体积 (ml)',VblankCorr:'空白校正值 (ml)',Vsample:'滴定体积 (ml)',VsampleCorr:'体积校正值 (ml)',Q:'水分 (%)',refPurity:'纯度 (%)',refBatch:'对照品批号',Cref:'对照品浓度 (mg/ml)',CrefMicro:'对照品浓度 (μg/ml)',f:'稀释倍数',refA:'对照品峰面积',refIS:'对照内标峰面积',smpA:'供试品峰面积',smpIS:'供试内标峰面积',curveA:'曲线峰面积',plates:'理论板数',curveRsd:'曲线 RSD (%)'};
  const btn=(text,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;return b;};
  function goto(node){if(node) node.scrollIntoView({block:'start',behavior:'instant'});}
  function fieldInfo(input){
    const parts=input.dataset.k.replace(/^assay\.component\.[^.]+\./,'assay.').split('.');
    const [,kind,n,shot]=parts;
    const aria=input.getAttribute('aria-label');
    const source=aria && aria!==input.dataset.k && !aria.startsWith('assay.')?aria.trim():'';
    const fallback=input.closest('tr')?.cells[0]?.textContent.replace(/\s+/g,' ').trim();
    let label=labels[kind]||source||fallback||kind;
    if(parts[0]==='assay' && source && !['refPurity','CrefMicro','Q','refA','refIS','smpA','smpIS','curveA'].includes(kind))label=source;
    let tag='';
    if(['refA','refIS'].includes(kind))tag=`第 ${+n+1} 针`;
    else if(['smpA','smpIS','curveA'].includes(kind))tag=`第 ${n} ${kind==='curveA'?'组':'份'} · 第 ${+shot+1} 针`;
    else if(['1','2'].includes(n))tag=`第 ${n} 份`;
    return {label,tag,kind};
  }
  function mirror(input,box){
    const {label,tag,kind}=fieldInfo(input);
    const line=document.createElement('label');line.className='phone-line';
    const name=document.createElement('span');name.textContent=label;
    if(tag){const hint=document.createElement('small');hint.textContent=tag;name.append(hint);}
    const edit=document.createElement('input');edit.type='text';edit.autocomplete='off';edit.spellcheck=false;
    edit.dataset.phoneField=input.dataset.k;edit.enterKeyHint='next';
    if(!/Corr$/.test(kind) && (input.inputMode==='decimal'||(labels[kind] && kind!=='refBatch')))edit.inputMode='decimal';
    edit.oninput=()=>{
      if(input.readOnly||input.disabled||!input.isConnected)return;
      input.value=edit.value;input.dispatchEvent(new Event('input',{bubbles:true}));sync();
    };
    edit.onkeydown=e=>{
      if(e.key!=='Enter'||e.isComposing)return;
      e.preventDefault();step(edit,e.shiftKey?-1:1);
    };
    line.append(name,edit);box.append(line);pairs.push({input,edit});
  }
  function sync(){
    for(const {input,edit} of pairs){
      if(edit.value!==input.value)edit.value=input.value;
      edit.readOnly=input.readOnly;edit.disabled=input.disabled;
      edit.classList.toggle('phone-invalid',input.getAttribute('aria-invalid')==='true');
    }
    for(const {src,cell} of summaries){
      const value=src.textContent.trim()||'—';if(cell.textContent!==value)cell.textContent=value;
    }
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync();});}
  const outputs=new MutationObserver(schedule);
  function addFields(table){
    const inputs=[...table.querySelectorAll('input[data-k]')].filter(t=>['text','number'].includes(t.type));
    if(!inputs.length)return;
    const form=document.createElement('div');form.className='phone-form no-print';
    const fixed=[...table.querySelectorAll('[data-fixed-field]')].filter(t=>/\.(f|refSource|refDrying|refInjection|smpInjection)(\.\d+)?$/.test(t.dataset.fixedField));
    if(fixed.length){
      const note=document.createElement('small');
      const captions={f:'稀释倍数',refSource:'对照品来源',refDrying:'干燥',refInjection:'对照品进样量',smpInjection:'供试品进样量'};
      const update=()=>{note.textContent=fixed.map(t=>{
        const [,kind,i]=t.dataset.fixedField.match(/\.(\w+?)(?:\.(\d+))?$/);
        return `${captions[kind]}${i?' · 第'+i+'份':''}：${t.textContent}`;
      }).join('　');};
      update();
      const watcher=new MutationObserver(update);
      for(const t of fixed)watcher.observe(t,{childList:true,characterData:true,subtree:true});
      form.cleanup=()=>watcher.disconnect();
      form.append(note);
    }
    inputs.forEach(t=>mirror(t,form));
    const stats=document.createElement('div');stats.className='phone-totals';
    const names={'X.1':'第 1 份','X.2':'第 2 份',MEAN:'平均值',RD:'相对偏差',Aref:'对照品均值',RSD:'RSD','A.1':'峰均值 1','A.2':'峰均值 2',factor:'校正因子',TOTAL:'总量',VblankPrime:'校正后空白 (ml)','Vprime.1':'校正体积 1 (ml)','Vprime.2':'校正体积 2 (ml)'};
    for(const src of table.querySelectorAll('[id*=".out."]')){
      const key=src.id.split('.out.').pop();if(!Object.hasOwn(names,key))continue;
      const pre=src.id.split('out.')[0];
      const unit=key==='RD'||key==='RSD'?'%':pre.startsWith('assay.')?assayUnit(pre):pre==='sulfur.'?'mg/kg':'%';
      const tile=document.createElement('div');tile.textContent=names[key]+(/^(X\.|MEAN|RD|RSD|TOTAL)/.test(key)?` (${unit})`:'');
      const cell=document.createElement('b');tile.append(cell);stats.append(tile);summaries.push({src,cell});
      outputs.observe(src,{childList:true,subtree:true,characterData:true});
    }
    if(stats.childElementCount)form.append(stats);
    table.classList.add('phone-paper');table.before(form);
  }
  function setView(next){
    view=next;active.classList.toggle('phone-editing',next==='entry');
    for(const b of active.querySelectorAll('[data-phone-view]'))b.setAttribute('aria-pressed',String(b.dataset.phoneView===next));
    for(const t of active.querySelectorAll('.phone-paper'))t.inert=next==='entry';
    sync();
  }
  function clear(){
    outputs.disconnect();pairs=[];summaries=[];pad.hidden=true;
    if(!active)return;
    active.classList.remove('phone-editing');
    active.querySelectorAll('.phone-paper').forEach(t=>{t.inert=false;t.classList.remove('phone-paper');});
    active.querySelectorAll('.phone-form,.phone-switch,.phone-summary,.phone-picks').forEach(t=>{t.cleanup?.();t.remove();});
    active.querySelector('.phone-fold')?.classList.remove('phone-fold');active=null;
  }
  function render(){
    clear();document.body.classList.toggle('phone-ui',media.matches);
    if(!media.matches)return;
    active=sheets.querySelector('.sheet.active');if(!active)return;
    for(const tab of tabs.children){tab.setAttribute('role','button');tab.setAttribute('aria-pressed',String(tab.classList.contains('active')));tab.tabIndex=0;}
    const id=active.dataset.sheet;
    if(active.hidden || active.classList.contains('ledger-unmatched')){dock.hidden=true;return;}
    const picker=active.querySelector('.quality-picker:not([hidden])');
    const search=picker?.querySelector('input[type=search]');
    header.querySelector('button').textContent=search?'搜索品名':'项目选择';
    if(search && picker.hasAttribute('data-quality-picker')){
      const picks=document.createElement('div');picks.className='phone-picks no-print';
      const title=document.createElement('strong');title.textContent='品种速选';picks.append(title);
      const available=qualityProductsFor(id).filter(g=>g.templates.some(t=>window.QUANTITATIVE_RECORD_LAYOUTS?.templates[t.id]?.status==='mapped'));
      const featured=['薄荷','黄芪','白术','当归','甘草','党参','金银花','陈皮','茯苓','枸杞子','槟榔','大血藤'];
      const options=[...new Set([...featured.filter(n=>available.some(g=>g.name===n)),...available.map(g=>g.name)])];
      options.slice(0,9).forEach(name=>picks.append(btn(name,()=>selectQualityProduct(id,name))));
      picker.after(picks);
    }
    for(const t of active.querySelectorAll('.tscroll,.word-table-scroll'))if(!t.parentElement.closest('.tscroll,.word-table-scroll'))addFields(t);
    dock.hidden=!pairs.length;
    if(!pairs.length)return;
    const heading=active.querySelector('.sheet-heading');
    if(picker && !search){
      const name=id==='assay'?assayTemplate(get('assay.template')):qualityTemplateForCalc(id);
      if(name){
        const summary=document.createElement('div');summary.className='phone-summary no-print';
        const label=document.createElement('b');label.textContent=name.label||`${name.product} · ${name.recordLabel}`;
        const toggle=btn('更换模板',()=>{const closed=picker.classList.toggle('phone-fold');toggle.textContent=closed?'更换模板':'收起模板';toggle.setAttribute('aria-expanded',String(!closed));});
        toggle.setAttribute('aria-expanded','false');summary.append(label,toggle);picker.classList.add('phone-fold');picker.before(summary);
      }
    }
    const switcher=document.createElement('div');switcher.className='phone-switch no-print';
    for(const [key,label] of [['entry','竖排录入'],['paper','查看原表']]){const b=btn(label,()=>setView(key));b.dataset.phoneView=key;switcher.append(b);}
    heading.after(switcher);setView(view);
  }
  header.querySelector('button').onclick=()=>{
    const search=active.querySelector('.quality-picker:not([hidden]) input[type=search]');
    if(search){search.focus();search.select();}else goto(tabs);
  };
  dock.onclick=e=>{
    const action=e.target.dataset.phoneJump;if(!action)return;
    document.activeElement?.blur();
    if(action==='top')goto(header);
    else if(action==='entry')goto(active.querySelector(view==='entry'?'.phone-form':'.phone-paper'));
    else goto(active.querySelector('.verdict')||active.querySelector('.formula-wrap'));
  };
  tabs.addEventListener('keydown',e=>{if(media.matches && ['Enter',' '].includes(e.key)){e.preventDefault();e.target.closest('.tab')?.click();}});
  sheets.addEventListener('input',schedule);sheets.addEventListener('change',schedule);
  sheets.addEventListener('click',e=>{if(e.target.closest('[data-find-gap]')&&active?.classList.contains('phone-editing')){
    const bar=e.target.closest('.assay-component')||active;
    const match=pairs.find(p=>bar.contains(p.input)&&p.input.matches('[aria-invalid=true]'))||pairs.find(p=>bar.contains(p.input)&&p.input.matches('.lab-gap'));
    match?.edit.focus();
  }});
  new MutationObserver(render).observe(tabs,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden']});
  media.addEventListener('change',render);render();
})();
