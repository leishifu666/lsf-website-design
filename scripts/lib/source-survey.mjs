import { inspectSectionLayout } from './section-layout.mjs';
import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const behaviorCategories = ['load', 'scroll', 'hover', 'pointer', 'component', 'navigation'];
const observed = ['已测量', '已实现', '已验证'];
const sourceStatus = status => observed.includes(status) ? '已测量' : status;
const text = s => typeof s === 'string' && s.trim().length > 0;
const demand = (valid, message) => { if (!valid) throw Error('逐区块取证：' + message); };
const resolved = built => ['match','adapted','fixed'].includes(built?.verdict);
const list = a => Array.isArray(a) && a.length > 0;
const fields = (obj, keys) => keys.every(key => text(obj?.[key]) || Number.isFinite(obj?.[key]));
const relevant = e => ['page', 'anchor', 'section', 'control', 'overlay', 'template'].includes(e.kind);

export function draftSourceSurvey(topology, topologyPath = 'ref/scout/topology.json') {
  const entries = topology.entries.filter(relevant);
  const sections = entries.filter(e => e.kind === 'section');
  if (!sections.length && entries.length) sections.push(entries.find(e => e.kind === 'page') ?? entries[0]);
  return {
    version: 1, topology: topologyPath,
    coverage: entries.map(e => ({ entries: [e.id], disposition: 'pending',
      section: sections.includes(e) ? e.id : '', reason: '' })),
    sections: sections.map(e => ({ id: e.id, spec: '', states: [], samples: [], layout:{state:'', file:''} })),
    categories: behaviorCategories.map(id => ({ id, scope: '*', status: '未检查', basis: '', observation: '' })),
    core_motion: {status:'unknown',reason:'尚未实测核心动态是否适用',basis:'',effects:[]},
    behaviors: []
  };
}

function uniqueRows(rows, label) {
  demand(Array.isArray(rows), '缺 ' + label + ' 清单');
  const index = new Map();
  for (const row of rows) {
    demand(text(row?.id) && !index.has(row.id), label + ' ID 为空或重复：' + row?.id);
    index.set(row.id, row);
  }
  return index;
}

async function checkTopology(survey, reference, evidence) {
  const topology = JSON.parse(await evidence(survey.topology, true));
  const expected = new URL(reference);
  expected.hash = '';
  demand(topology.kind === 'reference-discovery' && topology.schemaVersion === 1 &&
    new URL(topology.sourceUrl).href === expected.href &&
    list(topology.states) && list(topology.entries), '缺同一主参考的真实侦察；运行 start-reference.mjs');
  const discovered = new Map(), visited = new Set(), visibleAnchors = new Set(), visibleSections = new Set();
  const actualNodes = new Map();
  for (const state of topology.states) {
    const dir = posix.join(posix.dirname(survey.topology), state.path);
    const records = JSON.parse(await evidence(posix.join(dir, 'discovery.json'), true));
    const manifest = JSON.parse(await evidence(posix.join(dir, 'manifest.json'), true));
    demand(new URL(manifest.url).origin === new URL(reference).origin, state.path + ' 不是同源现场记录');
    const opened = new URL(manifest.url);
    opened.hash = '';
    if (!manifest.errors?.some(e => e.phase === 'action-or-ready')) visited.add(opened.href);
    for (const entry of records.entries ?? []) {
      const signature = JSON.stringify([entry.kind,entry.url,entry.sourceUrl]);
      discovered.set(entry.id,signature);
      if (['section','control','overlay'].includes(entry.kind) && !actualNodes.has(entry.id))
        actualNodes.set(entry.id,entry);
      if (entry.kind === 'anchor' && entry.targetInView) visibleAnchors.add(entry.url);
      if (entry.kind === 'section' && entry.inViewport) visibleSections.add(entry.id);
      if (entry.kind === 'section' && entry.domId && entry.inViewport) {
        const target = new URL(entry.sourceUrl);
        target.hash = entry.domId;
        visibleAnchors.add(target.href);
      }
    }
  }
  const entries = uniqueRows(topology.entries.filter(relevant), '侦察发现');
  // Template groups may be an aggregate over several actual browser observations.
  for (const entry of entries.values()) {
    demand(discovered.get(entry.id) === JSON.stringify([entry.kind,entry.url,entry.sourceUrl]) || (entry.kind === 'template' && list(entry.members) &&
      entry.members.every(id => discovered.has(id))), entry.id + ' 缺现场 discovery.json 对应条目');
  }
  const listed = new Set(topology.entries.map(e => e.id));
  for (const id of discovered.keys()) demand(listed.has(id),
    'topology 遗漏现场记录 ' + id);
  return {entries,actualNodes,visited,visibleAnchors,visibleSections};
}

async function verifyCoverage(survey, {entries,visited,visibleAnchors,visibleSections}, sections, paired, gaps, evidence) {
  demand(list(survey.coverage), '缺发现路径与范围裁定');
  const covered = new Set(), included = new Set(), sourceSections = new Set();
  for (const row of survey.coverage) {
    demand(list(row.entries) && ['included','template','out-of-scope','blocked'].includes(row.disposition),
      '仍有未处理的发现项 ' + row.entries);
    if (row.disposition !== 'included') demand(text(row.reason), row.entries + ' 须说明归类、范围或阻塞依据');
    if (row.disposition === 'blocked') gaps.push(row.entries.join(',') + '：' + row.reason);
    if (['included','template'].includes(row.disposition)) {
      demand(sections.has(row.section), row.entries + ' 须链接实际区块');
      if (row.disposition === 'included') included.add(row.section);
    }
    for (const id of row.entries) {
      demand(entries.has(id) && !covered.has(id), '发现项重复或不存在 ' + id);
      covered.add(id);
      if (row.disposition === 'included' && ['page','anchor'].includes(entries.get(id).kind)) {
        const destination = new URL(entries.get(id).url);
        destination.hash = '';
        demand(visited.has(destination.href), id + ' 的目标页面尚未实看；补侦察、按模板归类或说明范围/受阻');
      }
      const entry = entries.get(id);
      const unseen = (entry.kind === 'anchor' && !visibleAnchors.has(entry.url)) ||
        (entry.kind === 'section' && !visibleSections.has(id));
      if (row.disposition === 'included' && unseen) {
        demand(text(row.witness?.file), id + ' 的章节目标尚未出现在视口，补实际进入的 scout 状态或激活章节 witness');
        demand(row.witness.file !== survey.topology && !/(^|\/)discovery\.json$/.test(row.witness.file),
          id + ' 发现了链接不能证明已进入对应章节');
        const value = jsonValue(JSON.parse(await evidence(row.witness.file,true)),row.witness.pointer);
        const hash = new URL(entry.url).hash;
        const targets = entry.kind === 'anchor' ? [entry.id,entry.url,hash,decodeURIComponent(hash.slice(1))] :
          [entry.id,entry.domId,entry.selector];
        demand(text(value) && targets.includes(value), id + ' 的现场激活章节与目标不一致');
      }
      if (entries.get(id).kind === 'section' && row.disposition === 'included') {
        demand(!sourceSections.has(row.section), row.section + ' 合并了多个不同原站区块；重复模板须单列归类依据');
        sourceSections.add(row.section);
      }
    }
  }
  for (const id of entries.keys()) demand(covered.has(id), '遗漏原站路径/章节 ' + id);
  for (const id of sections.keys()) demand(included.has(id), id + ' 缺已实看的代表项；模板归类不能替代代表页/区块');
  demand(included.size, '没有实际纳入范围的区块');
  if (paired) demand(!gaps.length, '仍有受阻发现项：' + gaps.join('、'));
}

function checkSections(sections, inventory, paired) {
  const states = uniqueRows(inventory.states, '状态'), samples = uniqueRows(inventory.samples, '样本');
  const used = new Set();
  for (const s of sections.values()) {
    demand(text(s.spec) && list(s.states) && s.states.every(id => states.has(id)), s.id + ' 缺原站静态规格或有效截图状态');
    demand(list(s.samples) && s.samples.every(id => samples.has(id) && s.states.includes(samples.get(id).state)),
      s.id + ' 缺本区块对应的样式或素材样本');
    demand(s.samples.some(id => samples.get(id).kind === 'asset') || text(s.assetsAbsent),
      s.id + ' 须关联原站素材或说明无独立素材');
    s.states.forEach(id => used.add(id));
    if (paired) demand(resolved(s.built) && fields(s.built, ['locator','difference','action']),
      s.id + ' 须写成品定位、静态与动态差异、修复或保留依据');
  }
  for (const id of states.keys()) demand(used.has(id), '原站状态未归入区块 ' + id);
}

function jsonValue(json, pointer) {
  demand(text(pointer) && pointer.startsWith('/'), '读数须用 / 开头的 JSON pointer 定位');
  let value = json;
  for (const token of pointer.slice(1).split('/')) {
    const key = token.replaceAll('~1','/').replaceAll('~0','~');
    demand(value != null && Object.hasOwn(value, key), '找不到证据读数 ' + pointer);
    value = value[key];
  }
  demand(value !== null && (Array.isArray(value) ? value.length : typeof value !== 'object'), '须定位实际标量或非空采样数组 ' + pointer);
  demand(!/\/(result|status|verdict|observation)$/.test(pointer), '结果标签不能替代实际读数 ' + pointer);
  const scalar = v => ['string','boolean','number'].includes(typeof v);
  demand(scalar(value) || (Array.isArray(value) && value.flat(Infinity).every(scalar)),
    '请定位原始属性值而非报告对象 ' + pointer);
  return value;
}

function matches(a, b, tolerance) {
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v,i) => matches(v,b[i],tolerance));
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a-b) <= tolerance;
  if (tolerance && typeof a === 'string' && typeof b === 'string') {
    const numberWithUnit = /^(-?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i;
    const left = numberWithUnit.exec(a), right = numberWithUnit.exec(b);
    if (left && right && left[2] === right[2]) return Math.abs(Number(left[1])-Number(right[1])) <= tolerance;
  }
  return isDeepStrictEqual(a,b);
}

const preview = value => Array.isArray(value) && value.length > 16 ?
  {count:value.length,first:value.slice(0,4),last:value.slice(-4)} : value;

// Check children of retained sections, including controls below the fold. Scout's
// rendered flag describes sections only. Never infer an action from a label.
async function auditControls(survey, entries, behaviors, jsonRecord, issues) {
  const rows = new Map(survey.coverage.flatMap(row => row.entries.map(id => [id,row])));
  const regions = [...entries.values()].filter(e => e.kind === 'section' && text(e.selector) &&
    ['included','template'].includes(rows.get(e.id)?.disposition)).sort((a,b) => b.selector.length-a.selector.length);
  const missing = new Map();
  for (const e of entries.values()) {
    if (!['control','overlay'].includes(e.kind)) continue;
    const row = rows.get(e.id);
    const parent = regions.find(s => s.sourceUrl === e.sourceUrl &&
      (e.sectionSelector ? e.sectionSelector===s.selector : e.selector?.startsWith(s.selector+' > ')));
    const section = parent ? rows.get(parent.id).section : row.section;
    if (row.disposition === 'blocked') continue;
    if (row.disposition === 'out-of-scope') {
      if (!parent) continue;
      if (row.section === section && text(row.exclusion?.file) && text(row.exclusion.pointer) &&
          ![survey.topology,'ref/source-survey.json'].includes(row.exclusion.file)) {
        const record = await jsonRecord(row.exclusion.file,true);
        const excluded = jsonValue(record,row.exclusion.pointer);
        if (Array.isArray(excluded) && excluded.includes(e.id) && text(record.reason)) continue;
      }
    } else {
      const b = behaviors.get(row.behavior);
      if (b && b.section === section && row.section === section && b.status !== '受阻' &&
          ['component','navigation','pointer'].includes(b.category)) continue;
    }
    if (!missing.has(section)) missing.set(section,[]);
    missing.get(section).push(e.id+' '+String(e.label??'').slice(0,36));
  }
  for (const [section,ids] of missing) issues.push(section+' 有 '+ids.length+' 个控件或弹层未关联本区块行为或独立排除依据：'+ids.slice(0,3).join('、'));
}

// Each role points to measured channels in one time-aligned run, never to
// labels, counts or final verdicts. The ordinary pair comparison still applies.
const channels = {
  load:['motion'], scroll:['scroll','motion'], hover:['feedback'], pointer:['feedback'],
  navigation:['destination'], tabs:['selected','panel'], accordion:['expanded','extent'],
  preview:['preview','destination'], carousel:['motion'], toggle:['expanded'], action:['output']
};
// Same action names as replay-behavior, with tap/swipe for touch probes.
function checkActions(kind, input) {
  const actions = input.map(s=>s.trim().split(/\s+/)[0]);
  const has = (...choices)=>actions.some(a=>choices.includes(a));
  const switches = actions.filter(a=>['click','tap','key','hover','swipe','link','back','move'].includes(a)).length;
  switch (kind) {
    case 'load': return has('visit','direct','reload','load');
    case 'scroll': return actions.filter(a=>['wheel','scroll','swipe','key','drag'].includes(a)).length>=2;
    case 'hover': return actions.some((a,i)=>['hover','move'].includes(a) && actions.slice(i+1).some(v=>['leave','move'].includes(v)));
    case 'pointer': return has('move','drag','down','tap','swipe','touch');
    case 'navigation': return has('link','direct','click','tap','key','forward') && actions.slice(1).some(a=>['back','link','click','tap','key','direct'].includes(a));
    case 'tabs': case 'toggle': return switches>=2;
    case 'preview': case 'accordion': return switches>=3;
    case 'carousel': return has('wait','load','visit','scroll','wheel','drag','swipe','click','tap','key');
    case 'action': return has('click','tap','key','down','drag','input','change','submit','select');
  }
}
async function checkCapture(run, src, reference, jsonRecord, evidence, kind) {
  const dir = posix.dirname(run.capture);
  const capture = await jsonRecord(run.capture,src);
  const {frames} = await jsonRecord(posix.join(dir,'frame-state.json'),src);
  if (capture.clock!=='real' || !text(capture.url) || !text(capture.trigger) ||
      (kind==='scroll' && capture.trigger!=='scroll') ||
      (kind==='pointer' && !['move','drag','click','hover'].includes(capture.trigger)) ||
      (src && new URL(capture.url).origin!==new URL(reference).origin) ||
      !isDeepStrictEqual([capture.viewport?.width,capture.viewport?.height],run.viewport) ||
      !Array.isArray(frames) || frames.length<3) return false;
  const samples = [frames[0],frames[Math.floor(frames.length/2)],frames.at(-1)];
  if (frames.some((f,i)=>f?.clockMode!=='real' || f.frameId!==i || !Number.isFinite(f.estimatedTriggerTimeMs) ||
        (i>0 && f.estimatedTriggerTimeMs<=frames[i-1].estimatedTriggerTimeMs) || !/^frames\/\d+\.png$/.test(f.file)) ||
      new Set(samples.map(f=>f.file)).size!==3) return false;
  // The source lock includes evidence in read order. Do not race these reads.
  const images = [];
  for (const f of samples) images.push(await evidence(posix.join(dir,f.file),src));
  return images.every(data=>data.subarray(0,8).toString('hex')==='89504e470d0a1a0a') &&
    images.some(data=>!data.equals(images[0]));
}

// Source and product measurements share the same channel semantics. Only A
// requires matching two independent runs and original capture artifacts.
function checkSeries(kind,series,side,fail) {
  for (const [role,v] of Object.entries(series)) {
    const distinct=new Set(v.map(x=>JSON.stringify(x))).size;
    const sameEnds=isDeepStrictEqual(v[0],v.at(-1));
    if (['motion','scroll','extent'].includes(role)) {
      // A single browser wheel step can jump 0 → 300 → 0. The rendered
      // response still needs a real intermediate value in the motion channel.
      if (!v.every(Number.isFinite) || distinct<(role==='motion'?3:2)) fail(side+' '+role+' 缺实际起点、中间变化或终点读数');
      if (role==='scroll' && (!v.some((x,i)=>i && x<v[i-1]) || !v.some((x,i)=>i && x>v[i-1]))) fail(side+' 滚动缺反向输入');
    } else if (role==='destination' && kind==='preview') {
      if (!v.every(text) || distinct!==1) fail(side+' 原地预览改变了页面位置');
    } else {
      const scalar=x=>text(x)||Number.isFinite(x);
      const valid=role==='expanded' ? v.every(x=>Array.isArray(x)&&x.every(scalar)) :
        role==='destination' ? v.every(text) : v.every(scalar);
      if (!valid || distinct<(role==='preview'?3:2) ||
          (!['load','action','pointer','carousel'].includes(kind) && !sameEnds)) fail(side+' '+role+' 未证明状态变化、切回或恢复');
    }
  }
  if (kind==='tabs' && series.panel && series.selected &&
      !series.selected.some((x,i)=>x!==series.selected[0] && series.panel[i]!==series.panel[0])) fail(side+' 选中项与内容没有联动');
  if (kind==='accordion' && series.expanded && new Set(series.expanded.flat()).size<2)
    fail(side+' 须依次打开两项，记录共存或互斥及关闭过程。单个开关用 toggle');
}

function validSchedule({ms,viewport,input}) {
  return list(ms) && ms.length>=2 && ms.every((t,i)=>Number.isFinite(t) && (!i || t>ms[i-1])) &&
    list(input) && input.every(text) && Array.isArray(viewport) && viewport.length===2 &&
    viewport.every(v=>Number.isInteger(v)&&v>0);
}

export function checkProductTrace(operation,run,{reviewOnly=false}={}) {
  const {id,kind,target}=operation;
  const issues=[],fail=note=>issues.push(id+'：'+note);
  if (!text(id)||!text(target)||!text(operation.section)||(!Object.hasOwn(channels,kind)&&kind!=='static'))
    return ['操作清单缺 id、section、target 或受支持的 kind'];
  if (!run || run.behavior!==id || run.target!==target || run.side!=='implementation' || !validSchedule(run))
    return [id+' 缺同一对象的成品实测、视口、输入或递增采样时间'];
  if (kind==='static') {
    if (!text(operation.reason)||!run.input.some(a=>/^(wheel|scroll|move|key|swipe|hover)\b/.test(a)) ||
        !Array.isArray(run.feedback)||run.feedback.length!==run.ms.length||!run.feedback.every(text)||
        new Set(run.feedback).size!==1) fail('静态页面须有静止原因、实际输入与保持不变的连续读数');
    return issues;
  }
  if (!checkActions(kind,run.input)) fail('缺实际触发与恢复步骤 '+kind);
  // A reviewer can document a reproducible broken interaction. Never treat
  // that as a successful implementation or ask them to invent a state change.
  if (reviewOnly && run.defect) {
    if (!text(run.defect.expected)||!text(run.defect.actual)||run.defect.expected===run.defect.actual||
        !Array.isArray(run.observed)||run.observed.length!==run.ms.length||!run.observed.every(text))
      fail('故障复现须写预期、实际差异和按时序观察到的状态');
    return issues;
  }
  if (run.defect) fail('制作交付前须修复并复测已知问题');
  const required=new Set(channels[kind]);
  if (operation.animated===true) required.add('motion');
  const series={};
  for(const role of required) {
    if (!Array.isArray(run[role])||run[role].length!==run.ms.length) fail('缺逐点对应 ms 的 '+role+' 读数');
    else series[role]=run[role];
  }
  checkSeries(kind,series,'成品',fail);
  return issues;
}

async function auditRun(b, roles, compare, core, reference, jsonRecord, evidence, issues) {
  const kind = b.category === 'component' ? b.interaction : b.category;
  const label = b.section+'/'+b.id;
  const fail = note => issues.push(label+'：'+note);
  if (!Object.hasOwn(channels,kind) || (b.category==='component' && behaviorCategories.includes(kind))) {
    fail('组件缺 interaction 和实测过程。tabs 须切换内容并切回，accordion 须核对连续开合，数量或布尔值无效');
    return;
  }
  const required = new Set(core && kind==='pointer' ? ['motion'] : channels[kind]);
  if (core || b.animated === true) required.add('motion');
  const absent = [...required].filter(role => !roles.get(role)?.some(r=>r.grade==='measured'));
  if (absent.length) {
    fail('缺同输入实测序列 '+absent.join('、')+'，不能只比时长、数量或布尔值'+(core?'。核心动效须附真实时钟连续采集':''));
    return;
  }
  let original;
  for (const side of compare ? ['reference','implementation'] : ['reference']) {
    const src = side==='reference', refs = new Map();
    for (const role of required) {
      const row = roles.get(role).find(r=>r.grade==='measured');
      refs.set(role,src ? row.ref : row.built);
    }
    const file = refs.values().next().value.file;
    const run = await jsonRecord(file,src);
    const {ms,viewport,input} = run;
    if (run.side!==side || run.behavior!==b.id || !validSchedule(run)) {
      fail(side+' 缺本行为的侧别、视口、输入步骤或递增的毫秒采样时间'); continue;
    }
    if (!checkActions(kind,input)) fail(side+' 输入缺 '+kind+' 的实际操作步骤，按回放动作名记录触发与恢复');
    if (src) original=run;
    else if (original && (!isDeepStrictEqual(input,original.input) || !isDeepStrictEqual(viewport,original.viewport) ||
      !matches(original.ms,ms,original.timeToleranceMs??0))) fail('两侧视口、操作步骤或输入相对时间不一致');
    if (src && run.timeToleranceMs!=null && !(Number.isFinite(run.timeToleranceMs) && run.timeToleranceMs>=0 &&
        run.timeToleranceMs < ms.at(-1)-ms[0] && text(run.timeBasis))) fail('采样时间容差缺少重复实测依据或超出行程');
    if (core) {
      if (!text(run.capture) || posix.basename(run.capture)!=='capture.json' ||
          (!src && posix.normalize(run.capture)===posix.normalize(original?.capture??'')) ||
          !await checkCapture(run,src,reference,jsonRecord,evidence,kind)) {
        fail(side+' 核心动效缺独立的真实时钟原始采集文件');
      }
    }
    const series={};
    for (const [role,ref] of refs) {
      const v=run[role];
      if (ref.file!==file || ref.pointer!=='/'+role || !Array.isArray(v) || v.length!==ms.length) {
        fail(side+' '+role+' 须指向同次运行独立的 /'+role+' 序列，并逐项对应 ms');continue;
      }
      series[role]=v;
    }
    checkSeries(kind,series,side,fail);
  }
}

async function compareAssertions(behavior, compare, evidence, jsonRecord, reserved, outputs, requireCore = false) {
  demand(list(behavior.assertions), behavior.id + ' 缺可追溯的行为断言');
  const roles = new Map();
  let sampled = false;
  for (const item of behavior.assertions) {
    const label = behavior.id + '/' + item.property;
    demand(text(item.property) && ['direct','measured','fitted','unknown'].includes(item.grade), label + ' 缺断言来源等级');
    if (['fitted','unknown'].includes(item.grade)) demand(text(item.note), label + ' 须说明拟合所依测点或尚未确认的事实');
    if (item.grade === 'unknown') {
      demand(!item.critical && !item.role,label + ' 关键输出尚未确认');
      continue;
    }
    const tolerance = item.tolerance ?? 0;
    demand(Number.isFinite(tolerance) && tolerance >= 0, label + ' 容差无效');
    async function reading(ref, original) {
      demand(text(ref?.file) && !reserved.has(ref.file), label + ' 须定位实际观测文件');
      if (item.grade === 'direct' && text(ref.excerpt)) {
        demand((await evidence(ref.file,original)).toString().includes(ref.excerpt),label + ' 文件中找不到所引源码');
        return {value:ref.excerpt};
      }
      const record = await jsonRecord(ref.file,original);
      let stepIndex;
      if (record.side) demand(record.side === (original ? 'reference' : 'implementation'), label + ' 运行记录侧别不符');
      if (record.side && Array.isArray(record.experiments)) {
        const frame = /^\/experiments\/(\d+)\/steps\/(\d+)\/frames\/(\d+)\//.exec(ref.pointer);
        const summary = /^\/(direct|measured|fitted)\/(\d+)\//.exec(ref.pointer);
        let exp;
        if (frame && item.grade === 'measured') {
          exp = record.experiments[frame[1]];
          stepIndex = Number(frame[2]);
        } else if (summary && summary[1] === item.grade) {
          const row = record[summary[1]]?.[summary[2]];
          exp = record.experiments.find(e => e.id === row?.experimentId);
          stepIndex = row?.step;
        }
        demand(exp?.id === behavior.id && exp.category === behavior.category &&
          exp.steps[stepIndex]?.status === 'ok' && /^[a-f\d]{64}$/.test(record.planSha256),
          label + ' 须按真实来源等级定位该行为的成功回放或派生读数');
      }
      return {value:jsonValue(record,ref.pointer), plan:record.planSha256, stepIndex};
    }
    const src = await reading(item.source,true);
    if (requireCore && item.role === 'renderer')
      demand(item.grade !== 'direct' && ['webgl','webgl2','webgpu'].includes(src.value), label + ' 须实测正常环境的 GPU 上下文；fallback 不能代替主场景');
    if (tolerance > 0) demand(text(item.note),label + ' 非零容差须说明原站采样误差依据');
    if (item.grade !== 'direct') sampled = true;
    const readingPair = {ref:item.source, value:src.value, grade:item.grade};
    if (item.role) {
      const values = roles.get(item.role) ?? [];
      values.push(readingPair);
      roles.set(item.role,values);
    }
    if (!compare) continue;
    demand(text(item.built?.file) && posix.normalize(item.built.file.replaceAll('\\','/')) !== posix.normalize(item.source.file.replaceAll('\\','/')), label + ' 两侧须独立实测');
    const built = await reading(item.built,false);
    readingPair.built = item.built;
    demand(src.plan === built.plan && src.stepIndex === built.stepIndex, label + ' 两侧回放输入计划不一致');
    const pair = {behavior:behavior.id,property:item.property,grade:item.grade,
      original:preview(src.value),built:preview(built.value),tolerance};
    demand(matches(src.value,built.value,tolerance), label + ' 成品实测值与原站锁定值不同：' +
      JSON.stringify(pair).slice(0,450) + '；修复后复测');
    outputs.push(pair);
  }
  demand(sampled, behavior.id + ' 缺 measured/fitted 的实际输出');
  if (behavior.mechanism === 'model-3d') {
    const geometry = roles.get('geometry') ?? [];
    demand(geometry.some(r => r.grade !== 'direct' && numeric(r.value) &&
      /geometry|mesh|triangles|vertices|vertex|positionAttribute|skeleton|bone|camera|quaternion|matrixWorld|drawElements/i.test(r.ref.pointer)), behavior.id + ' 缺模型几何、骨骼或相机的数值观测');
  }
  if (requireCore && ['model-3d','webgl','webgpu','shader'].includes(behavior.mechanism))
    demand((roles.get('renderer') ?? []).some(r => r.grade !== 'direct'), behavior.id + ' 缺正常环境 renderer 上下文实测；降级分支单列，不能据此确认原主场景');
  if (behavior.mechanism === 'scene-composite') {
    const layers = ['outgoing','incoming'].map(role => (roles.get(role) ?? []).filter(r => r.grade !== 'direct'));
    for (const layer of layers) demand(layer.some(r => numeric(r.value)) &&
      new Set(layer.flatMap(r => [r.value].flat())).size > 1, behavior.id + ' 两幕均须有过渡中的变化读数');
    for (const side of compare ? ['ref','built'] : ['ref']) {
      const key = r => r[side].file + ':' + r[side].pointer.replace(/\/frames\/\d+\//g,'/frames/*/');
      const keys = new Set(layers[0].map(key));
      demand(layers[1].every(r => !keys.has(key(r))), behavior.id + ' 两幕引用了同一图层读数');
    }
  }
  return roles;
}
const numeric = v => Array.isArray(v) ? list(v) && v.every(numeric) :
  Number.isFinite(v) || (text(v) && Number.isFinite(Number(v)));

async function checkCoreMotion(survey, inventory, contract, prototype, behaviors, sections, evidence, reserved) {
  const core = survey.core_motion;
  demand(core && ['required','none','unknown','blocked'].includes(core.status),
    '缺 core_motion 适用判断；旧台账保留，按 v36 补 status/reason/basis/effects 后从 source 重新核验');
  demand(text(core.reason),'core_motion 缺适用、无核心动态或受阻的实际依据');
  demand(!['unknown','blocked'].includes(core.status),'核心动态尚未确认或受阻：'+core.reason+'；补取证后重跑 source，不能默认跳过');
  demand(text(core.basis) && !reserved.has(core.basis),'core_motion.basis 须引用实际观察文件，清单不能自证');
  await evidence(core.basis,true);
  demand(Array.isArray(core.effects),'core_motion 缺 effects 清单');
  const probes = new Map((prototype?.original?.probes ?? []).map(p=>[p.id,p]));
  const dynamic = [...probes.values()].filter(p => p.mapping !== 'static');
  if (core.status === 'none') {
    demand(!core.effects.length && !inventory.sequences.length && !dynamic.length,
      'core_motion=none 与已实测的标志性动态序列或动态样段冲突；静态 Canvas/模型本身不要求核心动态');
    return new Set();
  }
  demand(core.effects.length,'核心动态 required 却未登记 effect');
  const ids = new Set(), used = new Set(), boundProbes = new Set();
  const samples = new Map(inventory.samples.filter(s=>s.kind === 'asset').map(s=>[s.id,s]));
  for (const effect of core.effects) {
    demand(text(effect.id) && !ids.has(effect.id) && text(effect.behavior) && !used.has(effect.behavior),'核心 effect ID 或 behavior 为空/重复');
    ids.add(effect.id); used.add(effect.behavior);
    const b = behaviors.get(effect.behavior), probe = probes.get(effect.probe);
    demand(b && observed.includes(b.status) && text(b.mechanism), effect.id+' 须绑定已实测行为和 mechanism，不能只列库名或研究文件');
    demand(b.variant !== 'fallback',effect.id+' 引用了 fallback 行为；降级分支另记，正常主场景仍须实测');
    const sequence = b.sequence ?? b.id;
    if (effect.probe != null) {
      demand(probe && probe.mapping !== 'static' && probe.role === 'scene',effect.id+' 缺关联的动态主场景样段 probe');
      demand(sequence === probe.sequence && probe.frames.some(f=>sections.get(b.section)?.states.includes(f.state)),
        effect.id+' 的行为、区块和样段不是同一动态序列');
      boundProbes.add(probe.id);
    } else demand(b.prototype !== true,effect.id+' 已选入代表样段却未关联 probe');
    demand(Array.isArray(effect.assets) && (effect.assets.length || text(effect.assetsAbsent)),effect.id+' 须关联资产样本或说明无独立素材');
    demand(new Set(effect.assets).size === effect.assets.length && effect.assets.every(id=>samples.has(id) && (!probe || probe.samples.includes(id)) && sections.get(b.section).samples.includes(id)),
      effect.id+' 的资源未关联本区块、asset 样本和样段');
    const resourceNames = [probe?.resource,probe?.locator,...effect.assets.map(id=>contract.samples.find(s=>s.id===id)?.original?.values?.resource)];
    if (resourceNames.some(file=>/\.(glb|gltf)(?:$|[?#])/i.test(file ?? '')))
      demand(b.mechanism === 'model-3d',effect.id+' 已关联动态模型资源，须核验 model-3d 运行输出；研究 GLB 后改用自写平面动画不能代替');
  }
  demand(boundProbes.size,'核心动态 required 至少选择一个真正核心 effect 的代表样段 probe；其余在 paired 对照');
  for (const probe of dynamic.filter(p=>p.role === 'scene')) demand(boundProbes.has(probe.id),'核心动态台账遗漏主场景样段 '+probe.id);
  return used;
}

export async function inspectSourceSurvey({ survey, inventory, contract, stage, prototype, evidence, requireCore = false }) {
  demand(survey.version === 1 && text(survey.topology), 'source-survey 版本或 topology 缺失');
  const paired = stage === 'paired', gaps = [], outputs = [], layouts = [], issues = [];
  // Many assertions point into the same pair of large replay files.
  const recent = new Map();
  async function jsonRecord(file, original) {
    const key = (original ? 'source:' : 'built:') + file;
    if (!recent.has(key)) {
      if (recent.size === 4) recent.delete(recent.keys().next().value);
      recent.set(key,JSON.parse(await evidence(file,original)));
    }
    return recent.get(key);
  }
  const sections = uniqueRows(survey.sections,'区块'), behaviors = uniqueRows(survey.behaviors,'行为');
  const entries = await checkTopology(survey,contract.source,evidence);
  await verifyCoverage(survey,entries,sections,paired,gaps,evidence);
  checkSections(sections,inventory,paired);
  for (const section of sections.values()) {
    const pair = await inspectSectionLayout(section,contract,paired,jsonRecord);
    if (pair) layouts.push(pair);
  }
  const audited = new Map(), measured = new Set();
  const reserved = new Set(['ref/source-survey.json','ref/a-reference.json',contract.inventory,survey.topology]);
  const coreBehaviors = requireCore ? await checkCoreMotion(survey,inventory,contract,prototype,behaviors,sections,evidence,reserved) : new Set();
  if (requireCore) await auditControls(survey,entries.actualNodes,behaviors,jsonRecord,issues);
  for (const c of survey.categories ?? []) {
    demand(behaviorCategories.includes(c.id) && text(c.observation) && text(c.basis), c.id + ' 缺六类审计的范围、观察或依据');
    demand(!reserved.has(c.basis), c.id + ' 请引用现场输入证据，清单不能自证');
    if (/\.json$/i.test(c.basis)) {
      const record = await jsonRecord(c.basis,true);
      if (c.status !== '受阻') {
        demand(!Array.isArray(record.entries) || !record.sourceUrl, c.id + ' 侦察目录不能证明输入后有无效果；请引用实际回放或人工观察记录');
        if (record.side && Array.isArray(record.experiments))
          demand(record.side === 'reference' && record.experiments.some(e => e.category === c.id && e.status === 'ok'),
            c.id + ' 缺该类别成功的原站回放');
      }
    } else await evidence(c.basis,true);
    const scope = c.scope === '*' ? [...sections.keys()] : c.scope;
    demand(list(scope) && scope.every(s => sections.has(s)), c.id + ' 的适用区块有误');
    demand(['已确认无此效果','已测量','受阻'].includes(sourceStatus(c.status)), c.id + ' 仍未检查');
    const related = [...behaviors.values()].filter(b => b.category === c.id && scope.includes(b.section));
    if (observed.includes(c.status)) {
      demand(related.length, c.id + ' 已测量却没有行为 ID');
      if (requireCore) {
        const missing = scope.filter(s=>!related.some(b=>b.section===s && observed.includes(b.status)));
        if (missing.length) issues.push(c.id+' 范围覆盖过大，以下区块没有对应行为：'+missing.join('、')+'。缩小 scope 并分别记录无效果或受阻依据');
      }
      if (paired) demand(c.status === '已验证', c.id + ' 尚未标为已验证');
      related.forEach(b => measured.add(b.id));
    } else if (c.status === '已确认无此效果') {
      demand(!related.length, c.id + ' 声称没有已登记行为');
      if (requireCore) {
        const record=/\.json$/i.test(c.basis) ? await jsonRecord(c.basis,true) : null;
        const tests=Array.isArray(record?.observations) ? record.observations : [];
        const missing=scope.filter(section=>!tests.some(o=>o?.category===c.id && o.section===section &&
          text(o.target) && list(o.input) && o.input.every(text) && text(o.before) && text(o.after)));
        if (missing.length) issues.push(c.id+' 无效果缺分区输入和前后观察：'+missing.join('、')+'。按证据格式补 observations');
      }
    } else {
      gaps.push(c.id + '：' + c.observation);
      if (paired) demand(false, c.id + ' 仍受阻');
    }
    for (const s of scope) {
      const key = c.id + '/' + s;
      demand(!audited.has(key), key + ' 范围重复');
      audited.set(key,c.status);
    }
  }
  for (const id of sections.keys()) for (const category of behaviorCategories)
    demand(audited.has(category + '/' + id), id + ' 缺六类行为审计 ' + category);

  const sequences = new Set(inventory.sequences.map(s => s.id));
  const sequenceOf = b => b.sequence ?? (sequences.has(b.id) ? b.id : null);
  for (const id of sequences) demand([...behaviors.values()].some(b => sequenceOf(b) === id &&
    observed.includes(b.status)), '原站转场未进入六类行为实测 ' + id);
  const earlySequences = new Set(prototype?.original.probes.map(p => p.sequence).filter(Boolean));
  const earlyBehaviors = [];
  const prototypeStates = new Set(prototype?.original?.probes.flatMap(p => p.frames.map(f => f.state)) ?? []);
  for (const b of behaviors.values()) {
    demand(sections.has(b.section) && behaviorCategories.includes(b.category), b.id + ' 缺所属区块或类别');
    if (b.status === '受阻') {
      demand(audited.get(b.category+'/'+b.section) === '受阻' && text(b.reason), b.id + ' 缺受阻范围或原因');
      continue;
    }
    demand(measured.has(b.id) && observed.includes(b.status), b.id + ' 未归入相应的已测量范围');
    demand(fields(b,['target','trigger','precondition']) && fields(b.states,['initial','transition','end']) &&
      fields(b.timing,['duration','delay','easing']) && fields(b.response,['exit','reverse','repeat','responsive']),
      b.id + ' 缺目标、触发/前置、初中终态、时序或退出/反向/重复/响应式观察');
    const sequence = sequenceOf(b);
    if (sequence) {
      const transition = inventory.sequences.find(s => s.id === sequence);
      demand(transition && transition.states.some(s => sections.get(b.section).states.includes(s)),
        b.id + ' 的序列不在所属区块');
    }
    if (b.prototype) demand(sections.get(b.section).states.some(id => prototypeStates.has(id)),
      b.id + ' 标记的样段行为不在早期样段区块');
    const early = b.prototype === true || earlySequences.has(sequence);
    if (early) earlyBehaviors.push(b.id);
    const focus = stage === 'prototype' && early;
    if (paired || focus) demand(b.status === '已验证' && resolved(b.built) && fields(b.built,['difference','action']), b.id + ' 须完成双边验证并记录差异处理');
    const roles = await compareAssertions(b, paired || focus, evidence,jsonRecord,reserved,outputs,coreBehaviors.has(b.id));
    if (requireCore) await auditRun(b,roles,paired || focus,coreBehaviors.has(b.id),contract.source,jsonRecord,evidence,issues);
  }
  for (const probe of prototype?.original.probes ?? []) {
    if (probe.mapping === 'static') continue;
    if (!/\.(glb|gltf)(?:$|[?#])/i.test(probe.resource) && !/\.(glb|gltf)(?:$|[?#])/i.test(probe.locator)) continue;
    const stateIds = probe.frames.map(f => f.state);
    demand([...behaviors.values()].some(b => b.mechanism === 'model-3d' && observed.includes(b.status) &&
      earlyBehaviors.includes(b.id) && sections.get(b.section).states.some(id => stateIds.includes(id))),
      probe.id + ' 已定位 3D 模型；须用样段运行时几何、相机或骨骼输出核对');
  }
  const source = {
    ...survey,
    sections:survey.sections.map(({built,...s}) => s),
    categories:survey.categories.map(c => ({...c,status:sourceStatus(c.status)})),
    behaviors:survey.behaviors.map(({built, assertions, ...b}) => ({...b,status:sourceStatus(b.status),
      assertions:assertions?.map(({built,...a}) => a)}))
  };
  return {source,gaps,earlyBehaviors,outputs,layouts,issues};
}
