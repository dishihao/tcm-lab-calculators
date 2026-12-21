'use strict';
// Validate the fields actually rendered by the selected record, not other batches or hidden templates.
window.LabCheck=(()=>{
  const labels={M:'样品总重',M1:'杂质重',Ws:'称样量',W0a:'空器皿初重',W0b:'空器皿恒重',W1a:'总重初称',W1b:'总重恒重',W1:'蒸发皿总重',V:'溶剂体积',Vs:'取液体积',Vwater:'馏出水量',C:'滴定液浓度',Vblank:'空白体积',Vsample:'滴定体积',Q:'水分',f:'稀释倍数',Cref:'对照品浓度',CrefMicro:'对照品浓度',Csample:'曲线读回浓度',Cis:'内标浓度',refA:'对照品峰',refIS:'对照内标峰',smpA:'供试品峰',smpIS:'供试内标峰',curveA:'曲线峰',curveRsd:'曲线 RSD',plates:'理论板数',refPurity:'纯度',partnerMean:'另一成分均值'};
  const nonnegative=new Set(['M1','Vwater','Vblank','Vsample','Q','curveRsd','partnerMean','Csample']);
  const peaks=new Set(['refA','refIS','smpA','smpIS','curveA']);
  function check(pre){
    const project=pre.split('.')[0];
    const sheet=document.querySelector(`[data-sheet="${project}"]`);
    const issues=new Map(), fields=new Map();
    const invalid=new Set();
    const fail=(key,message,blocking=true)=>{
      const field=fields.get(key);
      if (!field) return;
      issues.set(key,message);
      if (blocking) invalid.add(key);
    };
    for (const input of sheet?.querySelectorAll('input[data-k]')||[]){
      const full=input.dataset.k;
      if (!full.startsWith(pre)) continue;
      const key=full.slice(pre.length), [k,s,j]=key.split('.');
      if (!Object.hasOwn(labels,k)) continue;
      fields.set(key,input);
      if ((k==='Q' && project==='assay' && !dryBasisOf(pre)) || (k==='refPurity' && !get(pre+'useS'))) continue;
      const name=labels[k]+(peaks.has(k)?`${j!==undefined?`第${s}组`:''}第${Number(j??s)+1}针`:s?`第${s}份`:'');
      const raw=String(get(full)).trim(), v=num(raw);
      if (!raw){fail(key,'待填：'+name,false);continue;}
      if (!Number.isFinite(v)||v<0||(!nonnegative.has(k)&&v===0)) fail(key,name+(nonnegative.has(k)?'不能为负或非数值':'必须为正数'));
      else if ((k==='Q'&&v>=100)||(k==='refPurity'&&v>100)) fail(key,name+'百分数超范围');
    }
    for(const s of [1,2]){
      const v=k=>getN(pre+k+'.'+s);
      if(v('M1')>v('M')) fail(`M1.${s}`,`第${s}份杂质重超过样品总重`);
      for(const label of ['W1b','W1a','W1']){
        if(v(label)<v('W0b')) fail(`${label}.${s}`,`第${s}份总重小于空器皿恒重`);
        if(project!=='extract' && v(label)>v('W0b')+v('Ws')+1e-10) fail(`${label}.${s}`,`第${s}份总重超过空器皿与样品之和`);
      }
      if(v('Vs')>v('V')) fail(`Vs.${s}`,`第${s}份取液体积大于溶剂体积`);
    }
    function bad(sample){
      return [...invalid].some(key=>{
        const [kind,s]=key.split('.');
        return !s || ['refA','refIS','curveA'].includes(kind) || Number(s)===sample;
      });
    }
    function show(messages=[]){
      if(!sheet)return;
      for(const [key,field] of fields){
        field.classList.toggle('lab-gap',issues.has(key));
        if(invalid.has(key)) field.setAttribute('aria-invalid','true');else field.removeAttribute('aria-invalid');
      }
      const judge=document.getElementById(pre+'judge');
      if (!judge) return;
      const host=judge.closest('.assay-component')||sheet;
      let bar=host.querySelector(':scope > .lab-check');
      if (!bar){
        bar=document.createElement('div');bar.className='lab-check no-print';
        bar.innerHTML='<span role="status"></span><button type="button" data-find-gap>定位待填项</button>';
        host.querySelector('.sheet-heading,.assay-component-title')?.after(bar);
      }
      const keys=[...issues.keys()].sort((a,b)=>Number(invalid.has(b))-Number(invalid.has(a)));
      const content=[...messages,...keys.slice(0,2).map(k=>issues.get(k))];
      bar.hidden=!content.length;
      bar.classList.toggle('lab-danger',!!invalid.size||!!messages.length);
      bar.firstChild.textContent=content.join(' · ');
      const button=bar.lastChild;button.hidden=!keys.length;button.textContent=`定位待填 / 异常（${keys.length}）`;
      button.onclick=()=>{const input=fields.get(keys[0]);input.scrollIntoView({block:'center'});input.focus();};
    }
    return {bad,show,fail,issues,invalid,fields};
  }
  return {check};
})();
