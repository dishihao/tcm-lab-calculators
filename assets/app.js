/* =========================================================================
   中药饮片化验室检验计算器
   公式依据：《中国药典》2020 年版四部
     通则 2301 杂质 / 0832 第二法 水分 / 2302 总灰分 / 2201 浸出物 / 0512 HPLC
   ========================================================================= */
'use strict';

/* ---------------------------------------------------------------- 工具 */

const $  = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

/** 解析数字，空/非法返回 NaN */
function num(v){
  if (v === null || v === undefined) return NaN;
  const s = String(v).trim();
  if (s === '') return NaN;
  const n = Number(s);
  return isFinite(n) ? n : NaN;
}

/** 四舍六入五成双（药典修约规则）；useHE=false 时用常规四舍五入 */
function roundTo(v, dp, useHE){
  if (!isFinite(v)) return NaN;
  const f = Math.pow(10, dp);
  // 先用 toPrecision 消除浮点误差（如 13.585*100 = 1358.4999999998）
  const x = parseFloat((v * f).toPrecision(12));
  const neg = x < 0;
  const a = Math.abs(x);
  const fl = Math.floor(a);
  const diff = a - fl;
  let r;
  if (Math.abs(diff - 0.5) < 1e-9){
    r = useHE ? ((fl % 2 === 0) ? fl : fl + 1) : fl + 1;
  } else {
    r = Math.round(a);
  }
  return (neg ? -r : r) / f;
}

/** 格式化为固定小数位字符串 */
function fmt(v, dp, useHE){
  if (!isFinite(v)) return '';
  return roundTo(v, dp, useHE).toFixed(dp);
}

/**
 * 计算过程里显示的中间量：只去掉二进制浮点噪声，不改有效数字。
 * 例：0.15 + (-0.01) → 0.13999999999999999，应显示 0.14。
 */
function plainNum(v){
  if (!isFinite(v)) return '';
  return String(Number(v.toPrecision(12)));
}

/** 样本标准差（n-1） */
function sd(arr){
  const a = arr.filter(isFinite);
  if (a.length < 2) return NaN;
  const m = a.reduce((s, x) => s + x, 0) / a.length;
  const v = a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1);
  return Math.sqrt(v);
}

function mean(arr){
  const a = arr.filter(isFinite);
  if (!a.length) return NaN;
  return a.reduce((s, x) => s + x, 0) / a.length;
}

/**
 * 峰面积均值的显示精度。
 * 液相峰面积动辄十万量级，1 位小数足够；气相 FID 峰面积只有几百，
 * 固定 1 位会把有效数字抹掉（787.944 → 787.9），故小值保留 3 位再去尾零。
 */
function fmtArea(v){
  if (!isFinite(v)) return '';
  if (Math.abs(v) >= 10000) return v.toFixed(1);
  return v.toFixed(3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

/** 相对偏差 = |X1-X2| / (X1+X2) × 100%  （中药检验惯用式） */
function relDev(x1, x2){
  if (!isFinite(x1) || !isFinite(x2)) return NaN;
  const s = x1 + x2;
  if (s === 0) return NaN;
  return Math.abs(x1 - x2) / s * 100;
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const frac = (n, d) => `<span class="frac"><span class="num">${n}</span><span class="den">${d}</span></span>`;

/**
 * 由两份平行样的单值汇总出平均值与相对偏差。
 * 关键：先把单值按报告修约位数修约，再求平均与偏差 —— 这与化验员在纸质
 * 记录上的算法一致（表上填的是修约后的 X₁、X₂，平均与偏差由它们得出），
 * 否则会出现"表上写 0、程序算 0.5"这类对不上的情况。
 */
function summarize(xRaw, indDp, he){
  const x = xRaw.map(v => isFinite(v) ? roundTo(v, indDp, he) : NaN);
  // 峰面积均值允许忽略空针；平行样汇总必须有两份有效结果。
  const complete = x.length === 2 && x.every(Number.isFinite);
  return { x, mean: complete ? mean(x) : NaN, rd: relDev(x[0], x[1]) };
}

/* ---------------------------------------------------------------- 色谱方法 */

/** 含量测定的色谱方法 */
const TECH = {
  hplc: { label:'高效液相色谱法', gz:'0512', plates:'3000' },
  gc:   { label:'气相色谱法',     gz:'0521', plates:'10000' }
};

const RSD_LIM_DEFAULT = '2.0';
const AP = 'assay.';

/**
 * 气相含量测定模板。一个 recordKey 对应一份原料或成品检验记录；
 * 同名品种的原料、成品标准不得合并。standardText 保留记录中的标准规定原文。
 */
function gcRecord(meta, analytes){
  const kind = meta.kind || (String(meta.recordLabel || '').startsWith('原料') ? '原料' : '成品');
  return analytes.map(analyte => ({
    tech:'gc', unit:'%', limop:'ge', ...meta, kind, ...analyte
  }));
}

const GC_TEMPLATES = [
  ...gcRecord({
    recordKey:'patchouli-raw', product:'广藿香', recordLabel:'原料', mode:'internal',
    internalName:'正十八烷', dry:true, plates:'50000',
    standardText:'本品按干燥品计算，含百秋李醇（C15H26O）不得少于0.22%。内控标准：不得少于0.25%'
  }, [{ id:'patchouli-patchoulol', name:'百秋李醇', formulaText:'C₁₅H₂₆O', limit:'0.22' }]),
  ...gcRecord({
    recordKey:'patchouli-finished', product:'广藿香', recordLabel:'成品', mode:'internal',
    internalName:'正十八烷', dry:true, plates:'50000',
    standardText:'本品按干燥品计算，含百秋李醇（C15H26O）不得少于0.20%。'
  }, [{ id:'patchouli-patchoulol-finished', name:'百秋李醇', formulaText:'C₁₅H₂₆O', limit:'0.20' }]),

  ...gcRecord({
    recordKey:'mugwort-raw', product:'艾叶', recordLabel:'原料', mode:'external',
    dry:true, plates:'50000'
  }, [
    { id:'mugwort-eucalyptol', name:'桉油精', formulaText:'C₁₀H₁₈O', limit:'0.050',
      standardText:'本品按干燥品计算，含桉油精（C10H18O）不得少于0.050%。内控标准：不得少于0.055%' },
    { id:'mugwort-borneol', name:'龙脑', formulaText:'C₁₀H₁₈O', limit:'0.020',
      standardText:'本品按干燥品计算，含龙脑（C10H18O）不得少于0.020%。内控标准：不得少于0.025%' }
  ]),
  ...gcRecord({
    recordKey:'mugwort-finished', product:'艾叶', recordLabel:'成品', mode:'external',
    dry:true, plates:'50000',
    standardText:'本品按干燥品计算，含桉油精（C10H18O）不得少于0.050%，含龙脑（C10H18O）不得少于0.020%。'
  }, [
    { id:'mugwort-eucalyptol-finished', name:'桉油精', formulaText:'C₁₀H₁₈O', limit:'0.050' },
    { id:'mugwort-borneol-finished', name:'龙脑', formulaText:'C₁₀H₁₈O', limit:'0.020' }
  ]),

  ...gcRecord({
    recordKey:'star-anise-raw', product:'八角茴香', recordLabel:'原料', mode:'external',
    dry:false, plates:'30000',
    standardText:'本品含反式茴香脑（C10H12O）不得少于4.0%。内控标准：不得少于4.5%。'
  }, [{ id:'star-anise-anethole', name:'反式茴香脑', formulaText:'C₁₀H₁₂O', limit:'4.0' }]),
  ...gcRecord({
    recordKey:'star-anise-finished', product:'八角茴香', recordLabel:'成品', mode:'external',
    dry:false, plates:'30000',
    standardText:'本品含反式茴香脑（C10H12O）不得少于4.0%。'
  }, [{ id:'star-anise-anethole-finished', name:'反式茴香脑', formulaText:'C₁₀H₁₂O', limit:'4.0' }]),

  ...gcRecord({
    recordKey:'mint-raw', product:'薄荷', recordLabel:'原料', mode:'external',
    dry:true, plates:'10000',
    standardText:'本品按干燥品计算，含薄荷脑（C10H20O）不得少于0.20%。内控标准：含薄荷脑（C10H20O）不得少于0.25%'
  }, [{ id:'mint-menthol', name:'薄荷脑', formulaText:'C₁₀H₂₀O', limit:'0.20' }]),
  ...gcRecord({
    recordKey:'mint-finished', product:'薄荷', recordLabel:'成品', mode:'external',
    dry:true, plates:'10000',
    standardText:'本品按干燥品计算，含薄荷脑（C10H20O）不得少于0.13%。'
  }, [{ id:'mint-menthol-finished', name:'薄荷脑', formulaText:'C₁₀H₂₀O', limit:'0.13' }]),

  ...gcRecord({
    recordKey:'clove-raw', product:'丁香', recordMoisture:true, recordLabel:'原料', mode:'external',
    dry:false, plates:'1500',
    standardText:'本品含丁香酚（C10H12O2）不得少于11.0%。内控标准：不得少于11.5%'
  }, [{ id:'clove-eugenol', name:'丁香酚', formulaText:'C₁₀H₁₂O₂', limit:'11.0' }]),
  ...gcRecord({
    recordKey:'clove-finished', product:'丁香', recordMoisture:true, recordLabel:'成品', mode:'external',
    dry:false, plates:'1500',
    standardText:'本品含丁香酚（C10H12O2）不得少于11.0%。'
  }, [{ id:'clove-eugenol-finished', name:'丁香酚', formulaText:'C₁₀H₁₂O₂', limit:'11.0' }]),

  ...gcRecord({
    recordKey:'cardamom-raw', product:'豆蔻', recordLabel:'原料', mode:'external',
    dry:true, plates:'1000',
    standardText:'本品按干燥品计算，豆蔻仁含桉油精（C10H18O）不得少于3.0%。内控标准：不得少于3.5%'
  }, [{ id:'cardamom-eucalyptol', name:'桉油精', formulaText:'C₁₀H₁₈O', limit:'3.0' }]),
  ...gcRecord({
    recordKey:'cardamom-finished', product:'豆蔻', recordLabel:'成品', mode:'external',
    dry:true, plates:'1000',
    standardText:'本品按干燥品计算，豆蔻仁含桉油精（C10H18O）不得少于3.0%。'
  }, [{ id:'cardamom-eucalyptol-finished', name:'桉油精', formulaText:'C₁₀H₁₈O', limit:'3.0' }]),

  ...gcRecord({
    recordKey:'dendrobium-raw', product:'金钗石斛', recordLabel:'原料', mode:'external',
    dry:false, plates:'10000',
    standardText:'本品按干燥品计算，含石斛碱（C16H25NO2）不得少于0.40%。'
  }, [{ id:'dendrobium-dendrobine', name:'石斛碱', formulaText:'C₁₆H₂₅NO₂', limit:'0.40' }]),

  ...gcRecord({
    recordKey:'homalomena-raw', product:'千年健', recordLabel:'原料', mode:'external',
    dry:true, plates:'20000',
    standardText:'本品按干燥品计算，含芳樟醇（C10H18O）不得少于0.20%。内控标准：不得少于0.25%'
  }, [{ id:'homalomena-linalool', name:'芳樟醇', formulaText:'C₁₀H₁₈O', limit:'0.20' }]),
  ...gcRecord({
    recordKey:'homalomena-finished', product:'千年健', recordLabel:'成品', mode:'external',
    dry:true, plates:'20000',
    standardText:'本品按干燥品计算，含芳樟醇（C10H18O）不得少于0.20%。'
  }, [{ id:'homalomena-linalool-finished', name:'芳樟醇', formulaText:'C₁₀H₁₈O', limit:'0.20' }]),

  ...gcRecord({
    recordKey:'amomum-raw', product:'砂仁', recordLabel:'原料', mode:'external',
    dry:true, plates:'10000',
    standardText:'本品按干燥品计算，含乙酸龙脑酯（C12H20O2）不得少于0.90%。内控标准：不得少于0.95%'
  }, [{ id:'amomum-bornyl-acetate', name:'乙酸龙脑酯', formulaText:'C₁₂H₂₀O₂', limit:'0.90' }]),
  ...gcRecord({
    recordKey:'amomum-finished-national', product:'砂仁', recordLabel:'成品（砂仁·国炮）', mode:'external',
    dry:true, plates:'10000',
    standardText:'本品按干燥品计算，含乙酸龙脑酯（C12H20O2）不得少于0.90%。'
  }, [{ id:'amomum-bornyl-acetate-finished-national', name:'乙酸龙脑酯', formulaText:'C₁₂H₂₀O₂', limit:'0.90' }]),
  ...gcRecord({
    recordKey:'amomum-finished-shanghai', product:'砂仁', recordLabel:'成品（去壳砂仁·上海2018）', mode:'external',
    dry:true, plates:'10000',
    standardText:'本品按干燥品计算，含乙酸龙脑酯（C12H20O2）不得少于0.90%。'
  }, [{ id:'amomum-bornyl-acetate-finished-shanghai', name:'乙酸龙脑酯', formulaText:'C₁₂H₂₀O₂', limit:'0.90' }]),
  ...gcRecord({
    recordKey:'amomum-finished-beijing', product:'砂仁', recordLabel:'成品（砂仁米·北京2023）', mode:'external',
    dry:true, plates:'10000',
    standardText:'本品按干燥品计算，含乙酸龙脑酯（C12H20O2）不得少于0.90%。'
  }, [{ id:'amomum-bornyl-acetate-finished-beijing', name:'乙酸龙脑酯', formulaText:'C₁₂H₂₀O₂', limit:'0.90' }]),

  ...gcRecord({
    recordKey:'fennel-raw', product:'小茴香', recordLabel:'原料', mode:'external',
    dry:false, plates:'5000',
    standardText:'本品含反式茴香脑（C10H12O）不得少于1.4%。'
  }, [{ id:'fennel-anethole', name:'反式茴香脑', formulaText:'C₁₀H₁₂O', limit:'1.4' }]),
  ...gcRecord({
    recordKey:'fennel-finished', product:'小茴香', recordLabel:'成品', mode:'external',
    dry:false, plates:'5000',
    standardText:'本品含反式茴香脑（C10H12O）不得少于1.4%。'
  }, [{ id:'fennel-anethole-finished', name:'反式茴香脑', formulaText:'C₁₀H₁₂O', limit:'1.4' }]),
  ...gcRecord({
    recordKey:'fennel-salted-finished', product:'小茴香', recordLabel:'成品（盐小茴香）', mode:'external',
    dry:false, plates:'5000',
    standardText:'本品含反式茴香脑（C10H12O）不得少于1.3%。'
  }, [{ id:'fennel-anethole-salted-finished', name:'反式茴香脑', formulaText:'C₁₀H₁₂O', limit:'1.3' }]),

  ...gcRecord({
    recordKey:'brucea-raw', product:'鸦胆子', recordLabel:'原料', mode:'internal',
    internalName:'苯甲酸苯酯', dry:true, plates:'5000',
    standardText:'本品按干燥品计算，含油酸（C18H34O2）不得少于8.0%。'
  }, [{ id:'brucea-oleic', name:'油酸', formulaText:'C₁₈H₃₄O₂', limit:'8.0' }]),
  ...gcRecord({
    recordKey:'brucea-finished', product:'鸦胆子', recordLabel:'成品', mode:'internal',
    internalName:'苯甲酸苯酯', dry:true, plates:'5000',
    standardText:'本品按干燥品计算，含油酸（C18H34O2）不得少于8.0%。'
  }, [{ id:'brucea-oleic-finished', name:'油酸', formulaText:'C₁₈H₃₄O₂', limit:'8.0' }]),

  ...gcRecord({
    recordKey:'flax-raw', product:'亚麻子', recordLabel:'原料', mode:'external',
    dry:true, plates:'20000',
    standardText:'本品按干燥品计算，含亚油酸（C18H32O2）和α-亚麻酸（C18H30O2）的总量不得少于13.0%。'
  }, [
    { id:'flax-linoleic', name:'亚油酸', formulaText:'C₁₈H₃₂O₂', limit:'13.0',
      totalLabel:'亚油酸与 α-亚麻酸的总量', partner:'α-亚麻酸' },
    { id:'flax-linolenic', name:'α-亚麻酸', formulaText:'C₁₈H₃₀O₂', limit:'13.0',
      totalLabel:'亚油酸与 α-亚麻酸的总量', partner:'亚油酸' }
  ]),

  ...gcRecord({
    recordKey:'elsholtzia-raw', product:'香薷', recordLabel:'原料', mode:'external',
    dry:true, plates:'1700',
    standardText:'本品按干燥品计算，含麝香草酚（C10H14O）与香荆芥酚（C10H14O）的总量不得少于0.16%。'
  }, [
    { id:'elsholtzia-thymol', name:'麝香草酚', formulaText:'C₁₀H₁₄O', limit:'0.16',
      totalLabel:'麝香草酚与香荆芥酚的总量', partner:'香荆芥酚' },
    { id:'elsholtzia-carvacrol', name:'香荆芥酚', formulaText:'C₁₀H₁₄O', limit:'0.16',
      totalLabel:'麝香草酚与香荆芥酚的总量', partner:'麝香草酚' }
  ]),
  ...gcRecord({
    recordKey:'elsholtzia-finished', product:'香薷', recordLabel:'成品', mode:'external',
    dry:true, plates:'1700',
    standardText:'本品按干燥品计算，含麝香草酚（C10H14O）与香荆芥酚（C10H14O）的总量不得少于0.16%。'
  }, [
    { id:'elsholtzia-thymol-finished', name:'麝香草酚', formulaText:'C₁₀H₁₄O', limit:'0.16',
      totalLabel:'麝香草酚与香荆芥酚的总量', partner:'香荆芥酚' },
    { id:'elsholtzia-carvacrol-finished', name:'香荆芥酚', formulaText:'C₁₀H₁₄O', limit:'0.16',
      totalLabel:'麝香草酚与香荆芥酚的总量', partner:'麝香草酚' }
  ]),

  ...gcRecord({
    recordKey:'pine-raw', product:'油松节', recordLabel:'原料', mode:'external',
    dry:true, plates:'25000',
    standardText:'本品按干燥品计算，含α-蒎烯（C10H16）不得少于0.10%。'
  }, [{ id:'pine-alpha-pinene', name:'α-蒎烯', formulaText:'C₁₀H₁₆', limit:'0.10' }]),

  // 蛤蚧：上海炮规2018 对二氯苯检查，标准是“应不得检出”，没有含量限度，
  // 因此限度留空、由检验人员按“不得检出”自行判定；表格与其余外标法记录同构。
  ...gcRecord({
    recordKey:'gecko-raw', product:'蛤蚧', recordLabel:'原料（上海炮规2018）', mode:'external',
    dry:true, plates:'2000',
    standardText:'照气相色谱法（通则0521）测定，应不得检出对二氯苯。'
  }, [{ id:'gecko-dichlorobenzene', name:'对二氯苯', formulaText:'C₆H₄Cl₂', limit:'' }]),
  ...gcRecord({
    recordKey:'gecko-finished', product:'蛤蚧', recordLabel:'成品（上炮2018）', mode:'external',
    dry:true, plates:'2000',
    standardText:'照气相色谱法（通则0521）测定，应不得检出对二氯苯。'
  }, [{ id:'gecko-dichlorobenzene-finished', name:'对二氯苯', formulaText:'C₆H₄Cl₂', limit:'' }])
];

const ASSAY_TEMPLATES = [...HPLC_TEMPLATES, ...GC_TEMPLATES];
function assayTemplate(id){ return ASSAY_TEMPLATES.find(t => t.id === id); }
function assayTemplatesForTech(tech = techOf()){ return ASSAY_TEMPLATES.filter(t => t.tech === tech && !(tech==='hplc' && window.HPLC_RECORD_LAYOUTS?.templates[t.id]?.status==='not-hplc')); }
function templatesForProduct(name, tech = techOf()){
  return assayTemplatesForTech(tech).filter(t => t.product === name);
}
function templatesForRecord(key){ return ASSAY_TEMPLATES.filter(t => t.recordKey === key); }
function recordsForProduct(name, tech = techOf()){
  const records = [];
  templatesForProduct(name, tech).forEach(t => {
    if (!records.some(r => r.recordKey === t.recordKey)) records.push(t);
  });
  return records;
}
function templateChoiceLabel(t){
  return `${t.product}（${t.recordLabel}）—${t.name}`;
}
function assayGroupForTemplate(template){
  if (!template?.recordKey) return template ? [template] : [];
  return assayTemplatesForTech(template.tech)
    .filter(item => item.recordKey === template.recordKey)
    .sort((left, right) => left.id.localeCompare(right.id));
}
function assayGroupFromStore(){
  const selected = assayTemplate(get(AP + 'template'));
  if (!selected) return [];
  const raw = String(get(AP + 'group') || '').split('|').filter(Boolean);
  if (!raw.length){
    const group = assayGroupForTemplate(selected);
    return [selected, ...group.filter(item => item.id !== selected.id)];
  }
  const byId = new Map(assayGroupForTemplate(selected).map(item => [item.id, item]));
  const group = raw.map(id => byId.get(id)).filter(Boolean);
  return group.length === byId.size ? group : [selected, ...assayGroupForTemplate(selected).filter(item => item.id !== selected.id)];
}
function assayPrefixFor(index, template){
  return index === 0 ? AP : `${AP}component.${template.id}.`;
}
function setAssayTemplateDefaults(prefix, template, overwrite = false){
  const values = {
    template: template.id,
    tech: template.tech,
    mode: template.mode,
    dryBasis: template.dry ? '1' : '0',
    name: template.name,
    formulaText: template.formulaText || '',
    internalName: template.internalName || '',
    platesLim: template.plates,
    rsdLim: template.rsdLimit || RSD_LIM_DEFAULT,
    limop: template.limop || 'ge',
    limval: template.limit,
    limmax: template.upperLimit || '',
    unit: template.unit || '%',
    productName: template.product,
    selectedProduct: template.product
  };
  Object.entries(values).forEach(([key, value]) => {
    const fullKey = prefix + key;
    if (overwrite || store[fullKey] === undefined) store[fullKey] = value;
  });
}
function ensureAssayGroupState(group){
  if (!group.length) return;
  group.forEach((template, index) => setAssayTemplateDefaults(assayPrefixFor(index, template), template));
  store[AP + 'group'] = group.map(item => item.id).join('|');
}
/** 当前选用的色谱方法 */
function techOf(prefix = AP){ return get(prefix + 'tech') || 'hplc'; }
function assayMode(prefix = AP){ return get(prefix + 'mode') || 'external'; }
function assayUnit(prefix = AP){
  const template = assayTemplate(get(prefix + 'template'));
  return template ? (template.unit || '%') : (get(prefix + 'unit') || '%');
}
function dryBasisOf(prefix = AP){
  return store[prefix + 'dryBasis'] === undefined ? true : get(prefix + 'dryBasis') === '1';
}

/**
 * 理论板数的默认限度，随色谱方法走（液相 3000 / 气相 10000）。
 * 渲染与判定共用此函数 —— 默认值不写进 store，store 里只放用户真正填过的值，
 * 否则换方法时旧默认值会被当成"用户已填"而不再跟随。
 */
function platesDefault(prefix = AP){
  return (TECH[techOf(prefix)] || TECH.hplc).plates;
}

/** 标准规定留空时平均含量的兜底位数（填了限度就按限度的位数走） */
const ASSAY_FALLBACK_MEAN_DP = 2;

/* ---------------------------------------------------------------- 品种质量项目模板 */

const ALL_QUALITY_TEMPLATES = [
  ...QUALITY_TEMPLATES,
  ...(typeof SULFUR_DIOXIDE_TEMPLATES === 'undefined' ? [] : SULFUR_DIOXIDE_TEMPLATES)
];
const QUALITY_TEMPLATE_BY_ID = new Map(ALL_QUALITY_TEMPLATES.map(t => [t.id, t]));
const QUALITY_TEMPLATES_BY_ITEM = new Map(
  ['impurity', 'moisture', 'ash', 'extract', 'sulfur'].map(item => [
    item, ALL_QUALITY_TEMPLATES.filter(t => t.item === item)
  ])
);

function qualityTemplate(id){ return QUALITY_TEMPLATE_BY_ID.get(id); }
function qualityTemplatesFor(item){ return QUALITY_TEMPLATES_BY_ITEM.get(item) || []; }
function qualityProductsFor(item){
  const groups = new Map();
  qualityTemplatesFor(item).forEach(template => {
    const name = template.baseProduct || template.product;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(template);
  });
  return [...groups].map(([name, templates]) => ({ name, templates }));
}
function qualityTemplateForCalc(calcId){ return qualityTemplate(get(`${calcId}.template`)); }
function qualityMethodType(calcId){
  const t = qualityTemplateForCalc(calcId);
  return t ? t.methodType : 'default';
}
function qualitySearchText(t){
  return `${t.label} ${t.baseProduct || ''} ${t.product} ${t.kind} ${t.variant || ''} ${t.sourceFile || ''}`.toLowerCase();
}
function qualityStandardText(t){
  return String(t.standardText || '').replace(/^\d*\.?\s*标准规定\s*[：:]?\s*/, '');
}

/* ---------------------------------------------------------------- 鉴别项目模板 */

/* 仅开放理化鉴别；显微、薄层的模板与代码保留供离线核对。 */
const ENABLED_IDENTIFICATION_PROJECTS = new Set(['physicochemical']);

const IDENTIFICATION_PROJECTS = [
  { id:'microscopy', tab:'显微', section:'【鉴别】显微', resultLabel:'显微观察结果',
    extraFields:[['microscopeModel', '生物显微镜型号'], ['microscopeNo', '生物显微镜编号']] },
  { id:'tlc', tab:'薄层', section:'【鉴别】薄层色谱', resultLabel:'薄层色谱结果',
    extraFields:[['plateBatch', '薄层板批号'], ['plateSource', '薄层板来源']] },
  { id:'physicochemical', tab:'理化', section:'【鉴别】理化', resultLabel:'实验现象及结果', extraFields:[] }
];
const IDENTIFICATION_PROJECT_BY_ID = new Map(IDENTIFICATION_PROJECTS.map(project => [project.id, project]));
const ALL_IDENTIFICATION_TEMPLATES = typeof IDENTIFICATION_TEMPLATES === 'undefined'
  ? (typeof PHYSICOCHEMICAL_TEMPLATES === 'undefined' ? [] : PHYSICOCHEMICAL_TEMPLATES)
  : IDENTIFICATION_TEMPLATES;
const physicochemicalMethods = typeof PHYSICOCHEMICAL_METHODS === 'undefined' ? [] : PHYSICOCHEMICAL_METHODS;
const physicochemicalMethodByRecord = new Map(
  physicochemicalMethods.flatMap(method => method.recordIds.map(id => [id, method]))
);
const physicochemicalMethodChoices = physicochemicalMethods.filter(method => !method.recordIds.length).map(method => ({
  ...method,
  item:'physicochemical', kind:'成品', label:`${method.product}（成品方法）`, methodOnly:true
}));
const identificationChoices = [...ALL_IDENTIFICATION_TEMPLATES, ...physicochemicalMethodChoices];
const IDENTIFICATION_TEMPLATE_BY_ID = new Map(identificationChoices.map(template => [template.id, template]));
const IDENTIFICATION_TEMPLATES_BY_ITEM = new Map(
  IDENTIFICATION_PROJECTS.map(project => [
    project.id, identificationChoices.filter(template => template.item === project.id)
  ])
);

function identificationTemplate(id){ return IDENTIFICATION_TEMPLATE_BY_ID.get(id); }
function identificationTemplatesFor(item){ return IDENTIFICATION_TEMPLATES_BY_ITEM.get(item) || []; }
function identificationProductsFor(item){
  const groups = new Map();
  identificationTemplatesFor(item).forEach(template => {
    const name = template.baseProduct || template.product;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(template);
  });
  return [...groups].map(([name, templates]) => ({ name, templates }));
}
function identificationTemplateForProject(projectId){
  return identificationTemplate(get(`${projectId}.template`));
}
function identificationSearchText(template){
  const blockText = (template.blocks || [])
    .flatMap(block => [block.title || '', ...(block.lines || [])])
    .join(' ');
  return `${template.label} ${template.baseProduct || ''} ${template.product} ${template.kind} `
    + `${template.variant || ''} ${template.sourceFile || ''} ${blockText}`.toLowerCase();
}

/* ---------------------------------------------------------------- 计算器定义 */

const CALCS = [
  /* ---------------- 1. 杂质 ---------------- */
  {
    id: 'impurity',
    tab: '杂质',
    section: '【检查】杂质',
    method: '照杂质测定法（通则 2301）测定。',
    dp: { ind:1, mean:1 },
    rows: [
      { t:'in',      k:'M',    lab:'样品重量 M<sub>总</sub>（g）' },
      { t:'in',      k:'M1',   lab:'杂质重量 M<sub>1</sub>（g）' },
      { t:'out',     k:'X',    lab:'杂质含量 X（%）' },
      { t:'spanOut', k:'RD',   lab:'相对偏差(%)' },
      { t:'spanOut', k:'MEAN', lab:'杂质平均含量 <span style="text-decoration:overline">X</span>（%）' }
    ],
    formula: () => `X = ${frac('M<sub>1</sub>', 'M<sub>总</sub>')} × 100%`,
    compute(g){
      const x = [1,2].map(i => {
        const M = g('M', i), M1 = g('M1', i);
        return (isFinite(M) && isFinite(M1) && M !== 0) ? M1 / M * 100 : NaN;
      });
      return { x };   // 汇总（修约→平均→偏差）统一交给 summarize()
    },
    subst(g, dp, he, gs, raw){
      return [1,2].map(i => {
        const M = g('M', i), M1 = g('M1', i);
        if (!isFinite(M) || !isFinite(M1) || M === 0) return '';
        return `X<sub>${i}</sub> = ${frac(raw('M1', i), raw('M', i))} × 100% = <span class="sx">${fmt(M1/M*100, dp, he)}%</span>`;
      });
    }
  },

  /* ---------------- 2. 水分 ---------------- */
  {
    id: 'moisture',
    tab: '水分',
    section: '【检查】水分',
    method: '照水分测定法（通则 0832 第二法）测定。',
    dp: { ind:1, mean:1 },
    rows: [
      { t:'in', k:'W0a', lab:'瓶重 W<sub>0</sub>(g)', params:[
          {k:'t1', d:'105', u:'℃', w:'w40'}, {k:'h1', d:'5', u:'小时', w:'w40'} ] },
      { t:'in', k:'W0b', lab:'瓶重 W<sub>0</sub>(g)', hz:'W0a', params:[
          {k:'t2', d:'105', u:'℃', w:'w40'}, {k:'h2', d:'1', u:'小时', w:'w40'} ] },
      { t:'in', k:'Ws',  lab:'称样量 W<sub>样</sub>（g）' },
      { t:'in', k:'W1a', lab:'瓶+样 W<sub>1</sub>(g)', params:[
          {k:'t3', d:'105', u:'℃', w:'w40'}, {k:'h3', d:'5', u:'小时', w:'w40'} ] },
      { t:'in', k:'W1b', lab:'瓶+样 W<sub>1</sub>(g)', hz:'W1a', params:[
          {k:'t4', d:'105', u:'℃', w:'w40'}, {k:'h4', d:'1', u:'小时', w:'w40'} ] },
      { t:'out',     k:'X',    lab:'水分 X（%）' },
      { t:'spanOut', k:'RD',   lab:'相对偏差(%)' },
      { t:'spanOut', k:'MEAN', lab:'平均值 <span style="text-decoration:overline">X</span>（%）' }
    ],
    formula: () => qualityMethodType('moisture') === 'fourth'
      ? `X = ${frac('V<sub>水</sub>', 'W<sub>样</sub>')} × 100%`
      : `X = ${frac('W<sub>0</sub> + W<sub>样</sub> − W<sub>1</sub>', 'W<sub>样</sub>')} × 100%`,
    compute(g){
      if (qualityMethodType('moisture') === 'fourth'){
        return { x:[1,2].map(i => {
          const Ws = g('Ws', i), Vwater = g('Vwater', i);
          return (isFinite(Ws) && isFinite(Vwater) && Ws !== 0) ? Vwater / Ws * 100 : NaN;
        }) };
      }
      const x = [1,2].map(i => {
        const W0 = g('W0b', i), Ws = g('Ws', i), W1 = g('W1b', i);
        return (isFinite(W0) && isFinite(Ws) && isFinite(W1) && Ws !== 0)
          ? (W0 + Ws - W1) / Ws * 100 : NaN;
      });
      return { x };   // 汇总（修约→平均→偏差）统一交给 summarize()
    },
    subst(g, dp, he, gs, raw, rawGs){
      if (qualityMethodType('moisture') === 'fourth'){
        return [1,2].map(i => {
          const Ws = g('Ws', i), Vwater = g('Vwater', i);
          if (!isFinite(Ws) || !isFinite(Vwater) || Ws === 0) return '';
          return `X<sub>${i}</sub> = ${frac(raw('Vwater', i), raw('Ws', i))} × 100% = `
               + `<span class="sx">${fmt(Vwater/Ws*100, dp, he)}%</span>`;
        });
      }
      return [1,2].map(i => {
        const W0 = g('W0b', i), Ws = g('Ws', i), W1 = g('W1b', i);
        if (!isFinite(W0) || !isFinite(Ws) || !isFinite(W1) || Ws === 0) return '';
        return `X<sub>${i}</sub> = ${frac(`${raw('W0b', i)} + ${raw('Ws', i)} − ${raw('W1b', i)}`, raw('Ws', i))} × 100% = `
             + `<span class="sx">${fmt((W0+Ws-W1)/Ws*100, dp, he)}%</span>`;
      });
    },
    note: '计算取“恒重”后（第二次干燥，即 1 小时行）的称量值。药典规定连续两次干燥后称重差异应在 0.3&nbsp;mg 以下，本表在对应行自动提示恒重差值。'
  },

  /* ---------------- 3. 总灰分 ---------------- */
  {
    id: 'ash',
    tab: '总灰分',
    section: '【检查】总灰分',
    method: '照总灰分测定法（通则 2302）测定。',
    dp: { ind:2, mean:1 },
    rows: [
      { t:'in', k:'W0a', lab:'坩埚重 W<sub>0</sub>(g)', params:[
          {k:'t1', d:'500', u:'℃', w:'w40'}, {k:'h1', d:'3', u:'小时', w:'w40'} ] },
      { t:'in', k:'W0b', lab:'坩埚重 W<sub>0</sub>(g)', hz:'W0a', params:[
          {k:'t2', d:'500', u:'℃', w:'w40'}, {k:'h2', d:'1', u:'小时', w:'w40'} ] },
      { t:'in', k:'Ws',  lab:'称样量 W<sub>样</sub>（g）' },
      { t:'in', k:'W1a', lab:'坩埚+残渣重 W<sub>1</sub>(g)', params:[
          {k:'t3', d:'500', u:'℃', w:'w40'}, {k:'h3', d:'2', u:'小时', w:'w40'} ] },
      { t:'in', k:'W1b', lab:'坩埚+残渣重 W<sub>1</sub>(g)', hz:'W1a', params:[
          {k:'t4', d:'500', u:'℃', w:'w40'}, {k:'h4', d:'1', u:'小时', w:'w40'} ] },
      { t:'out',     k:'X',    lab:'总灰分 X（%）' },
      { t:'spanOut', k:'RD',   lab:'相对偏差(%)' },
      { t:'spanOut', k:'MEAN', lab:'平均值 <span style="text-decoration:overline">X</span>（%）' }
    ],
    formula: () => `X = ${frac('W<sub>1</sub> − W<sub>0</sub>', 'W<sub>样</sub>')} × 100%`,
    compute(g){
      const x = [1,2].map(i => {
        const W0 = g('W0b', i), Ws = g('Ws', i), W1 = g('W1b', i);
        return (isFinite(W0) && isFinite(Ws) && isFinite(W1) && Ws !== 0)
          ? (W1 - W0) / Ws * 100 : NaN;
      });
      return { x };   // 汇总（修约→平均→偏差）统一交给 summarize()
    },
    subst(g, dp, he, gs, raw){
      return [1,2].map(i => {
        const W0 = g('W0b', i), Ws = g('Ws', i), W1 = g('W1b', i);
        if (!isFinite(W0) || !isFinite(Ws) || !isFinite(W1) || Ws === 0) return '';
        return `X<sub>${i}</sub> = ${frac(`${raw('W1b', i)} − ${raw('W0b', i)}`, raw('Ws', i))} × 100% = `
             + `<span class="sx">${fmt((W1-W0)/Ws*100, dp, he)}%</span>`;
      });
    },
    note: '灼烧温度默认填 500℃，请按实际炉温修改。计算同样取恒重后（1 小时行）的称量值。'
  },

  /* ---------------- 4. 浸出物 ---------------- */
  {
    id: 'extract',
    tab: '浸出物',
    section: '【浸出物】',
    method: '照水溶性浸出物测定法（通则 2201）项下的冷浸法测定。',
    dp: { ind:2, mean:1 },
    rows: [
      { t:'spanIn', k:'Q',   lab:'水分（由水分项目得）（%）' },
      { t:'in', k:'W0a', lab:'蒸发皿 W<sub>0</sub>(g)', params:[
          {k:'t1', d:'105', u:'℃', w:'w40'}, {k:'h1', d:'5', u:'小时', w:'w40'} ] },
      { t:'in', k:'W0b', lab:'蒸发皿 W<sub>0</sub>(g)', hz:'W0a', params:[
          {k:'t2', d:'105', u:'℃', w:'w40'}, {k:'h2', d:'1', u:'小时', w:'w40'} ] },
      { t:'in', k:'Ws',  lab:'称样量 W<sub>样</sub>（g）' },
      { t:'in', k:'V',   lab:'溶剂体积 V（ml）' },
      { t:'in', k:'Vs',  lab:'取滤液体积 V<sub>样</sub>（ml）' },
      { t:'in', k:'W1',  lab:'蒸发皿+残渣 W<sub>1</sub>(g)', params:[
          {k:'t3', d:'105', u:'℃', w:'w40'}, {k:'h3', d:'2', u:'小时', w:'w40'} ] },
      { t:'out',     k:'X',    lab:'浸出物 X（%）' },
      { t:'spanOut', k:'RD',   lab:'相对偏差(%)' },
      { t:'spanOut', k:'MEAN', lab:'平均值 <span style="text-decoration:overline">X</span>（%）' }
    ],
    formula: () => `X = ${frac('(W<sub>1</sub> − W<sub>0</sub>) × V', 'W<sub>样</sub> × (1 − 水分) × V<sub>样</sub>')} × 100%`,
    compute(g, gs){
      const x = [1,2].map(i => {
        const Q = gs('Q', i);
        const W0 = g('W0b', i), Ws = g('Ws', i), W1 = g('W1', i), V = g('V', i), Vs = g('Vs', i);
        if (![W0, Ws, W1, V, Vs, Q].every(isFinite)) return NaN;
        const den = Ws * (1 - Q/100) * Vs;
        return den === 0 ? NaN : (W1 - W0) * V / den * 100;
      });
      return { x };   // 汇总（修约→平均→偏差）统一交给 summarize()
    },
    subst(g, dp, he, gs, raw, rawGs){
      return [1,2].map(i => {
        const Q = gs('Q', i);
        const W0 = g('W0b', i), Ws = g('Ws', i), W1 = g('W1', i), V = g('V', i), Vs = g('Vs', i);
        if (![W0, Ws, W1, V, Vs, Q].every(isFinite)) return '';
        const den = Ws * (1 - Q/100) * Vs;
        if (den === 0) return '';
        return `X<sub>${i}</sub> = ${frac(`(${raw('W1', i)} − ${raw('W0b', i)}) × ${raw('V', i)}`, `${raw('Ws', i)} × (1 − ${rawGs('Q', i)}%) × ${raw('Vs', i)}`)} × 100% = `
             + `<span class="sx">${fmt((W1-W0)*V/den*100, dp, he)}%</span>`;
      });
    },
    note: '“水分”按百分数填写（例：13.6 表示 13.6%），公式内部自动换算为小数参与 (1 − 水分) 的计算。'
  },

  /* ---------------- 5. 二氧化硫残留量 ---------------- */
  {
    id: 'sulfur',
    tab: '二氧化硫',
    section: '【检查】二氧化硫残留量',
    method: '照二氧化硫残留量测定法（通则2331）测定。',
    unit: 'mg/kg',
    dp: { ind:1, mean:0 },
    rows: [
      { t:'spanIn', k:'C', lab:'氢氧化钠滴定液浓度 C（mol/L）' },
      { t:'spanIn', k:'Vblank', lab:'空白消耗体积 V<sub>空</sub>（ml）' },
      { t:'spanIn', k:'VblankCorr', lab:'空白滴定管校正值 ΔV<sub>空</sub>（ml，可填正/负）' },
      { t:'spanOut', k:'VblankPrime', lab:'空白校正后体积 V′<sub>空</sub>（ml）' },
      { t:'in', k:'Ws', lab:'样重 M（g）' },
      { t:'in', k:'Vsample', lab:'供试品消耗体积 V<sub>样</sub>（ml）' },
      { t:'in', k:'VsampleCorr', lab:'供试品滴定管校正值 ΔV<sub>样</sub>（ml，可填正/负）' },
      { t:'out', k:'Vprime', lab:'供试品校正后体积 V′<sub>样</sub>（ml）' },
      { t:'out', k:'X', lab:'二氧化硫残留量 X（mg/kg）' },
      { t:'spanOut', k:'RD', lab:'相对偏差(%)' },
      { t:'spanOut', k:'MEAN', lab:'平均含量 <span style="text-decoration:overline">X</span>（mg/kg）' }
    ],
    formula: () => `X = ${frac('|V′<sub>样</sub> − V′<sub>空</sub>| × C × 0.032 × 10<sup>6</sup>', 'M')}（mg/kg）`,
    compute(g, gs){
      const Vblank = gs('Vblank');
      const VblankCorrRaw = gs('VblankCorr');
      const VblankCorr = isFinite(VblankCorrRaw) ? VblankCorrRaw : 0;
      const VblankPrime = isFinite(Vblank) ? Vblank + VblankCorr : NaN;
      const Vprime = [1,2].map(i => {
        const v = g('Vsample', i), corrRaw = g('VsampleCorr', i);
        const corr = isFinite(corrRaw) ? corrRaw : 0;
        return isFinite(v) ? v + corr : NaN;
      });
      const x = [1,2].map((i, index) => {
        const C = gs('C', i);
        const M = g('Ws', i), Vp = Vprime[index];
        if (![C, VblankPrime, Vp, M].every(isFinite) || M === 0) return NaN;
        return Math.abs(Vp - VblankPrime) * C * 0.032 * 1e6 / M;
      });
      return { x, outputs:{ VblankPrime, Vprime } };
    },
    subst(g, dp, he, gs, raw, rawGs){
      const Vblank = gs('Vblank');
      const VblankCorrRaw = gs('VblankCorr');
      const VblankCorr = isFinite(VblankCorrRaw) ? VblankCorrRaw : 0;
      const VblankPrime = isFinite(Vblank) ? Vblank + VblankCorr : NaN;
      return [1,2].map(i => {
        const C = gs('C', i);
        const M = g('Ws', i), V = g('Vsample', i), corrRaw = g('VsampleCorr', i);
        const corr = isFinite(corrRaw) ? corrRaw : 0;
        const Vp = isFinite(V) ? V + corr : NaN;
        if (![C, VblankPrime, Vp, M].every(isFinite) || M === 0) return '';
        const result = Math.abs(Vp - VblankPrime) * C * 0.032 * 1e6 / M;
        return `X<sub>${i}</sub> = ${frac(`|${plainNum(Vp)} − ${plainNum(VblankPrime)}| × ${rawGs('C', i)} × 0.032 × 10<sup>6</sup>`, raw('Ws', i))} = `
             + `<span class="sx">${fmt(result, dp, he)} mg/kg</span>`;
      });
    },
    note: '按检验记录公式计算：校正后体积 = 消耗体积 + 滴定管校正值；没有校正值可留空（按 0 计算），校正值为负数时请直接填写负号。空白体积用于两份平行样，并按实际标定的氢氧化钠滴定液浓度计算。'
  }
];

const MOISTURE_FOURTH_ROWS = [
  { t:'in', k:'Ws', lab:'称样量 W<sub>样</sub>（g）' },
  { t:'in', k:'Vwater', lab:'馏出水量 V<sub>水</sub>（ml）' },
  { t:'out', k:'X', lab:'水分 X（%）' },
  { t:'spanOut', k:'RD', lab:'相对偏差(%)' },
  { t:'spanOut', k:'MEAN', lab:'平均值 <span style="text-decoration:overline">X</span>（%）' }
];

function rowsForCalc(c){
  if (c.id === 'moisture' && qualityMethodType(c.id) === 'fourth'){
    return MOISTURE_FOURTH_ROWS;
  }
  return c.rows;
}

/* ---------------- 6. 含量测定（HPLC / GC）单独渲染 ---------------- */
function assayUnitScale(prefix = AP){
  return ({ '%':0.1, 'mg/g':1, 'g/kg':1, 'μg/g':1000, 'mg/kg':1000, 'g/g':0.001 })[assayUnit(prefix)] || 0.1;
}

function assayFormulaScale(prefix = AP){
  const unit = assayUnit(prefix);
  if (unit === '%') return { denominator:' × 1000', suffix:' × 100%' };
  if (unit === 'μg/g' || unit === 'mg/kg') return { denominator:'', suffix:' × 1000' };
  if (unit === 'g/g') return { denominator:' × 1000', suffix:'' };
  return { denominator:'', suffix:'' };
}

const ASSAY = {
  id: 'assay',
  tab: '含量测定',
  section: '【含量测定】',
  refShots: 5,   // 对照品连续进样针数
  smpShots: 2,   // 每份供试品进样针数
  formula(prefix = AP){
    const q = dryBasisOf(prefix) ? ' × (1 − Q)' : '';
    const scale = assayFormulaScale(prefix);
    if (assayMode(prefix) === 'internal'){
      return `f = ${frac(
        '<span style="text-decoration:overline">A</span><sub>内</sub> × C<sub>对</sub>',
        '<span style="text-decoration:overline">A</span><sub>对</sub> × C<sub>内</sub>')}
      　　X = ${frac(
        'f × <span style="text-decoration:overline">A</span><sub>样</sub> × C<sub>内</sub> × V',
        '<span style="text-decoration:overline">A</span><sub>样内</sub> × W<sub>样</sub>' + q + scale.denominator)}${scale.suffix}`;
    }
    return `X = ${frac(
      '<span style="text-decoration:overline">A</span> × C<sub>对</sub> × f<sub>样</sub>',
      '<span style="text-decoration:overline">A</span><sub>对</sub> × W<sub>样</sub>' + q + scale.denominator)}${scale.suffix}`;
  }
};

/* ---------------------------------------------------------------- 状态 */

const LS_KEY = 'tcm-lab-calc-v2';
let store = {};
let curTab = 'impurity';
let projectResetting = false;

function load(){
  try{
    const raw = localStorage.getItem(LS_KEY);
    if (raw) store = JSON.parse(raw).store || {};
    const template = ASSAY_TEMPLATES.find(t=>t.id===store['assay.template']);
    if (template?.originalName && store['assay.name']===template.originalName) store['assay.name']=template.name;
    if (template?.originalDry!==undefined && store['assay.dryBasis']===(template.originalDry?'1':'0')) store['assay.dryBasis']=template.dry?'1':'0';
  }catch(e){ /* 忽略损坏的本地数据 */ }
}
function save(){
  const water = window.MoistureLink?.snapshot(store) ?? store;
  const saved = window.ReferenceLink?.snapshot(water) ?? water;
  if (window.LedgerLink?.active()) return window.LedgerLink.autosave(saved);
  try{
    localStorage.setItem(LS_KEY, JSON.stringify({ store: saved }));
  }catch(e){ /* 隐私模式下 localStorage 可能不可用 */ }
}

const get  = k => (store[k] === undefined ? '' : store[k]);
const getN = k => num(store[k]);
/** 源数据的显示文本：计算过程保留检验人员在表格中录入的小数位。 */
function sourceText(key, fallback = NaN){
  const raw = store[key];
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') return String(raw).trim();
  return isFinite(fallback) ? plainNum(fallback) : '';
}
const set  = (k, v) => { store[k] = v; };

/** 药典修约规则固定为四舍六入五成双 */
const useHE = () => true;

/** 字符串里小数点后的位数；"3"→0，"3.0"→1，"0.050"→3 */
function decimalsOf(s){
  const m = /^\s*-?\d*\.(\d+)\s*$/.exec(String(s || ''));
  return m ? m[1].length : 0;
}

/**
 * 解析修约位数：用户手改 › 由限度推导 › 项目通用默认。
 *
 * 平均值一律修约到与标准限度相同的位数 —— 这是从原始记录反推出来的规律，
 * 也解释了同一个"杂质"项为什么会有两种写法：限度写"不得过 3%"（整数位）
 * 报告 1%，写"不得过 3.0%"（一位小数）报告 1.1%。所以限度栏一填，
 * 平均值的位数就定了，不需要再按品种维护一张表。
 * 单值的位数与限度无关（杂质无论限度几位都只报一位），故仍取各项默认值。
 */
function calcDp(c, which){
  const k = store[`${c.id}.dp.${which}`];
  if (k !== undefined && k !== '') return parseInt(k, 10);
  if (c.id === 'moisture' || which === 'rd') return 1;
  if (which === 'mean'){
    const lim = store[`${c.id}.limval`];
    if (lim !== undefined && String(lim).trim() !== '') return decimalsOf(lim);
  }
  return c.dp[which];
}

/**
 * 含量测定的修约位数：
 *   平均含量 = 标准规定位数      （如限度 0.15% → 0.31%）
 *   含量 X   = 标准规定位数 + 1  （如限度 0.15% → 0.310%）
 *   相对偏差 = 默认一位小数（可手动覆盖）
 * which: 'mean' | 'ind' | 'rd'
 */
function assayDp(which, prefix = AP){
  const own = store[prefix + 'dp.' + which];
  if (own !== undefined && own !== '') return parseInt(own, 10);
  if (which === 'rd') return 1;

  // 平均值位数：用户手改过就用手改的，否则取标准规定的小数位
  const mOwn = store[prefix + 'dp.mean'];
  let meanDp;
  if (mOwn !== undefined && mOwn !== ''){
    meanDp = parseInt(mOwn, 10);
  } else {
    const lim = store[prefix + 'limval'];
    meanDp = (lim !== undefined && String(lim).trim() !== '')
      ? decimalsOf(lim) : ASSAY_FALLBACK_MEAN_DP;
  }

  if (which === 'mean') return meanDp;
  if (which === 'ind')  return meanDp + 1;
  return Math.max(0, meanDp - 1);          // rd
}

/* ---------------------------------------------------------------- 渲染片段 */

function inputCell(name, ph){
  return `<input class="cell" type="text" inputmode="decimal" autocomplete="off"
            data-k="${esc(name)}" value="${esc(get(name))}" placeholder="${ph ? esc(ph) : ''}">`;
}
function inlineInput(name, def, cls){
  const v = store[name] !== undefined ? store[name] : (def || '');
  return `<input class="inline ${cls || ''}" type="text" autocomplete="off"
            data-k="${esc(name)}" value="${esc(v)}">`;
}
function outCell(id, extraClass = ''){
  return `<div class="out empty${extraClass ? ` ${extraClass}` : ''}" id="${esc(id)}">—</div>`;
}

function preciseGcLayout(tpl){
  if (!tpl || tpl.tech !== 'gc') return null;
  const layout = GC_WORD_TABLE_LAYOUTS[tpl.id];
  if (!layout) throw new Error(`气相模板 ${tpl.id} 缺少Word精确布局`);
  return layout;
}

function assayBindingField(field, prefix = AP){
  const name = String(field || '');
  if (name.startsWith(AP)) return prefix + name.slice(AP.length);
  return prefix + name;
}

function gcWordTableView(layout, tableRole){
  const table = tableRole === 'reference' ? layout.referenceTable : layout.sampleTable;
  const cellIds = new Set(table.cells.map(cell => cell.id));
  const visibleGeometry = GC_WORD_TABLE_VISIBLE_GEOMETRY?.[layout.templateId]?.[tableRole];
  if (!visibleGeometry) throw new Error(`气相模板 ${layout.templateId} 缺少Word可见几何`);
  return {
    ...table,
    ...visibleGeometry,
    bindings: layout.bindings.filter(binding => cellIds.has(binding.cellId))
  };
}

/** 标准固定参数：数值由标准或原检验记录确定，不需要检验人员修改或填写，按固定文字显示。 */
function assayStandardFixedValue(tpl, key){
  if (!tpl || tpl.tech !== 'gc' || typeof GcPubiaoDefaults === 'undefined') return null;
  const entry = GcPubiaoDefaults.entries[tpl.id];
  if (!entry || !Object.hasOwn(entry.values, key)) return null;
  return String(entry.values[key]);
}

function assayWordInput(binding, tpl){
  const key = assayBindingField(binding.field);
  const fixedText = { 'assay.refDrying': '——', 'assay.refSource': '中检院' };
  if (Object.hasOwn(fixedText, key)) {
    return `<span class="word-fixed-text" data-fixed-field="${esc(key)}">${esc(fixedText[key])}</span>`;
  }
  const standard = assayStandardFixedValue(tpl, key);
  if (standard !== null) {
    return `<span class="word-fixed-text word-standard-value" data-fixed-field="${esc(key)}">${esc(standard)}</span>`;
  }
  const value = get(key);
  const inputMode = binding.inputMode === 'decimal' ? ' inputmode="decimal"' : '';
  const input = `<input class="cell word-cell-input" type="text"${inputMode} autocomplete="off"
    data-k="${esc(key)}" value="${esc(value)}" aria-label="${esc(binding.sourceLabel || key)}">`;
  // 原记录的水分 Q、对照品纯度标签没有把百分号放在数值后，按用户填写的数值后显示单位。
  const percentField = /(?:^|\.)(?:Q|refPurity)(?:\.|$)/.test(key);
  const sourceLabel = String(binding.sourceLabel || '').replace(/\s+/gu, '');
  const percentMissing = !sourceLabel || !/[％%]/u.test(sourceLabel);
  return percentField && percentMissing
    ? `<span class="word-cell-number-with-unit word-cell-percent-value">${input}<span class="word-cell-unit">%</span></span>`
    : input;
}

function assayWordOutput(binding){
  // 精确 GC 表复刻 Word 原始记录：尚无计算值时是留白，不是通用表的破折号。
  return `<div class="out empty word-cell-output" id="${esc(assayBindingField(binding.field))}"></div>`;
}

function renderAssayWordTable(tpl, tableRole){
  const adapters = { input: binding => assayWordInput(binding, tpl), output: assayWordOutput };
  if (tpl.tech === 'hplc') return window.HplcRecordTables.render(tpl, tableRole, adapters);
  const layout = preciseGcLayout(tpl);
  return GcWordTableRenderer.render(gcWordTableView(layout, tableRole), adapters);
}

function renderAssayReferenceTable(tpl){
  return renderAssayWordTable(tpl, 'reference');
}

function renderAssaySampleTable(tpl){
  return renderAssayWordTable(tpl, 'sample');
}

function assayShotFields(layout, stem, fallbackCount, prefix = AP){
  if (!layout){
    return Array.from({length: fallbackCount}, (_, index) => `${prefix}${stem}.${index}`);
  }
  const fieldPrefix = `${prefix}${stem}.`;
  return layout.bindings
    .filter(binding => binding.role === 'input' && assayBindingField(binding.field, prefix).startsWith(fieldPrefix))
    .map(binding => assayBindingField(binding.field, prefix))
    .sort((left, right) => Number(left.slice(fieldPrefix.length)) - Number(right.slice(fieldPrefix.length)));
}

/** 结果与计算表 */
function renderTable(c){
  const rows = rowsForCalc(c).map(r => {
    let lab = r.lab;
    if (r.params){
      lab += '（' + r.params.map(pm =>
        inlineInput(c.id + '.' + pm.k, pm.d, pm.w) + pm.u
      ).join('；') + '）';
    }
    if (r.t === 'in'){
      return `<tr><th class="rowlab">${lab}</th>
        <td>${inputCell(c.id + '.' + r.k + '.1')}${r.hz ? `<span class="hz" id="${c.id}.hz.${r.k}.1"></span>` : ''}</td>
        <td>${inputCell(c.id + '.' + r.k + '.2')}${r.hz ? `<span class="hz" id="${c.id}.hz.${r.k}.2"></span>` : ''}</td></tr>`;
    }
    if (r.t === 'out'){
      return `<tr><th class="rowlab">${lab}</th>
        <td>${outCell(c.id + '.out.' + r.k + '.1')}</td>
        <td>${outCell(c.id + '.out.' + r.k + '.2')}</td></tr>`;
    }
    if (r.t === 'spanIn'){
      return `<tr><th class="rowlab">${lab}</th>
        <td class="spanall" colspan="2">${inputCell(c.id + '.' + r.k)}</td></tr>`;
    }
    // spanOut
    return `<tr><th class="rowlab">${lab}</th>
      <td class="spanall" colspan="2">${outCell(c.id + '.out.' + r.k)}</td></tr>`;
  }).join('');

  return `<div class="tscroll"><table class="form">
    <tr><th class="rowlab" style="width:38%">样品编号</th><th style="width:31%">1</th><th style="width:31%">2</th></tr>
    ${rows}
  </table></div>`;
}

/** 修约位数选择器 */
function renderDp(c){
  const sel = k => {
    const v = calcDp(c, k);
    let o = '';
    for (let i = 0; i <= 4; i++) o += `<option value="${i}"${v === i ? ' selected' : ''}>${i}</option>`;
    return `<select class="dpsel" data-k="${c.id}.dp.${k}">${o}</select>`;
  };
  return `<div class="analyte-bar">
    <span>修约位数：单值 ${sel('ind')} 位小数，平均值 ${sel('mean')} 位小数</span>
  </div>`;
}

function renderQualityPicker(c){
  const tpl = qualityTemplateForCalc(c.id);
  const templates = qualityTemplatesFor(c.id);
  const products = qualityProductsFor(c.id);
  const selectedProduct = tpl
    ? (tpl.baseProduct || tpl.product)
    : get(`${c.id}.selectedProduct`);
  const productTemplates = selectedProduct
    ? templates
      .filter(t => (t.baseProduct || t.product) === selectedProduct)
      .sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label, 'zh-CN') : (a.kind === '原料' ? -1 : 1)))
    : [];
  const rawCount = templates.filter(t => t.kind === '原料').length;
  const finishedCount = templates.length - rawCount;
  const selectedRaw = productTemplates.filter(t => t.kind === '原料').length;
  const selectedFinished = productTemplates.length - selectedRaw;
  const otherRawItems = selectedProduct && !selectedRaw
    ? ['impurity', 'moisture', 'ash', 'extract', 'sulfur']
      .filter(item => item !== c.id)
      .filter(item => qualityTemplatesFor(item).some(t =>
        t.kind === '原料' && (t.baseProduct || t.product) === selectedProduct))
    : [];
  const itemNames = { impurity:'杂质', moisture:'水分', ash:'总灰分', extract:'浸出物', sulfur:'二氧化硫' };
  return `
    <div class="quality-picker no-print" data-quality-picker="${c.id}">
      <div class="quality-picker-title">
        <b>第一步：选择品名</b>
        <span>${products.length} 个品名，共 ${templates.length} 条模板（原料 ${rawCount}，成品 ${finishedCount}）</span>
      </div>
      ${selectedProduct ? `
        <div class="quality-product-selected">
          已选品名：<b>${esc(selectedProduct)}</b>
          <button type="button" data-change-quality-product="${c.id}">更换品名</button>
        </div>` : `
        <div class="quality-search-row">
          <input class="quality-search" type="search" data-quality-search="${c.id}"
            placeholder="输入品名，例如：薄荷、黄芪、酒黄精" autocomplete="off">
        </div>`}
      <div class="quality-results" data-quality-results="${c.id}" hidden></div>

      <div class="quality-step-two${selectedProduct ? '' : ' disabled'}">
        <div class="quality-step-title"><b>第二步：选择对应模板</b>
          ${selectedProduct ? `<span>找到 ${productTemplates.length} 条：原料 ${selectedRaw}，成品 ${selectedFinished}</span>` : '<span>请先选择品名</span>'}
        </div>
        ${selectedProduct ? `
          ${otherRawItems.length
            ? `<div class="quality-cross-hint">该品名在本项目没有原料模板；原料记录可在“${otherRawItems.map(item => itemNames[item]).join('、')}”项目中找到。</div>`
            : ''}
          <div class="quality-template-options">
            ${productTemplates.map(t => `
              <button type="button" class="quality-template-option${tpl && tpl.id === t.id ? ' selected' : ''}"
                data-quality-template="${t.id}">
                <span>${esc(t.label)}${window.QUANTITATIVE_RECORD_LAYOUTS?.templates[t.id]?.status !== 'mapped' ? '（表格待核对）' : ''}${tpl && tpl.id === t.id ? ' ✓' : ''}</span>
                <small>${esc(t.standardText)}</small>
              </button>`).join('')}
          </div>` : ''}
      </div>
      <div class="quality-selected">
        ${tpl ? `当前模板：<b>${esc(tpl.label)}</b>`
          : selectedProduct ? '尚未套用模板。' : '当前：<b>自定义</b>（手工填写标准限度）'}
        ${tpl ? `<button type="button" data-clear-quality-template="${c.id}">取消模板</button>` : ''}
      </div>
    </div>`;
}

/** 标准规定 + 符合性判定 */
function renderVerdict(c){
  const tpl = qualityTemplateForCalc(c.id);
  return `
  <div class="verdict">
    ${tpl
      ? `<div class="standard-quote"><b>标准规定：</b>${esc(qualityStandardText(tpl))}</div>
         <div class="sec-num">判定限度：`
      : `<div class="sec-num">标准规定：`}
      <span class="limit-edit">
        <select data-k="${c.id}.limop" class="dpsel">
          <option value="le">不得过</option>
          <option value="ge">不得少于</option>
        </select>
          ${inlineInput(c.id + '.limval', '', 'w120')} ${esc(c.unit || '%')}
      </span>
      <span class="judge none" id="${c.id}.judge">待计算</span>
    </div>
  </div>`;
}

function identificationTemplateSummary(template){
  if (template.methodOnly) return template.basis || template.blocks.map(block => block.title).join('、');
  const lines = (template.blocks || []).flatMap(block => block.lines || []);
  return lines[0] || (template.blocks && template.blocks[0] && template.blocks[0].title) || '鉴别记录模板';
}

function identificationChoiceCounts(choices){
  const raw = choices.filter(item => item.kind === '原料').length;
  const methods = choices.filter(item => item.methodOnly).length;
  const finished = choices.length - raw - methods;
  return `原料 ${raw}，成品记录 ${finished}${methods ? `，成品方法 ${methods}` : ''}`;
}

function renderIdentificationPicker(project){
  const template = identificationTemplateForProject(project.id);
  const templates = identificationTemplatesFor(project.id);
  const products = identificationProductsFor(project.id);
  const selectedProduct = template
    ? (template.baseProduct || template.product)
    : get(`${project.id}.selectedProduct`);
  const productTemplates = selectedProduct
    ? templates
      .filter(item => (item.baseProduct || item.product) === selectedProduct)
      .sort((a, b) => (a.kind === b.kind
        ? a.label.localeCompare(b.label, 'zh-CN')
        : (a.kind === '原料' ? -1 : 1)))
    : [];
  return `
    <div class="quality-picker no-print" data-identification-picker="${project.id}">
      <div class="quality-picker-title">
        <b>第一步：选择品名</b>
        <span>${products.length} 个品名，共 ${templates.length} 条（${identificationChoiceCounts(templates)}）</span>
      </div>
      ${selectedProduct ? `
        <div class="quality-product-selected">
          已选品名：<b>${esc(selectedProduct)}</b>
          <button type="button" data-change-identification-product="${project.id}">更换品名</button>
        </div>` : `
        <div class="quality-search-row">
          <input class="quality-search" type="search" data-identification-search="${project.id}"
            placeholder="输入品名、炮制名或地区标准" autocomplete="off">
        </div>`}
      <div class="quality-results" data-identification-results="${project.id}" hidden></div>

      <div class="quality-step-two${selectedProduct ? '' : ' disabled'}">
        <div class="quality-step-title"><b>第二步：选择记录或方法</b>
          ${selectedProduct
            ? `<span>找到 ${productTemplates.length} 条（${identificationChoiceCounts(productTemplates)}）</span>`
            : '<span>请先选择品名</span>'}
        </div>
        ${selectedProduct ? `<div class="quality-template-options">
          ${productTemplates.map(item => `
            <button type="button" class="quality-template-option${template && template.id === item.id ? ' selected' : ''}"
              data-identification-template="${item.id}">
              <span>${esc(item.label)}${template && template.id === item.id ? ' ✓' : ''}</span>
              <small>${esc(identificationTemplateSummary(item))}</small>
            </button>`).join('')}
        </div>` : ''}
      </div>
      <div class="quality-selected">
        ${template ? `当前模板：<b>${esc(template.label)}</b>`
          : selectedProduct ? '尚未套用模板。' : '请先搜索并选择品名。'}
        ${template ? `<button type="button" data-clear-identification-template="${project.id}">取消模板</button>` : ''}
      </div>
    </div>`;
}

function renderIdentificationBlocks(template){
  return (template.blocks || []).map(block => `
    <section class="identification-block">
      ${block.title ? `<h3>${esc(block.title)}</h3>` : ''}
      <div class="identification-lines">${(block.lines || []).map(line => `<p>${esc(line)}</p>`).join('')}</div>
    </section>`).join('');
}

function renderPhysicochemicalMethod(method){
  const href = `理化文档/成品/${encodeURIComponent(method.sourceFile)}`;
  return `<div class="identification-content" data-physicochemical-method="${esc(method.code)}">
    <p>物料编码 ${esc(method.code)}${method.basis ? `　执行依据 ${esc(method.basis)}` : ''}</p>
    ${renderIdentificationBlocks(method)}
    ${method.notices.map(notice => `<p class="note">${esc(notice)}</p>`).join('')}
    <p><a href="${esc(href)}" download>下载方法 Word</a></p>
  </div>`;
}

function renderIdentificationRecord(project){
  const extra = project.extraFields.map(([key, label]) => `
    <label><span>${label}</span>
      <input type="text" autocomplete="off" data-k="${project.id}.${key}"
        value="${esc(get(`${project.id}.${key}`))}">
    </label>`).join('');
  return `
    <div class="identification-record">
      <h3>检验记录</h3>
      <div class="identification-fields">
        <label><span>样品编号</span>
          <input type="text" autocomplete="off" data-k="${project.id}.sampleNo"
            value="${esc(get(`${project.id}.sampleNo`))}">
        </label>
        ${extra}
      </div>
      <label class="identification-result"><span>${project.resultLabel}</span>
        <textarea rows="5" data-k="${project.id}.result">${esc(get(`${project.id}.result`))}</textarea>
      </label>
      <label class="identification-conclusion"><span>结论</span>
        <select data-k="${project.id}.conclusion">
          <option value="">待判定</option>
          <option value="符合规定">符合规定</option>
          <option value="不符合规定">不符合规定</option>
        </select>
      </label>
    </div>`;
}

function renderIdentificationSheet(project){
  const template = identificationTemplateForProject(project.id);
  const relatedMethod = template && physicochemicalMethodByRecord.get(template.id);
  return `
    <section class="sheet" data-sheet="${project.id}">
      <div class="sheet-heading">
        <h2 class="sec">${project.section}</h2>
        ${template?.methodOnly ? '' : `<button type="button" class="initialize-button no-print"
          data-initialize-project="${project.id}" title="清空当前项目的可填数据，保留已选品种模板">初始化</button>`}
      </div>
      ${renderIdentificationPicker(project)}
      ${template?.methodOnly ? renderPhysicochemicalMethod(template) : template ? `
        ${project.id === 'physicochemical'
          ? PhysicochemicalStandards.render(template, get('physicochemical.previewScale'))
          : `<div class="identification-content">${renderIdentificationBlocks(template)}</div>`}
        ${relatedMethod ? `<details class="physicochemical-method-reference no-print">
          <summary>查看对应成品理化方法</summary>
          ${renderPhysicochemicalMethod(relatedMethod)}
        </details>` : ''}
        <details class="identification-batch-notes no-print"${get(`${project.id}.result`) || get(`${project.id}.sampleNo`) ? ' open' : ''}>
          <summary>本批检验记录（选填）</summary>
          ${renderIdentificationRecord(project)}
        </details>
        <div class="note">模板原文来自 ${esc(template.sourceFile)}。原料、成品及不同炮制/地区记录分别保存，不共用鉴别内容。</div>`
        : '<div class="identification-empty">选择检验记录可查看横线上的标准答案。选择成品方法可查看步骤和下载 Word。</div>'}
    </section>`;
}

/* ---------------------------------------------------------------- 渲染整页 */

function renderSheet(c){
  const tpl = qualityTemplateForCalc(c.id);
  return `
  <section class="sheet" data-sheet="${c.id}">
    <div class="sheet-heading">
      <h2 class="sec">${c.section}</h2>
      <button type="button" class="initialize-button no-print"
        data-initialize-project="${c.id}" title="清空当前项目的检验录入值，保留已选品种模板">初始化</button>
    </div>
    ${renderQualityPicker(c)}
    ${tpl ? `
    <div class="method">${esc(tpl.method)}</div>
    ${window.QuantitativeRecordTables.render(tpl, get)}
    ${renderDp(c)}
    <div class="formula-wrap">
      <div class="formula">${c.formula()}</div>
      <div class="subst" id="${c.id}.subst"></div>
    </div>
    ${renderVerdict(c)}
    <div class="note">当前模板：${esc(tpl.label)}；标准原文及法定判定限度来自 ${esc(tpl.sourceFile)}。原料、成品及不同炮制/地区记录分别保存，不共用标准。</div>`
      : `<div class="record-empty">请先选择品名和原料/成品模板；选定后显示该品种原记录中需要填写或计算的表格。</div>`}
  </section>`;
}

/** 含量测定页 */
function renderAssayPicker(tech, tpl){
  const templates = assayTemplatesForTech(tech);
  const selectedProduct = tpl ? tpl.product : get(AP + 'selectedProduct');
  const productTemplates = selectedProduct
    ? templates
      .filter(template => template.product === selectedProduct)
      .sort((a, b) =>
        (a.kind === b.kind ? templateChoiceLabel(a).localeCompare(templateChoiceLabel(b), 'zh-CN')
          : (a.kind === '原料' ? -1 : 1)))
    : [];
  const products = [...new Set(templates.map(template => template.product))]
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const recordGroups = [];
  productTemplates.forEach(template => {
    let group = recordGroups.find(item => item.recordKey === template.recordKey);
    if (!group){
      group = { recordKey: template.recordKey, templates: [] };
      recordGroups.push(group);
    }
    group.templates.push(template);
  });
  const recordCount = new Set(templates.map(template => template.recordKey)).size;
  const rawCount = new Set(templates.filter(t => t.kind === '原料').map(t => t.recordKey)).size;
  const finishedCount = recordCount - rawCount;
  return `
    <div class="quality-picker assay-picker no-print" data-assay-picker>
      <div class="quality-picker-title">
        <b>第一步：选择${tech === 'gc' ? '气相' : '液相'}品名</b>
        <span>${products.length} 个品名，共 ${recordCount} 条记录（原料 ${rawCount}，成品 ${finishedCount}）</span>
      </div>
      ${selectedProduct ? `
        <div class="quality-product-selected">
          已选品名：<b>${esc(selectedProduct)}</b>
          <button type="button" data-change-assay-product>更换品名</button>
        </div>` : `
        <div class="quality-search-row">
          <input type="search" class="quality-search" data-assay-filter autocomplete="off"
            aria-label="筛选色谱品名" placeholder="输入品名筛选，回车选定">
          <select class="quality-search" data-assay-search
            aria-label="选择${tech === 'gc' ? '气相' : '液相'}品名">
            <option value="">请选择品名（共 ${products.length} 个）</option>
            ${products.map(product => `<option value="${esc(product)}">${esc(product)}</option>`).join('')}
          </select>
        </div>`}
      <div class="quality-step-two${selectedProduct ? '' : ' disabled'}">
        <div class="quality-step-title"><b>第二步：选择原料/成品记录</b>
          ${selectedProduct ? `<span>找到 ${recordGroups.length} 条记录、${productTemplates.length} 个待测成分</span>` : '<span>请先选择品名</span>'}
        </div>
        ${selectedProduct ? `<div class="quality-template-options">
          ${recordGroups.map(group => {
            const selected = tpl && group.templates.some(template => template.id === tpl.id);
            const primary = selected ? group.templates.find(template => template.id === tpl.id) : group.templates[0];
            const ids = group.templates.map(template => template.id).join(' ');
            const names = [...new Set(group.templates.map(template => template.name))]
              .sort((left, right) => left.localeCompare(right, 'zh-CN'));
            const label = `${primary.product}（${primary.recordLabel}）—${names.join('、')}`;
            const standard = [...new Set(group.templates.map(template => template.standardText).filter(Boolean))].join('；');
            const review = group.templates.some(template => template.tech === 'hplc'
              && window.HPLC_RECORD_LAYOUTS?.templates[template.id]?.status !== 'mapped');
            return `
              <button type="button" class="quality-template-option${selected ? ' selected' : ''}"
                data-assay-template-button="${primary.id}" data-assay-template-ids="${esc(ids)}"
                data-assay-record-group="${esc(group.recordKey)}">
                <span>${esc(label)}${review ? '（表格待核对）' : ''}${selected ? ' ✓' : ''}</span>
                <small>${esc(standard)}${group.templates.length > 1 ? '（同一记录的多个成分将在本页分别计算）' : ''}</small>
              </button>`;
          }).join('')}
        </div>` : ''}
      </div>
      <div class="assay-custom-row">
        <span>自定义：</span>
        <input class="product-combo" type="text" data-assay-product
          value="${tpl ? '' : esc(get(AP + 'productName'))}" placeholder="输入自定义品种" autocomplete="off">
        <button type="button" class="apply-product" data-apply-assay-product>套用自定义</button>
      </div>
    </div>`;
}

function renderAssayScoped(tpl, prefix){
  const originalStore = store;
  const scopedStore = {};
  Object.entries(originalStore).forEach(([key, value]) => {
    if (prefix === AP || !key.startsWith(AP)) scopedStore[key] = value;
  });
  Object.keys(originalStore).forEach(key => {
    if (key.startsWith(prefix)) scopedStore[AP + key.slice(prefix.length)] = originalStore[key];
  });
  try {
    store = scopedStore;
    setAssayTemplateDefaults(AP, tpl);
    const html = renderAssaySheet({ forceSingle: true });
    return prefix === AP ? html : html.replaceAll(AP, prefix);
  } finally {
    store = originalStore;
  }
}

function renderAssayComponentOnly(html, prefix, template){
  const holder = document.createElement('div');
  holder.innerHTML = html.trim();
  const section = holder.firstElementChild;
  section.classList.remove('sheet');
  section.classList.add('assay-component');
  section.removeAttribute('data-sheet');
  section.querySelector('.sheet-heading')?.remove();
  section.querySelector('.method')?.remove();
  section.querySelector('[data-assay-picker]')?.remove();
  section.querySelector('.assay-system-controls')?.remove();
  [...section.querySelectorAll('.analyte-bar')]
    .find(item => item.querySelector(`[data-k="${prefix}tech"]`))?.remove();
  section.insertAdjacentHTML('afterbegin', `<div class="assay-component-title">待测成分：${esc(template.name)}</div>`);
  return section;
}

function renderGroupedAssaySheet(group){
  ensureAssayGroupState(group);
  const baseHolder = document.createElement('div');
  baseHolder.innerHTML = renderAssayScoped(group[0], AP).trim();
  const base = baseHolder.firstElementChild;
  group.slice(1).forEach((template, index) => {
    const prefix = assayPrefixFor(index + 1, template);
    const extra = renderAssayComponentOnly(renderAssayScoped(template, prefix), prefix, template);
    base.append(extra);
  });
  return base.outerHTML;
}

function renderAssaySheet(options = {}){
  const forceSingle = Boolean(options.forceSingle);
  if (!forceSingle){
    const group = assayGroupFromStore();
    if (group.length > 1) return renderGroupedAssaySheet(group);
  }
  const pre = AP;
  const tpl = assayTemplate(get(pre + 'template'));
  const mode = assayMode();
  const dry = dryBasisOf();
  const unit = assayUnit();

  const peaks = (key, count) => Array.from({length: count}, (_, i) =>
    `<input type="text" inputmode="decimal" autocomplete="off" data-k="${pre}${key}.${i}"
       value="${esc(get(`${pre}${key}.${i}`))}" placeholder="第${i+1}针">`).join('');
  const refPeaks = key => peaks(key, ASSAY.refShots);
  const smpPeaks = (key, s) => peaks(`${key}.${s}`, ASSAY.smpShots);

  const ii = (k, def, cls) => inlineInput(pre + k, def, cls);
  const ic = k => `<input class="cell" type="text" inputmode="decimal" autocomplete="off"
                      data-k="${esc(pre + k)}" value="${esc(get(pre + k))}">`;

  const dpSel = k => {
    const v = assayDp(k);
    let o = '';
    for (let i = 0; i <= 5; i++) o += `<option value="${i}"${v === i ? ' selected' : ''}>${i}</option>`;
    return `<select class="dpsel" data-k="${pre}dp.${k}">${o}</select>`;
  };

  const tech = techOf();
  const T = TECH[tech] || TECH.hplc;
  const platesDef = platesDefault();
  const productPicker = renderAssayPicker(tech, tpl);
  const techSel = `<select class="dpsel" data-k="${pre}tech">` +
    Object.keys(TECH).map(k =>
      `<option value="${k}"${k === tech ? ' selected' : ''}>${TECH[k].label}（通则 ${TECH[k].gz}）</option>`
    ).join('') + `</select>`;
  const modeSel = `<select class="dpsel" data-k="${pre}mode">
      <option value="external"${mode === 'external' ? ' selected' : ''}>外标法</option>
      <option value="internal"${mode === 'internal' ? ' selected' : ''}>内标法</option>
    </select>`;

  const preciseLayout = tpl && tpl.tech === 'gc' && mode === tpl.mode
    ? preciseGcLayout(tpl) : tpl && tpl.tech === 'hplc' && mode === tpl.mode
      ? window.HplcRecordTables?.layout(tpl) : null;
  const hplcPending = tpl?.tech === 'hplc' && mode === tpl.mode && !preciseLayout;

  // 未选择品种（成分模板或自定义品种）时不渲染任何数据表，避免出现空白的通用表。
  if (!tpl && !String(get(pre + 'productName') || '').trim()) {
    return `
    <section class="sheet" data-sheet="assay">
      <div class="sheet-heading">
        <h2 class="sec">【含量测定】</h2>
        <button type="button" class="initialize-button no-print"
          data-initialize-project="assay" title="清空当前项目的检验录入值，保留已选品种模板">初始化</button>
      </div>
      <div class="analyte-bar no-print">
        <span>方法：</span>${techSel}${modeSel}
        <label class="tb-chk" style="color:#333">
          <input type="checkbox" data-k="${pre}dryBasis" ${dry ? 'checked' : ''}>
          按干燥品计算
        </label>
      </div>
      ${productPicker}
      <div class="record-empty">请先选择品名和成分模板（或套用自定义品种）；选定后显示该品种原记录中需要填写或计算的表格。</div>
    </section>`;
  }

  const legacyRefRows = mode === 'internal' ? `
      <tr><th class="rowlab" style="width:38%">内标物名称</th>
          <td colspan="2"><input class="inline w180" type="text" autocomplete="off"
            data-k="${pre}internalName" value="${esc(get(pre + 'internalName'))}" placeholder="内标物名称"></td></tr>
      <tr><th class="rowlab">内标物浓度 C<sub>内</sub>（mg/ml）</th><td colspan="2">${ic('Cis')}</td></tr>
      <tr><th class="rowlab">对照品浓度 C<sub>对</sub>（mg/ml）</th><td colspan="2">${ic('Cref')}</td></tr>
      <tr><th class="rowlab">纯度 S（%）</th><td colspan="2">${ic('refPurity')}</td></tr>
      <tr><th class="rowlab">内标物峰面积 A<sub>内</sub></th>
          <td colspan="2"><div class="peaks">${refPeaks('refIS')}</div></td></tr>
      <tr><th class="rowlab">内标物平均峰面积 <span style="text-decoration:overline">A</span><sub>内</sub></th>
          <td colspan="2">${outCell('assay.out.ISref')}</td></tr>
      <tr><th class="rowlab">对照品峰面积 A<sub>对</sub></th>
          <td colspan="2"><div class="peaks">${refPeaks('refA')}</div></td></tr>
      <tr><th class="rowlab">对照品平均峰面积 <span style="text-decoration:overline">A</span><sub>对</sub></th>
          <td colspan="2">${outCell('assay.out.Aref')}</td></tr>
      <tr><th class="rowlab">校正因子 f</th><td colspan="2">${outCell('assay.out.factor')}</td></tr>`
    : `
      <tr><th class="rowlab" style="width:38%">对照品浓度 C<sub>对</sub>（mg/ml）</th>
          <td colspan="2">${ic('Cref')}</td></tr>
      <tr><th class="rowlab">纯度 S（%）</th><td colspan="2">${ic('refPurity')}</td></tr>
      <tr><th class="rowlab">对照品峰面积 A<sub>对</sub></th>
          <td colspan="2"><div class="peaks">${refPeaks('refA')}</div></td></tr>
      <tr><th class="rowlab">对照品平均峰面积 <span style="text-decoration:overline">A</span><sub>对</sub></th>
          <td colspan="2">${outCell('assay.out.Aref')}</td></tr>`;

  const legacySampleRows = mode === 'internal' ? `
      <tr><th class="rowlab">样品稀释体积 V（ml）</th><td>${ic('f.1')}</td><td>${ic('f.2')}</td></tr>
      <tr><th class="rowlab">${esc(get(pre + 'internalName') || '内标物')}峰面积 A<sub>样内</sub></th>
          <td><div class="peaks">${smpPeaks('smpIS', 1)}</div></td>
          <td><div class="peaks">${smpPeaks('smpIS', 2)}</div></td></tr>
      <tr><th class="rowlab">${esc(get(pre + 'internalName') || '内标物')}平均峰面积
          <span style="text-decoration:overline">A</span><sub>样内</sub></th>
          <td>${outCell('assay.out.IS.1')}</td><td>${outCell('assay.out.IS.2')}</td></tr>
      <tr><th class="rowlab">待测成分峰面积 A<sub>样</sub></th>
          <td><div class="peaks">${smpPeaks('smpA', 1)}</div></td>
          <td><div class="peaks">${smpPeaks('smpA', 2)}</div></td></tr>`
    : `
      <tr><th class="rowlab">样品稀释倍数 f<sub>样</sub></th><td>${ic('f.1')}</td><td>${ic('f.2')}</td></tr>
      <tr><th class="rowlab">样品峰面积 A<sub>样</sub></th>
          <td><div class="peaks">${smpPeaks('smpA', 1)}</div></td>
          <td><div class="peaks">${smpPeaks('smpA', 2)}</div></td></tr>`;

  const totalRows = tpl && tpl.totalLabel ? `
      <tr><th class="rowlab">${esc(tpl.partner)}平均含量（${esc(unit)}）<span class="lim">录入另一成分的计算结果</span></th>
          <td class="spanall" colspan="2">${ic('partnerMean')}</td></tr>
      <tr><th class="rowlab">${esc(tpl.totalLabel)}（${esc(unit)}）</th>
          <td class="spanall" colspan="2">${outCell('assay.out.TOTAL')}</td></tr>` : '';
  const standardTarget = tpl && tpl.totalLabel
    ? esc(tpl.totalLabel)
    : `含 <b id="assay.nameEcho"></b>${get(pre + 'formulaText') ? `（${esc(get(pre + 'formulaText'))}）` : ''}`;
  const preciseChecks = preciseLayout ? `
    <div class="analyte-bar no-print assay-system-controls">
      ${tpl && tpl.tech === 'gc' ? `<span>对照品 <b class="word-standard-value" data-fixed-field="assay.refName">${esc(tpl.name)}</b></span>` : ''}
      <span>RSD 应不大于 ${tpl && tpl.tech === 'gc'
        ? `<b class="word-standard-value" data-fixed-field="assay.rsdLim">${esc(get(pre + 'rsdLim') || tpl.rsdLimit || RSD_LIM_DEFAULT)}</b>`
        : ii('rsdLim', RSD_LIM_DEFAULT, 'w40')}%
        <span class="judge none" id="assay.rsdJudge">—</span></span>
      <span>理论板数应不低于 ${tpl && tpl.tech === 'gc'
        ? `<b class="word-standard-value" data-fixed-field="assay.platesLim">${esc(get(pre + 'platesLim') || platesDef)}</b>`
        : ii('platesLim', platesDef, 'w120')}；实测 ${ic('plates')}
        <span class="judge none" id="assay.platesJudge">—</span></span>
    </div>` : '';
  const referenceBlock = hplcPending ? `<div class="note hplc-record-review">${esc(window.HPLC_RECORD_LAYOUTS?.templates[tpl.id]?.message || '该记录的成分或表格对应关系需要核对，暂不套用计算表。')}</div>` : preciseLayout
    ? `<div class="tscroll word-table-scroll" data-assay-reference-table>${renderAssayReferenceTable(tpl)}</div>${preciseChecks}`
    : `<div class="tscroll"><table class="form generic-assay-table" data-assay-reference-table
        data-assay-table-layout="generic">
        ${legacyRefRows}
        <tr><th class="rowlab">RSD（%）<span class="lim">应不大于 ${ii('rsdLim', RSD_LIM_DEFAULT, 'w40')}%</span></th>
            <td colspan="2">${outCell('assay.out.RSD')}
                <span class="judge none" id="assay.rsdJudge">—</span></td></tr>
        <tr><th class="rowlab">理论板数<span class="lim">应不低于 ${ii('platesLim', platesDef, 'w120')}</span></th>
            <td colspan="2">${ic('plates')}
                <span class="judge none" id="assay.platesJudge">—</span></td></tr>
      </table></div>`;
  const genericSampleMeanLabel = `样品平均峰面积 <span style="text-decoration:overline">A</span>`;
  const sampleBlock = hplcPending ? '' : preciseLayout
    ? `<div class="tscroll word-table-scroll" data-assay-sample-table>${renderAssaySampleTable(tpl)}</div>
       ${totalRows ? `<div class="tscroll"><table class="form assay-total-table">${totalRows}</table></div>` : ''}`
    : `<div class="tscroll"><table class="form generic-assay-table" data-assay-sample-table
        data-assay-table-layout="generic">
        <tr><th class="rowlab" style="width:38%">样品编号</th><th style="width:31%">1</th><th style="width:31%">2</th></tr>
        ${dry ? `<tr data-assay-layout-row="water"><th class="rowlab">水分 Q（%）</th><td class="spanall" colspan="2">${ic('Q')}</td></tr>` : ''}
        <tr><th class="rowlab">取样量 W<sub>样</sub>（g）</th><td>${ic('Ws.1')}</td><td>${ic('Ws.2')}</td></tr>
        ${legacySampleRows}
        <tr><th class="rowlab">${genericSampleMeanLabel}</th>
            <td>${outCell('assay.out.A.1')}</td><td>${outCell('assay.out.A.2')}</td></tr>
        <tr><th class="rowlab">含量 X（${esc(unit)}）</th>
            <td>${outCell('assay.out.X.1')}</td><td>${outCell('assay.out.X.2')}</td></tr>
        <tr><th class="rowlab">相对偏差(%)</th><td class="spanall" colspan="2">${outCell('assay.out.RD')}</td></tr>
        <tr><th class="rowlab">平均含量 <span style="text-decoration:overline">X</span>（${esc(unit)}）</th>
            <td class="spanall" colspan="2">${outCell('assay.out.MEAN')}</td></tr>
        ${totalRows}
      </table></div>`;

  return `
  <section class="sheet" data-sheet="assay">
    <div class="sheet-heading">
      <h2 class="sec">【含量测定】</h2>
      <button type="button" class="initialize-button no-print"
        data-initialize-project="assay" title="清空当前项目的检验录入值，保留已选品种模板">初始化</button>
    </div>
    <div class="method">照${T.label}（通则 ${T.gz}）测定，${mode === 'internal' ? '内标法' : '外标法'}。</div>

    <div class="analyte-bar no-print">
      <span>方法：</span>${techSel}${modeSel}
      <label class="tb-chk" style="color:#333">
        <input type="checkbox" data-k="${pre}dryBasis" ${dry ? 'checked' : ''}>
        按干燥品计算
      </label>
    </div>
    ${productPicker}

    <div class="subhead">对照品：<input class="inline w180" type="text" autocomplete="off"
        data-k="${pre}name" value="${esc(get(pre + 'name'))}" placeholder="成分名称"></div>
    ${referenceBlock}
    ${preciseLayout?.quantification === 'curve-readback' ? '<div class="note">标准曲线方程、相关系数、RSD 及由方程读出的样品浓度按仪器结果填写；网页据 C样计算含量。</div>' : ''}

    <div class="subhead">供试品测量</div>
    ${tpl?.recordMoisture && !(preciseLayout ? preciseLayout.bindings.some(b => b.field === 'assay.Q') : dry)
      ? `<div class="subhead"><label>水分 Q（%）<input class="inline w120" type="text" inputmode="decimal" autocomplete="off" data-k="${pre}Q" value="${esc(get(pre + 'Q'))}"></label></div>` : ''}
    ${tpl?.recordMoisture && !dry ? '<div class="note">水分仅作记录，丁香酚含量按原样计算。</div>' : ''}
    ${sampleBlock}

    <div class="analyte-bar">
      <span>修约位数：含量 X ${dpSel('ind')} 位，平均含量 ${dpSel('mean')} 位，相对偏差 ${dpSel('rd')} 位</span>
      ${preciseLayout?.quantification === 'curve-readback' ? '' : `<label class="tb-chk" style="color:#333">
        <input type="checkbox" data-k="${pre}useS" ${get(pre + 'useS') === '1' ? 'checked' : ''}>
        按纯度 S 折算 C<sub>对</sub>
      </label>`}
    </div>

    <div class="formula-wrap">
      <div class="formula">${preciseLayout?.quantification === 'curve-readback'
        ? `X = ${frac('C<sub>样</sub> × f<sub>样</sub>', `W<sub>样</sub>${dry ? ' × (1 − Q/100)' : ''}`)} × ${assayUnitScale()}（${esc(unit)}）`
        : ASSAY.formula()}</div>
      <div class="subst" id="assay.subst"></div>
    </div>

    <div class="verdict">
      ${tpl && tpl.standardText
        ? `<div class="standard-quote"><b>标准规定：</b>${esc(tpl.standardText)}</div>
           <div class="sec-num">判定限度：`
        : `<div class="sec-num">标准规定：本品${dry ? '按干燥品计算，' : ''}${standardTarget}`}
        <span class="limit-edit">
          <select data-k="${pre}limop" class="dpsel">
            <option value="ge"${(get(pre + 'limop') || 'ge') === 'ge' ? ' selected' : ''}>不得少于</option>
            <option value="le"${get(pre + 'limop') === 'le' ? ' selected' : ''}>不得过</option>
            <option value="range"${get(pre + 'limop') === 'range' ? ' selected' : ''}>应为</option>
          </select>
          ${ii('limval', '', 'w120')}
          ${get(pre + 'limop') === 'range' ? `～ ${ii('limmax', '', 'w120')}` : ''} ${esc(unit)}
        </span>
        <span class="judge none" id="assay.judge">待计算</span>
        <strong id="assay.trial" data-trial-note hidden>仅供试算 · 对照品效期待核</strong>
      </div>
    </div>

    <div class="note">
      ${tpl ? `当前模板：${esc(tpl.product)}（${esc(tpl.recordLabel)}）—${esc(tpl.name)}；标准规定原文与判定限度均按该条原料或成品记录预填。` : '当前为自定义模板。'}
      ${preciseLayout ? '对照品与供试品表格按该份检验记录自动切换。' : ''}
      ${dry ? 'Q 为水分，按百分数填写（例：13.6 表示 13.6%），公式内自动换算。' : '本模板不按干燥品折算，公式不扣除水分。'}
      C<sub>对</sub> 按表格标注的单位录入，W<sub>样</sub> 单位 g；程序按标准规定的 ${esc(unit)} 单位自动换算。
      药典所载公式未含纯度 S，故默认不折算；如贵司 SOP 要求按纯度校正，请勾选上方选项。
      ${mode === 'internal' ? '内标法先由对照品与内标物的峰面积、浓度计算校正因子，再计算供试品含量。' : '气相（0521）与液相（0512）外标法公式一致。'}
      ${tpl && tpl.totalLabel ? `<br><b>${esc(tpl.totalLabel)}</b>按合计值判定：先计算当前成分，再把另一成分的平均含量填入表格。` : ''}
      <br>三个修约位数默认规则：<b>平均含量</b>与标准规定同位，
      <b>含量 X</b> 多一位，<b>相对偏差</b> 默认保留一位小数。任一项手动改过后即固定，不再跟随。
    </div>
  </section>`;
}

/* ---------------------------------------------------------------- 计算 */

function judge(el, val, op, lim, max, pair){
  const j = document.getElementById(el);
  if (!j) return;
  if (!isFinite(val) || !isFinite(lim) || (op === 'range' && !isFinite(max))){
    j.className = 'judge none';
    const missing = pair?.findIndex(value => !Number.isFinite(value));
    j.textContent = missing >= 0 && pair.some(Number.isFinite) ? `待补第${missing+1}份` : '待计算';
    return;
  }
  const pass = op === 'range' ? (val >= lim && val <= max)
    : (op === 'le' ? (val <= lim) : (val >= lim));
  j.className = 'judge ' + (pass ? 'pass' : 'fail');
  j.textContent = pass ? '符合规定' : '不符合规定';
}

function setOut(id, txt){
  const el = document.getElementById(id);
  if (!el) return;
  const unit = el.dataset.unit || '';
  if (txt === '' || txt === null || txt === undefined){
    el.textContent = el.classList.contains('word-cell-output') ? '' : '—'; el.classList.add('empty');
  } else {
    el.innerHTML = `${txt}${unit ? `<span class="word-cell-unit">${esc(unit)}</span>` : ''}`;
    el.classList.remove('empty');
  }
}

/** 恒重差提示 */
function hzHint(c){
  rowsForCalc(c).forEach(r => {
    if (!r.hz) return;
    [1,2].forEach(i => {
      const el = document.getElementById(`${c.id}.hz.${r.k}.${i}`);
      if (!el) return;
      const a = getN(`${c.id}.${r.hz}.${i}`), b = getN(`${c.id}.${r.k}.${i}`);
      if (!isFinite(a) || !isFinite(b)){ el.textContent = ''; el.className = 'hz'; return; }
      const d = Math.abs(a - b);
      const ok = d <= 0.0003 + 1e-12;
      el.textContent = `恒重差 ${d.toFixed(4)} g ${ok ? '✓' : '⚠ >0.3mg'}`;
      el.className = 'hz ' + (ok ? 'good' : 'warn');
    });
  });
}

function computeCalc(c){
  const template = qualityTemplateForCalc(c.id);
  const record = template ? window.QuantitativeRecordTables?.layout(template) : null;
  if (template && !record) {
    judge(`${c.id}.judge`, NaN, 'ge', NaN);
    const substitution = document.getElementById(`${c.id}.subst`);
    if (substitution) substitution.textContent = '';
    return;
  }
  const g  = (k, i) => getN(`${c.id}.${k}.${i}`);
  const gs = (k, i) => getN(i && record?.bindings.some(b=>b.field===`${c.id}.${k}.${i}`)
    ? `${c.id}.${k}.${i}` : `${c.id}.${k}`);
  const raw = (k, i) => sourceText(`${c.id}.${k}.${i}`, g(k, i));
  const rawGs = (k, i) => {
    const key = i && record?.bindings.some(b=>b.field===`${c.id}.${k}.${i}`)
      ? `${c.id}.${k}.${i}` : `${c.id}.${k}`;
    return sourceText(key, gs(k, i));
  };
  const he = useHE();
  const indDp  = calcDp(c, 'ind');
  const meanDp = calcDp(c, 'mean');

  const computed = c.compute(g, gs);
  const checks = window.LabCheck?.check(c.id+'.');
  computed.x = computed.x.map((value,i)=>checks?.bad(i+1) ? NaN : value);
  const r = summarize(computed.x, indDp, he);

  Object.entries(computed.outputs || {}).forEach(([key, value]) => {
    if (Array.isArray(value)){
      value.forEach((item, index) =>
        setOut(`${c.id}.out.${key}.${index + 1}`, isFinite(item) ? fmt(item, 3, he) : ''));
    } else {
      setOut(`${c.id}.out.${key}`, isFinite(value) ? fmt(value, 3, he) : '');
    }
  });

  [1,2].forEach(i => setOut(`${c.id}.out.X.${i}`,
    isFinite(r.x[i-1]) ? r.x[i-1].toFixed(indDp) : ''));
  setOut(`${c.id}.out.RD`,   isFinite(r.rd)   ? fmt(r.rd, 1, he)        : '');
  setOut(`${c.id}.out.MEAN`, isFinite(r.mean) ? fmt(r.mean, meanDp, he) : '');

  const sub = c.subst(g, indDp, he, gs, raw, rawGs).filter((line,i)=>line && !checks?.bad(i+1)).join('<br>');
  const se = document.getElementById(`${c.id}.subst`);
  if (se){
    se.innerHTML = sub + (isFinite(r.mean)
      ? `<br>${meanCalculation(r.x, r.mean, indDp, meanDp, he, c.unit || '%')}
         　　　相对偏差 = <span class="sx">${isFinite(r.rd) ? fmt(r.rd, 1, he) : '—'}%</span>` : '');
  }

  hzHint(c);

  const op  = get(`${c.id}.limop`) || (c.id === 'extract' ? 'ge' : 'le');
  const lim = getN(`${c.id}.limval`);
  judge(`${c.id}.judge`, isFinite(r.mean) ? roundTo(r.mean, meanDp, he) : NaN, op, lim, undefined, r.x);
  checks?.show();
}

function meanCalculation(x, average, indDp, meanDp, he, unit){
  if (!x.every(isFinite) || !isFinite(average)) return '';
  return `<span class="mean-calculation"><span style="text-decoration:overline">X</span> = ${frac(x.map(v => v.toFixed(indDp)).join(' + '), '2')} = <span class="sx">${fmt(average, meanDp, he)} ${esc(unit)}</span></span>`;
}

function computeAssay(scope = AP, templateOverride = null){
  if (scope === AP && !templateOverride){
    const group = assayGroupFromStore();
    if (group.length > 1){
      ensureAssayGroupState(group);
      group.forEach((template, index) => computeAssay(assayPrefixFor(index, template), template));
      return;
    }
  }
  const pre = scope;
  const he = useHE();
  const mode = assayMode(pre);
  const dry = dryBasisOf(pre);
  const tpl = templateOverride || assayTemplate(get(pre + 'template'));
  const unit = assayUnit(pre);
  const unitScale = assayUnitScale(pre);
  const formulaScale = assayFormulaScale(pre);
  const indDp  = assayDp('ind', pre);
  const meanDp = assayDp('mean', pre);
  const rdDp   = assayDp('rd', pre);
  const shotLayout = tpl && tpl.tech === 'gc' && mode === tpl.mode
    ? preciseGcLayout(tpl) : tpl && tpl.tech === 'hplc' && mode === tpl.mode
      ? window.HplcRecordTables?.layout(tpl) : null;
  if (tpl?.tech === 'hplc' && mode === tpl.mode && !shotLayout) {
    judge(`${pre}judge`, NaN, 'ge', NaN);
    const substitution = document.getElementById(`${pre}subst`);
    if (substitution) substitution.textContent = '';
    return;
  }

  // 标准规定那一行里的成分名，跟着上方"对照品"输入框走
  const echo = document.getElementById(`${pre}nameEcho`);
  if (echo) echo.textContent = get(pre + 'name') || '待测成分';

  /* 对照品 */
  const checks = window.LabCheck?.check(pre);
  const incomplete = [];
  function completeShots(stem, count){
    const keys = assayShotFields(shotLayout, stem, count, pre);
    const values = keys.map(getN);
    if (values.every(v=>Number.isFinite(v) && v>0)) return values;
    incomplete.push(stem);
    return [];
  }
  const refA = completeShots('refA', ASSAY.refShots);
  const Aref = mean(refA);
  const curveReadback = shotLayout?.quantification === 'curve-readback';
  const rsd  = curveReadback ? getN(pre + 'curveRsd') : refA.length >= 2 ? sd(refA) / Aref * 100 : NaN;
  if (curveReadback) for (const level of [1,2]) {
    setOut(`${pre}out.curveA.${level}`, fmtArea(mean(completeShots(`curveA.${level}`, 0))));
  }
  setOut(`${pre}out.Aref`, fmtArea(Aref));
  setOut(`${pre}out.RSD`,  isFinite(rsd)  ? fmt(rsd, 1, he) : '');

  const refIS = mode === 'internal'
    ? completeShots('refIS', ASSAY.refShots)
    : [];
  const ISref = mean(refIS);
  setOut(`${pre}out.ISref`, fmtArea(ISref));
  const isRsd=refIS.length>=2 && ISref!==0 ? sd(refIS)/ISref*100 : NaN;
  setOut(`${pre}out.ISRSD`, isFinite(isRsd) ? fmt(isRsd,1,he) : '');

  // 限度栏留空时按默认限度判定（默认值只渲染在输入框里，不写入 store）
  const rsdLim    = isFinite(getN(pre + 'rsdLim'))    ? getN(pre + 'rsdLim')    : num(RSD_LIM_DEFAULT);
  const platesLim = isFinite(getN(pre + 'platesLim')) ? getN(pre + 'platesLim') : num(platesDefault(pre));
  judge(`${pre}rsdJudge`, isFinite(rsd) ? roundTo(rsd, 1, he) : NaN, 'le', rsdLim);
  judge(`${pre}platesJudge`, getN(pre + 'plates'), 'ge', platesLim);

  /* 供试品 */
  const referenceConcentrationField = shotLayout?.referenceConcentrationField
    ? assayBindingField(shotLayout.referenceConcentrationField, pre) : pre + 'Cref';
  let Cref = getN(referenceConcentrationField) * (shotLayout?.referenceConcentrationScale || 1);
  const referenceConcentrationText = (shotLayout?.referenceConcentrationScale || 1) === 1
    ? sourceText(referenceConcentrationField, Cref) : plainNum(Cref);
  if (get(pre + 'useS') === '1'){
    const S = getN(pre + 'refPurity');
    if (isFinite(S)) Cref = Cref * S / 100;
  }
  const Q = getN(pre + 'Q');
  const qKeyFor = sample => shotLayout?.sampleTable?.waterPerSample ? `${pre}Q.${sample}` : `${pre}Q`;
  const qFor = sample => getN(qKeyFor(sample));
  const qTextFor = sample => sourceText(qKeyFor(sample), qFor(sample));
  const qFactorFor = sample => dry ? (isFinite(qFor(sample)) ? 1-qFor(sample)/100 : NaN) : 1;
  const Cis = getN(pre + 'Cis');
  const factor = mode === 'internal' && [ISref, Cref, Aref, Cis].every(isFinite) && Aref !== 0 && Cis !== 0
    ? ISref * Cref / (Aref * Cis) : NaN;
  setOut(`${pre}out.factor`, isFinite(factor) ? factor.toFixed(6).replace(/0+$/, '').replace(/\.$/, '') : '');

  const A = [1,2].map(s => {
    const shots = completeShots(`smpA.${s}`, ASSAY.smpShots);
    return shots.length ? mean(shots) : NaN;
  });
  [1,2].forEach(s => setOut(`${pre}out.A.${s}`, fmtArea(A[s-1])));
  const AIS = mode === 'internal' ? [1,2].map(s => {
    const shots = completeShots(`smpIS.${s}`, ASSAY.smpShots);
    return shots.length ? mean(shots) : NaN;
  }) : [NaN, NaN];
  [1,2].forEach(s => setOut(`${pre}out.IS.${s}`, fmtArea(AIS[s-1])));

  const xRaw = [1,2].map(s => {
    if (checks?.bad(s) || (get(pre+'useS')==='1' && !isFinite(getN(pre+'refPurity')))) return NaN;
    const qFactor = qFactorFor(s);
    const Ws = getN(`${pre}Ws.${s}`), f = getN(`${pre}f.${s}`), Ai = A[s-1];
    if (curveReadback) {
      const concentration = getN(`${pre}Csample.${s}`);
      return [concentration,f,Ws,qFactor].every(isFinite) && Ws*qFactor !== 0
        ? concentration*f/(Ws*qFactor)*unitScale : NaN;
    }
    if (mode === 'internal'){
      const ISi = AIS[s-1];
      const sampleCis=shotLayout?.bindings.some(b=>assayBindingField(b.field, pre)===`${pre}Cis.${s}`) ? getN(`${pre}Cis.${s}`) : Cis;
      if (![factor, Ai, sampleCis, f, ISi, Ws, qFactor].every(isFinite)) return NaN;
      const den = ISi * Ws * qFactor;
      return den === 0 ? NaN : (factor * Ai * sampleCis * f) / den * unitScale;
    }
    if (![Ai, Cref, f, Aref, Ws, qFactor].every(isFinite)) return NaN;
    const den = Aref * Ws * qFactor;
    return den === 0 ? NaN : (Ai * Cref * f) / den * unitScale;
  });
  const { x, mean: mn, rd } = summarize(xRaw, indDp, he);

  [1,2].forEach(s => setOut(`${pre}out.X.${s}`, isFinite(x[s-1]) ? x[s-1].toFixed(indDp) : ''));
  setOut(`${pre}out.RD`,   isFinite(rd) ? fmt(rd, rdDp, he)   : '');
  setOut(`${pre}out.MEAN`, isFinite(mn) ? fmt(mn, meanDp, he) : '');

  /* 代入过程 */
  const lines = [1,2].map(s => {
    if (!isFinite(x[s-1])) return '';
    const qFactor = qFactorFor(s);
    const Ws = getN(`${pre}Ws.${s}`), f = getN(`${pre}f.${s}`), Ai = A[s-1];
    const WsText = sourceText(`${pre}Ws.${s}`, Ws);
    const fText = sourceText(`${pre}f.${s}`, f);
    const qText = dry ? ` × (1 − ${qTextFor(s)}%)` : '';
    if (curveReadback) {
      const concentration = getN(`${pre}Csample.${s}`);
      const concentrationText = sourceText(`${pre}Csample.${s}`, concentration);
      if (![concentration,f,Ws,qFactor].every(isFinite) || Ws*qFactor === 0) return '';
      return `X<sub>${s}</sub> = ${frac(`${concentrationText} × ${fText}`, `${WsText}${qText}`)} × ${unitScale} = <span class="sx">${x[s-1].toFixed(indDp)} ${esc(unit)}</span>`;
    }
    if (mode === 'internal'){
      const ISi = AIS[s-1];
      const hasSampleCis = shotLayout?.bindings.some(b=>assayBindingField(b.field, pre)===`${pre}Cis.${s}`);
      const sampleCis=hasSampleCis ? getN(`${pre}Cis.${s}`) : Cis;
      const sampleCisText=hasSampleCis ? sourceText(`${pre}Cis.${s}`, sampleCis) : sourceText(`${pre}Cis`, Cis);
      if (![factor, Ai, sampleCis, f, ISi, Ws, qFactor].every(isFinite)) return '';
      return `X<sub>${s}</sub> = ${frac(
          `${factor.toFixed(6)} × ${fmtArea(Ai)} × ${sampleCisText} × ${fText}`,
          `${fmtArea(ISi)} × ${WsText}${qText}${formulaScale.denominator}`)}${formulaScale.suffix} = `
        + `<span class="sx">${x[s-1].toFixed(indDp)} ${esc(unit)}</span>`;
    }
    if (![Ai, Cref, f, Aref, Ws, qFactor].every(isFinite)) return '';
    return `X<sub>${s}</sub> = ${frac(
        `${fmtArea(Ai)} × ${referenceConcentrationText} × ${fText}`,
        `${fmtArea(Aref)} × ${WsText}${qText}${formulaScale.denominator}`)}${formulaScale.suffix} = `
      + `<span class="sx">${x[s-1].toFixed(indDp)} ${esc(unit)}</span>`;
  }).filter(Boolean);

  const se = document.getElementById(`${pre}subst`);
  if (se){
    se.innerHTML = lines.join('<br>') + (isFinite(mn)
      ? `<br>${meanCalculation(x, mn, indDp, meanDp, he, unit)}
         　　　相对偏差 = <span class="sx">${isFinite(rd) ? fmt(rd, rdDp, he) : '—'}%</span>` : '');
  }

  const partnerMean = getN(pre + 'partnerMean');
  const total = tpl && tpl.totalLabel && isFinite(mn) && isFinite(partnerMean) ? mn + partnerMean : NaN;
  setOut(`${pre}out.TOTAL`, isFinite(total) ? fmt(total, meanDp, he) : '');
  const verdictValue = tpl && tpl.totalLabel ? total : mn;
  judge(`${pre}judge`, isFinite(verdictValue) ? roundTo(verdictValue, meanDp, he) : NaN,
        get(pre + 'limop') || 'ge', getN(pre + 'limval'), getN(pre + 'limmax'), x);
  const warnings=[];
  const plates=getN(pre+'plates');
  if (Number.isFinite(plates) && plates<platesLim) warnings.push(`理论板数 ${plates} < ${platesLim}`);
  if (Number.isFinite(rsd) && roundTo(rsd,1,he)>rsdLim) warnings.push(`RSD 超过 ${rsdLim}%`);
  if (Number.isFinite(isRsd) && roundTo(isRsd,1,he)>rsdLim) warnings.push(`内标 RSD 超过 ${rsdLim}%`);
  const verdict=document.getElementById(pre+'judge');
  if (verdict && (warnings.length || incomplete.length)){
    verdict.className='judge none';
    verdict.textContent=warnings.length ? '系统适用性异常' : '待补峰面积';
  }
  if (incomplete.length) warnings.push('峰面积不全或无效');
  if (isFinite(mn) && (!isFinite(plates)||!isFinite(rsd)) && !warnings.length){
    warnings.push('系统适用性待核，仅供试算');
    if(verdict){verdict.className='judge none';verdict.textContent='系统适用性待核';}
  }
  window.ExpiryCheck?.trial(pre);
  checks?.show(warnings);
}

/**
 * 平均值的修约位数是从限度推导的，用户改限度时要让位数选择器跟着走。
 * 只在用户没有手动指定位数时同步 —— 手改过的不动，且不整页重绘（否则输入框会丢焦点）。
 */
function syncDpSelects(project){
  const put = (key, val) => {
    if (store[key] !== undefined && store[key] !== '') return;   // 用户手改过
    const s = document.querySelector(`select[data-k="${CSS.escape(key)}"]`);
    if (s) s.value = String(val);
  };
  CALCS.forEach(c => {
    if (!project || project===c.id) put(`${c.id}.dp.mean`, calcDp(c, 'mean'));
  });
  if (project && project!=='assay') return;
  const assayGroup = assayGroupFromStore();
  (assayGroup.length ? assayGroup : [null]).forEach((template, index) => {
    const prefix = template ? assayPrefixFor(index, template) : AP;
    ['ind', 'mean', 'rd'].forEach(which => put(prefix + 'dp.' + which, assayDp(which, prefix)));
  });
}

function recompute(project){
  window.MoistureLink?.refresh();
  window.ReferenceLink?.refresh();
  computeRecords(project);
}

function computeRecords(project){
  // Rebuilds still populate every sheet. Editing a field only affects its own project.
  CALCS.forEach(c => { if (!project || project===c.id) computeCalc(c); });
  if (!project || project==='assay') computeAssay();
  syncDpSelects(project);
  save();
  window.BatchBook?.render();
}

/* ---------------------------------------------------------------- 挂载 */

/** 品种或模板切换时，当前项目不再沿用上一批的录入状态。 */
function clearProjectStore(prefix){
  Object.keys(store).forEach(key => {
    if (key.startsWith(prefix)) delete store[key];
  });
}

function clearTemplateStates(states, prefix){
  Object.keys(states).forEach(key => {
    if (key === prefix || key.startsWith(`${prefix}:`)) delete states[key];
  });
}

function clearQualityProjectData(calcId){
  const states = store.__qualityTemplateStates && typeof store.__qualityTemplateStates === 'object'
    ? store.__qualityTemplateStates : {};
  clearTemplateStates(states, calcId);
  clearProjectStore(`${calcId}.`);
  store.__qualityTemplateStates = states;
  return states;
}

function clearAssayProjectData(){
  const states = store.__assayTemplateStates && typeof store.__assayTemplateStates === 'object'
    ? store.__assayTemplateStates : {};
  Object.keys(states).forEach(key => delete states[key]);
  clearProjectStore(AP);
  store.__assayTemplateStates = states;
  return states;
}

function clearIdentificationProjectData(projectId){
  const states = store.__identificationTemplateStates && typeof store.__identificationTemplateStates === 'object'
    ? store.__identificationTemplateStates : {};
  clearTemplateStates(states, projectId);
  clearProjectStore(`${projectId}.`);
  store.__identificationTemplateStates = states;
  return states;
}

function rebuildAfterProjectChange(projectId){
  const wasResetting = projectResetting;
  projectResetting = true;
  try {
    build();
    showTab(projectId);
  } finally {
    projectResetting = wasResetting;
  }
}

function applyAssayTemplate(id, customProductName){
  const oldId = get(AP + 'template') || 'custom';
  const newId = id || 'custom';
  const t = assayTemplate(id);
  const currentProduct = String(get(AP + 'productName') || '').trim();
  const targetProduct = t ? t.product : String(customProductName || '').trim();
  if (oldId === newId && (t || currentProduct === targetProduct)){
    if (t){
      const group = assayGroupForTemplate(t);
      const ordered = [t, ...group.filter(item => item.id !== t.id)];
      ensureAssayGroupState(ordered);
    }
    store[AP + 'productName'] = t ? t.product : (customProductName || '');
    store[AP + 'selectedProduct'] = t ? t.product : '';
    rebuildAfterProjectChange('assay');
    return;
  }

  const tech = techOf();
  const mode = assayMode();
  const dryBasis = get(AP + 'dryBasis');
  const states = clearAssayProjectData();
  if (t){
    const group = assayGroupForTemplate(t);
    const ordered = [t, ...group.filter(item => item.id !== t.id)];
    ordered.forEach((template, index) =>
      setAssayTemplateDefaults(assayPrefixFor(index, template), template, true));
    store[AP + 'group'] = ordered.map(item => item.id).join('|');
  } else {
    store[AP + 'tech'] = tech;
    store[AP + 'mode'] = mode;
    if (dryBasis !== undefined && dryBasis !== '') store[AP + 'dryBasis'] = dryBasis;
  }
  store[AP + 'productName'] = t ? t.product : (customProductName || '');
  store[AP + 'selectedProduct'] = t ? t.product : '';
  store[AP + 'template'] = id || '';
  store.__assayTemplateStates = states;
  rebuildAfterProjectChange('assay');
}

function applyAssayProduct(value){
  const name = String(value || '').trim();
  const selected = assayTemplatesForTech().find(t => templateChoiceLabel(t) === name);
  if (selected){
    applyAssayTemplate(selected.id);
    return;
  }
  const choices = templatesForProduct(name);
  if (!choices.length){
    applyAssayTemplate('', name);
    return;
  }
  const current = assayTemplate(get(AP + 'template'));
  const target = current && current.product === name ? current : choices[0];
  applyAssayTemplate(target.id);
}

function applyAssayRecord(recordKey){
  const choices = templatesForRecord(recordKey);
  if (!choices.length) return;
  const current = assayTemplate(get(AP + 'template'));
  const target = choices.find(t => current && t.name === current.name) || choices[0];
  applyAssayTemplate(target.id);
}

function selectAssayProduct(productName){
  const product = String(productName || '').trim();
  if (!product || !templatesForProduct(product).length) return;
  const tech = techOf();
  const mode = assayMode();
  const dryBasis = get(AP + 'dryBasis');
  const states = clearAssayProjectData();
  store[AP + 'tech'] = tech;
  store[AP + 'mode'] = mode;
  if (dryBasis !== undefined && dryBasis !== '') store[AP + 'dryBasis'] = dryBasis;
  store[AP + 'template'] = '';
  store[AP + 'selectedProduct'] = product;
  rebuildAfterProjectChange('assay');
}

function changeAssayProduct(){
  const tech = techOf();
  const mode = assayMode();
  const dryBasis = get(AP + 'dryBasis');
  const states = clearAssayProjectData();
  store[AP + 'tech'] = tech;
  store[AP + 'mode'] = mode;
  if (dryBasis !== undefined && dryBasis !== '') store[AP + 'dryBasis'] = dryBasis;
  store[AP + 'template'] = '';
  rebuildAfterProjectChange('assay');
}

function switchAssayTech(nextTech){
  const tech = TECH[nextTech] ? nextTech : 'hplc';
  const current = assayTemplate(get(AP + 'template'));
  if (current && current.tech !== tech){
    const mode = assayMode();
    const dryBasis = get(AP + 'dryBasis');
    const states = clearAssayProjectData();
    store[AP + 'tech'] = tech;
    store[AP + 'mode'] = mode;
    if (dryBasis !== undefined && dryBasis !== '') store[AP + 'dryBasis'] = dryBasis;
    store[AP + 'template'] = '';
    store.__assayTemplateStates = states;
  } else {
    store[AP + 'tech'] = tech;
  }
  delete store[AP + 'selectedProduct'];
  rebuildAfterProjectChange('assay');
}

function applyQualityTemplate(calcId, templateId){
  const template = qualityTemplate(templateId);
  if (!template || template.item !== calcId) return;

  const oldId = get(`${calcId}.template`) || 'custom';
  if (oldId === templateId) return;

  const states = clearQualityProjectData(calcId);
  store[`${calcId}.limop`] = template.limop;
  store[`${calcId}.limval`] = template.limit;
  store[`${calcId}.template`] = templateId;
  store[`${calcId}.productName`] = template.label;
  store[`${calcId}.selectedProduct`] = template.baseProduct || template.product;
  store.__qualityTemplateStates = states;
  rebuildAfterProjectChange(calcId);
}

function clearQualityTemplate(calcId){
  const current = get(`${calcId}.template`);
  if (!current) return;
  const template = qualityTemplate(current);
  const selectedProduct = template ? (template.baseProduct || template.product) : get(`${calcId}.selectedProduct`);
  const states = clearQualityProjectData(calcId);
  store[`${calcId}.template`] = '';
  store[`${calcId}.selectedProduct`] = selectedProduct;
  store.__qualityTemplateStates = states;
  rebuildAfterProjectChange(calcId);
}

function selectQualityProduct(calcId, productName){
  const product = String(productName || '').trim();
  if (!product) return;
  const current = qualityTemplateForCalc(calcId);
  if (current && (current.baseProduct || current.product) === product){
    store[`${calcId}.selectedProduct`] = product;
    rebuildAfterProjectChange(calcId);
    return;
  }

  const states = clearQualityProjectData(calcId);
  store[`${calcId}.template`] = '';
  store[`${calcId}.selectedProduct`] = product;
  store.__qualityTemplateStates = states;
  rebuildAfterProjectChange(calcId);
}

function changeQualityProduct(calcId){
  const current = get(`${calcId}.template`);
  const states = clearQualityProjectData(calcId);
  store[`${calcId}.template`] = '';
  rebuildAfterProjectChange(calcId);
}

function renderQualitySearchResults(calcId, query){
  const box = document.querySelector(`[data-quality-results="${CSS.escape(calcId)}"]`);
  if (!box) return;
  const q = String(query || '').trim().toLowerCase();
  if (!q){
    box.innerHTML = '<div class="quality-search-hint">请输入品种、原料/成品、炮制名或地区关键词。</div>';
    box.hidden = false;
    return;
  }
  const matched = qualityProductsFor(calcId).filter(group =>
    group.name.toLowerCase().includes(q) ||
    group.templates.some(template => qualitySearchText(template).includes(q))
  );
  const shown = matched.slice(0, 40);
  box.innerHTML = shown.length
    ? `<div class="quality-search-count">找到 ${matched.length} 个品名${matched.length > shown.length ? `，显示前 ${shown.length} 个` : ''}</div>` +
      shown.map(group => {
        const raw = group.templates.filter(t => t.kind === '原料').length;
        const finished = group.templates.length - raw;
        return `
        <button type="button" class="quality-result" data-quality-product="${esc(group.name)}">
          <span>${esc(group.name)}</span>
          <small>${group.templates.length} 条模板（原料 ${raw}，成品 ${finished}）</small>
        </button>`;
      }).join('')
    : '<div class="quality-search-hint">没有匹配模板，请换一个关键词。</div>';
  box.hidden = false;
}

function applyIdentificationTemplate(projectId, templateId){
  const template = identificationTemplate(templateId);
  if (!template || template.item !== projectId) return;
  const oldId = get(`${projectId}.template`) || 'unselected';
  if (oldId === templateId) return;
  const states = clearIdentificationProjectData(projectId);
  store[`${projectId}.template`] = templateId;
  store[`${projectId}.selectedProduct`] = template.baseProduct || template.product;
  store.__identificationTemplateStates = states;
  rebuildAfterProjectChange(projectId);
}

function selectIdentificationProduct(projectId, productName){
  const product = String(productName || '').trim();
  if (!product || !IDENTIFICATION_PROJECT_BY_ID.has(projectId)) return;
  const current = identificationTemplateForProject(projectId);
  if (current && (current.baseProduct || current.product) === product){
    store[`${projectId}.selectedProduct`] = product;
    rebuildAfterProjectChange(projectId);
    return;
  }
  const states = clearIdentificationProjectData(projectId);
  store[`${projectId}.template`] = '';
  store[`${projectId}.selectedProduct`] = product;
  store.__identificationTemplateStates = states;
  rebuildAfterProjectChange(projectId);
}

function changeIdentificationProduct(projectId){
  if (!IDENTIFICATION_PROJECT_BY_ID.has(projectId)) return;
  const states = clearIdentificationProjectData(projectId);
  store[`${projectId}.template`] = '';
  store.__identificationTemplateStates = states;
  rebuildAfterProjectChange(projectId);
}

function clearIdentificationTemplate(projectId){
  const currentId = get(`${projectId}.template`);
  const current = identificationTemplate(currentId);
  if (!current) return;
  const selectedProduct = current.baseProduct || current.product;
  const states = clearIdentificationProjectData(projectId);
  store[`${projectId}.template`] = '';
  store[`${projectId}.selectedProduct`] = selectedProduct;
  store.__identificationTemplateStates = states;
  rebuildAfterProjectChange(projectId);
}

function renderIdentificationSearchResults(projectId, query){
  const box = document.querySelector(`[data-identification-results="${CSS.escape(projectId)}"]`);
  if (!box || !IDENTIFICATION_PROJECT_BY_ID.has(projectId)) return;
  const q = String(query || '').trim().toLowerCase();
  if (!q){
    box.innerHTML = '<div class="quality-search-hint">请输入品种、原料/成品、炮制名或地区关键词。</div>';
    box.hidden = false;
    return;
  }
  const matched = identificationProductsFor(projectId).filter(group =>
    group.name.toLowerCase().includes(q) ||
    group.templates.some(template => identificationSearchText(template).includes(q))
  );
  const shown = matched.slice(0, 40);
  box.innerHTML = shown.length
    ? `<div class="quality-search-count">找到 ${matched.length} 个品名${matched.length > shown.length ? `，显示前 ${shown.length} 个` : ''}</div>` +
      shown.map(group => `
          <button type="button" class="quality-result" data-identification-product="${esc(group.name)}">
            <span>${esc(group.name)}</span>
            <small>${group.templates.length} 条（${identificationChoiceCounts(group.templates)}）</small>
          </button>`).join('')
    : '<div class="quality-search-hint">没有匹配模板，请换一个关键词。</div>';
  box.hidden = false;
}

function initializeQualityProject(calcId){
  const c = CALCS.find(item => item.id === calcId);
  if (!c) return;
  const templateId = get(`${calcId}.template`);
  const template = qualityTemplate(templateId);
  const selectedProduct = template
    ? (template.baseProduct || template.product)
    : get(`${calcId}.selectedProduct`);
  const states = clearQualityProjectData(calcId);

  if (template){
    store[`${calcId}.template`] = templateId;
    store[`${calcId}.productName`] = template.label;
    store[`${calcId}.selectedProduct`] = selectedProduct;
    store[`${calcId}.limop`] = template.limop;
    store[`${calcId}.limval`] = template.limit;
  } else {
    store[`${calcId}.template`] = '';
    if (selectedProduct) store[`${calcId}.selectedProduct`] = selectedProduct;
    store[`${calcId}.limop`] = calcId === 'extract' ? 'ge' : 'le';
  }
  store.__qualityTemplateStates = states;
  rebuildAfterProjectChange(calcId);
}

function initializeAssayProject(){
  const templateId = get(AP + 'template');
  const template = assayTemplate(templateId);
  const group = template
    ? [template, ...assayGroupForTemplate(template).filter(item => item.id !== template.id)]
    : [];
  const selectedProduct = template ? template.product : get(AP + 'selectedProduct');
  const customProduct = get(AP + 'productName');
  const tech = techOf();
  const mode = assayMode();
  const dryBasis = get(AP + 'dryBasis');
  const states = clearAssayProjectData();

  if (template){
    group.forEach((item, index) => setAssayTemplateDefaults(assayPrefixFor(index, item), item, true));
    store[AP + 'group'] = group.map(item => item.id).join('|');
  } else {
    store[AP + 'tech'] = tech;
    store[AP + 'mode'] = mode;
    store[AP + 'dryBasis'] = dryBasis;
    store[AP + 'limop'] = 'ge';
    store[AP + 'productName'] = customProduct;
    if (selectedProduct) store[AP + 'selectedProduct'] = selectedProduct;
    store[AP + 'template'] = '';
  }
  // 初始化是明确清空，不应立即被自动补空逻辑反向填回。
  if (typeof GcPubiaoDefaults !== 'undefined' && template?.tech === 'gc') {
    store[AP + '__pubiaoDefaultsVersion'] = GcPubiaoDefaults.version;
  }
  store.__assayTemplateStates = states;
  rebuildAfterProjectChange('assay');
}

function initializeIdentificationProject(projectId){
  if (!IDENTIFICATION_PROJECT_BY_ID.has(projectId)) return;
  const templateId = get(`${projectId}.template`);
  const template = identificationTemplate(templateId);
  const selectedProduct = template
    ? (template.baseProduct || template.product)
    : get(`${projectId}.selectedProduct`);
  const states = clearIdentificationProjectData(projectId);
  if (template) store[`${projectId}.template`] = templateId;
  else store[`${projectId}.template`] = '';
  if (selectedProduct) store[`${projectId}.selectedProduct`] = selectedProduct;
  store.__identificationTemplateStates = states;
  rebuildAfterProjectChange(projectId);
}

function initializeProject(projectId){
  const tab = projectId === 'assay'
    ? ASSAY.tab
    : (IDENTIFICATION_PROJECT_BY_ID.get(projectId) || CALCS.find(item => item.id === projectId) || {}).tab;
  if (!tab || !window.confirm(`确定初始化“${tab}”吗？\n当前项目已填写的检验数据将被清空，所选品种模板和标准规定会保留。`)) return;
  window.LedgerLink?.edited();
  if (projectId === 'assay') initializeAssayProject();
  else if (IDENTIFICATION_PROJECT_BY_ID.has(projectId)) initializeIdentificationProject(projectId);
  else initializeQualityProject(projectId);
}

/** 判定方向：浸出物与含量测定是"不得少于"，其余是"不得过" */
function seedDefaults(){
  CALCS.forEach(c => {
    const ko = `${c.id}.limop`;
    if (store[ko] === undefined) store[ko] = (c.id === 'extract' ? 'ge' : 'le');
  });
  if (store[AP + 'limop'] === undefined) store[AP + 'limop'] = 'ge';
  if (store[AP + 'mode'] === undefined) store[AP + 'mode'] = 'external';
  if (store[AP + 'dryBasis'] === undefined) store[AP + 'dryBasis'] = '1';
}

function build(){
  seedDefaults();
  const gcTemplate = assayTemplate(get(AP + 'template'));
  const assayGroup = assayGroupFromStore();
  const gcTemplates = assayGroup.length ? assayGroup : (gcTemplate ? [gcTemplate] : []);
  if (typeof GcPubiaoDefaults !== 'undefined') {
    gcTemplates.forEach((template, index) => {
      const prefix = assayPrefixFor(index, template);
      const mode = get(prefix + 'mode') || template.mode;
      if (template.tech !== 'gc' || mode !== template.mode || !GcPubiaoDefaults.entries[template.id]) return;
      // 标准固定参数每次渲染都按标准同步；它们在表里是不可编辑的黑体文字。
      // 上一版误填进空格的浓度只撤除一次；品种或模板切换时批次字段不再沿用旧快照。
      GcPubiaoDefaults.fill(template.id, store, GC_WORD_TABLE_LAYOUTS[template.id],
        store[prefix + '__pubiaoDefaultsVersion'], prefix);
      store[prefix + '__pubiaoDefaultsVersion'] = GcPubiaoDefaults.version;
    });
  }

  const identificationProjects = IDENTIFICATION_PROJECTS.filter(project => ENABLED_IDENTIFICATION_PROJECTS.has(project.id));
  const tabs = CALCS.map(c => ({ id:c.id, tab:c.tab }))
    .concat(identificationProjects.map(project => ({ id:project.id, tab:project.tab })))
    .concat([{ id:'assay', tab:ASSAY.tab }]);
  if (!tabs.some(t => t.id === curTab)) curTab = tabs[0].id;

  $('#tabs').innerHTML = tabs.map(t =>
    `<div class="tab${t.id === curTab ? ' active' : ''}" data-tab="${t.id}">${t.tab}</div>`
  ).join('');

  $('#sheets').innerHTML =
      CALCS.map(c => renderSheet(c)).join('')
    + identificationProjects.map(project => renderIdentificationSheet(project)).join('')
    + renderAssaySheet();

  /* 恢复 select 值 */
  $$('select[data-k]').forEach(s => {
    const v = store[s.dataset.k];
    if (v !== undefined && v !== '') s.value = v;
  });

  showTab(curTab);
  recompute();
  if (typeof PhysicochemicalStandards !== 'undefined') PhysicochemicalStandards.fitAnswers();
}

function showTab(id){
  curTab = id;
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === id));
  $$('.sheet').forEach(s => s.classList.toggle('active', s.dataset.sheet === id));
  window.LedgerLink?.bind(id);
  window.ReferenceLink?.mount(id);
  window.MoistureLink?.mount(id);
  window.BatchBook?.render();
  if (id === 'physicochemical' && typeof PhysicochemicalStandards !== 'undefined') PhysicochemicalStandards.fitAnswers();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------------------------------------------------------------- 事件 */

function filterAssayProducts(input){
  const select = input.parentElement.querySelector('[data-assay-search]');
  const query = input.value.trim();
  const names = [...new Set(assayTemplatesForTech(techOf()).map(t=>t.product))]
    .filter(name=>name.includes(query)).sort((a,b)=>a.localeCompare(b,'zh-CN'));
  select.replaceChildren(new Option(names.length ? `请选择品名（共 ${names.length} 个）` : '没有匹配品名',''),
    ...names.map(name=>new Option(name,name)));
  return names;
}

document.addEventListener('input', e => {
  const t = e.target;
  if (projectResetting) return;
  if (!t.isConnected) return;
  if (t.matches('[data-assay-filter]')){
    filterAssayProducts(t);
    return;
  }
  if (t.matches('[data-identification-search]')){
    renderIdentificationSearchResults(t.dataset.identificationSearch, t.value);
    return;
  }
  if (t.matches('[data-quality-search]')){
    renderQualitySearchResults(t.dataset.qualitySearch, t.value);
    return;
  }
  if (!t.dataset || !t.dataset.k) return;
  set(t.dataset.k, t.type === 'checkbox' ? (t.checked ? '1' : '') : t.value);
  recompute(t.closest('.sheet')?.dataset.sheet);
});

document.addEventListener('change', e => {
  const t = e.target;
  if (projectResetting) return;
  if (!t.isConnected) return;
  if (t.matches('[data-assay-search]')){
    if (t.value) selectAssayProduct(t.value);
    return;
  }
  if (t.matches('[data-assay-template-picker]')){
    if (t.value) applyAssayTemplate(t.value);
    return;
  }
  if (t.matches('[data-assay-product]')){
    applyAssayProduct(t.value);
    return;
  }
  if (t.matches('[data-assay-record]')){
    applyAssayRecord(t.value);
    return;
  }
  if (t.matches('[data-assay-component]')){
    applyAssayTemplate(t.value);
    return;
  }
  if (!t.dataset || !t.dataset.k) return;
  const k = t.dataset.k;
  if (k === AP + 'tech'){
    switchAssayTech(t.value);
    return;
  }
  set(k, t.type === 'checkbox' ? (t.checked ? '1' : '') : t.value);
  if (k.endsWith('.mode') || k.endsWith('.dryBasis') || k === AP + 'limop'){
    // 切换色谱方法、定量方法或干燥品口径要重绘相应字段与公式
    build(); showTab('assay');
    return;
  }
  recompute(t.closest('.sheet')?.dataset.sheet);
});

document.addEventListener('click', e => {
  const standardScale = e.target.closest('[data-standard-scale]');
  if (standardScale){
    set('physicochemical.previewScale', standardScale.dataset.standardScale);
    PhysicochemicalStandards.setScale(standardScale.dataset.standardScale);
    save();
    return;
  }
  const initialize = e.target.closest('[data-initialize-project]');
  if (initialize){
    initializeProject(initialize.dataset.initializeProject);
    return;
  }
  const assayTemplateButton = e.target.closest('[data-assay-template-button]');
  if (assayTemplateButton){
    applyAssayTemplate(assayTemplateButton.dataset.assayTemplateButton);
    return;
  }
  if (e.target.closest('[data-change-assay-product]')){
    changeAssayProduct();
    return;
  }
  const identificationProduct = e.target.closest('[data-identification-product]');
  if (identificationProduct){
    const picker = identificationProduct.closest('[data-identification-picker]');
    if (picker){
      selectIdentificationProduct(
        picker.dataset.identificationPicker,
        identificationProduct.dataset.identificationProduct
      );
    }
    return;
  }
  const identificationTemplateButton = e.target.closest('[data-identification-template]');
  if (identificationTemplateButton){
    const picker = identificationTemplateButton.closest('[data-identification-picker]');
    if (picker){
      applyIdentificationTemplate(
        picker.dataset.identificationPicker,
        identificationTemplateButton.dataset.identificationTemplate
      );
    }
    return;
  }
  const clearIdentification = e.target.closest('[data-clear-identification-template]');
  if (clearIdentification){
    clearIdentificationTemplate(clearIdentification.dataset.clearIdentificationTemplate);
    return;
  }
  const changeIdentification = e.target.closest('[data-change-identification-product]');
  if (changeIdentification){
    changeIdentificationProduct(changeIdentification.dataset.changeIdentificationProduct);
    return;
  }
  const qualityProduct = e.target.closest('[data-quality-product]');
  if (qualityProduct){
    const picker = qualityProduct.closest('[data-quality-picker]');
    if (picker) selectQualityProduct(picker.dataset.qualityPicker, qualityProduct.dataset.qualityProduct);
    return;
  }
  const qualityResult = e.target.closest('[data-quality-template]');
  if (qualityResult){
    const picker = qualityResult.closest('[data-quality-picker]');
    if (picker) applyQualityTemplate(picker.dataset.qualityPicker, qualityResult.dataset.qualityTemplate);
    return;
  }
  const clearQuality = e.target.closest('[data-clear-quality-template]');
  if (clearQuality){
    clearQualityTemplate(clearQuality.dataset.clearQualityTemplate);
    return;
  }
  const changeProduct = e.target.closest('[data-change-quality-product]');
  if (changeProduct){
    changeQualityProduct(changeProduct.dataset.changeQualityProduct);
    return;
  }
  const tab = e.target.closest('.tab');
  if (tab){
    if (!window.LedgerLink?.openProject(tab.dataset.tab)) showTab(tab.dataset.tab);
    return;
  }
  if (e.target.closest('[data-apply-assay-product]')){
    const input = document.querySelector('[data-assay-product]');
    if (input) applyAssayProduct(input.value);
  }
});

document.addEventListener('focusin', e => {
  if (e.target.matches('[data-identification-search]')){
    renderIdentificationSearchResults(e.target.dataset.identificationSearch, e.target.value);
  }
  if (e.target.matches('[data-quality-search]')){
    renderQualitySearchResults(e.target.dataset.qualitySearch, e.target.value);
  }
});

document.addEventListener('click', e => {
  if (e.target.closest('[data-quality-picker]') || e.target.closest('[data-assay-picker]') ||
      e.target.closest('[data-identification-picker]')) return;
  $$('.quality-results').forEach(box => { box.hidden = true; });
});

document.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target;
  if (target.matches('[data-assay-filter]') && ['Enter','ArrowDown'].includes(e.key)){
    e.preventDefault();
    const names = filterAssayProducts(target);
    const query = target.value.trim();
    if (e.key==='Enter' && query && (names.includes(query) || names.length===1)){
      selectAssayProduct(names.includes(query) ? query : names[0]);
    } else if (names.length) target.parentElement.querySelector('select').focus();
    return;
  }
  if (target.matches('[data-quality-search],[data-identification-search],.quality-result')){
    const picker = target.closest('.quality-picker');
    const results = picker ? $$('.quality-results:not([hidden]) .quality-result',picker) : [];
    if (results.length && ['ArrowDown','ArrowUp'].includes(e.key)){
      e.preventDefault();
      const index = results.indexOf(target);
      if (e.key==='ArrowDown') results[Math.min(index+1,results.length-1)].focus();
      else if (index===0) picker.querySelector('input[type=search]').focus();
      else results[index<0 ? results.length-1 : index-1].focus();
      return;
    }
    if (e.key==='Enter' && target.tagName==='INPUT' && results.length){
      e.preventDefault();
      const exact = results.find(b=>b.querySelector('span').textContent===target.value.trim());
      if (exact || results.length===1) (exact || results[0]).click();
      else results[0].focus();
      return;
    }
  }
  if (e.key==='Enter' && target.matches('input[data-k][type=text],input[data-k][type=number]')){
    const sheet = target.closest('.sheet.active');
    if (!sheet) return;
    const fields = $$('input[data-k][type=text],input[data-k][type=number]',sheet)
      .filter(el=>!el.disabled && !el.readOnly && el.getClientRects().length);
    const index = fields.indexOf(target);
    if (index<0) return;
    e.preventDefault();
    const next = fields[index+(e.shiftKey ? -1 : 1)];
    if (next){ next.focus(); next.select(); }
    return;
  }
  if (e.key === 'Escape' && e.target.matches('[data-identification-search]')){
    const box = document.querySelector(
      `[data-identification-results="${CSS.escape(e.target.dataset.identificationSearch)}"]`
    );
    if (box) box.hidden = true;
    e.target.blur();
    return;
  }
  if (e.key === 'Escape' && e.target.matches('[data-quality-search]')){
    const box = document.querySelector(`[data-quality-results="${CSS.escape(e.target.dataset.qualitySearch)}"]`);
    if (box) box.hidden = true;
    e.target.blur();
    return;
  }
  if (e.key !== 'Enter' || !e.target.matches('[data-assay-product]')) return;
  e.preventDefault();
  applyAssayProduct(e.target.value);
});


/* ---------------------------------------------------------------- 启动 */

load();
build();
window.LedgerLink?.init();
