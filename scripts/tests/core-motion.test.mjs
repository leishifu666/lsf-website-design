// Synthetic receipts test the evidence rules; they do not assert a live browser visit.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,cp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prototypeFixture} from './fixtures/a-prototype.mjs';
import {surveyFixture} from './fixtures/source-survey.mjs';
import {componentReuseFixture} from './fixtures/component-reuse.mjs';
import {inspectAReference} from '../lib/a-reference.mjs';
import {checkProductTrace} from '../lib/source-survey.mjs';
import {inspectAssetsPlan} from '../lib/assets-plan.mjs';

async function setup(t) {
  const site = await mkdtemp(join(tmpdir(),'lsf-core-motion-'));
  t.after(()=>rm(site,{recursive:true,force:true}));
  const {contract,inventory} = await prototypeFixture(site);
  const {survey,stage,topology} = await surveyFixture(site,contract);
  return {site,contract,inventory,survey,stage,topology,
    save:(file,value)=>writeFile(join(site,file),JSON.stringify(value)),
    read:file=>readFile(join(site,file),'utf8').then(JSON.parse),
    check:stage=>inspectAReference(site,{stage,reference:contract.source,requirePrototype:true,requireSurvey:true,requireCore:true})};
}
const ok = result=>assert.deepEqual(result.problems,[]);
const bad = (result,pattern)=>assert.match(result.problems.join('\n'),pattern);

async function component(f,interaction,data) {
  const c=f.survey.categories.find(c=>c.id==='component');
  f.survey.categories.push({...c,scope:['credits']});
  Object.assign(c,{scope:['intro'],status:'已测量'});
  const id='demo', assertions=Object.keys(data).filter(r=>!['ms','input'].includes(r)).map(role=>({
    role,property:role,grade:'measured',source:{file:'ref/component-original.json',pointer:'/'+role}
  }));
  const b={...f.survey.behaviors[0],category:'component',interaction,id,assertions};
  f.survey.behaviors.push(b);
  for (const side of ['original','built']) await f.save('ref/component-'+side+'.json',{
    behavior:id,side:side==='original'?'reference':'implementation',viewport:[1440,900],...data
  });
  await componentReuseFixture(f.site);
  await f.stage('paired');
  return b;
}

test('动效必须由真实时钟和过程读数支持，不能拿时长、悬停或单帧代替拖动',async t=>{
  const f=await setup(t), b=f.survey.behaviors[0];
  const run=await f.read('ref/drag-original.json');
  const capture=await f.read(run.capture);
  await f.save(run.capture,{...capture,clock:'virtual'});
  bad(await f.check('source'),/真实时钟/);
  await f.save(run.capture,capture);
  for (const [change,pattern] of [[{motion:200000},/序列/],[{motion:[0,0,1]},/中间变化/],
      [{input:['hover btn','leave']},/实际操作步骤/]]) {
    await f.save('ref/drag-original.json',{...run,...change});
    bad(await f.check('source'),pattern);
  }
  b.assertions.pop();await f.stage('source');bad(await f.check('source'),/缺同输入实测序列 motion/);
});

test('原站区块的独立 ID 控件不能整批排除，清空汇总选择器也不能绕过现场记录',async t=>{
  const f=await setup(t), entries=f.topology.entries;
  entries.find(e=>e.id==='intro').selector='#demo';
  entries.push({...entries[1],id:'play',kind:'control',selector:'#play',sectionSelector:'#demo',label:'试用'});
  const row={entries:['play'],disposition:'out-of-scope',reason:'排除全部按钮'};
  f.survey.coverage.push(row);
  const path='ref/scout/runs/test/states/entry/discovery.json';
  await f.save(path,{...await f.read(path),entries});
  delete entries.at(-1).sectionSelector;
  await f.save('ref/scout/topology.json',f.topology);
  await f.stage('source');bad(await f.check('source'),/intro 有 1 个控件.*试用/);
  Object.assign(row,{section:'intro',exclusion:{file:'ref/exclusions.json',pointer:'/ids'}});
  await f.save('ref/exclusions.json',{ids:['play'],reason:'用户明确移除此入口'});
  await f.stage('source');ok(await f.check('source'));
  Object.assign(row,{disposition:'included',behavior:'drag'});delete row.exclusion;
  await f.stage('source');ok(await f.check('source'));
  f.survey.categories.find(c=>c.id==='pointer').scope='*';
  f.survey.categories=f.survey.categories.filter(c=>c.id!=='pointer'||c.scope==='*');
  await f.stage('source');bad(await f.check('source'),/pointer 范围覆盖过大.*credits/);
});

test('四个标签不证明内容切换，切换也须在同输入下恢复',async t=>{
  const f=await setup(t);
  const b=await component(f,'tabs',{input:['click tab 2','click tab 1'],ms:[0,400,900],selected:[1,2,1],panel:['a','b','a']});
  ok(await f.check('paired'));
  const path='ref/component-built.json', run=await f.read(path);
  await f.save(path,{...run,input:['click tab 3','click tab 1']});
  bad(await f.check('paired'),/操作步骤/);
  await f.save(path,{...run,panel:['a','a','a']});bad(await f.check('paired'),/成品实测值/);
  for(const side of ['original','built']) await f.save('ref/component-'+side+'.json',
    {...await f.read('ref/component-'+side+'.json'),count:4,panel:['a','a','a']});
  bad(await f.check('source'),/panel 未证明/);
  b.assertions=[{property:'count',grade:'measured',source:{file:'ref/component-original.json',pointer:'/count'}}];
  await f.stage('paired');bad(await f.check('paired'),/selected、panel/);
});

test('问答须记录两项开合及高度变化，成品改成互斥不能蒙混通过',async t=>{
  const f=await setup(t);
  const b=await component(f,'accordion',{input:['click q1','click q2','click q2','click q1'],ms:[0,400,800,1200,1600],
    expanded:[[],[1],[1,2],[1],[]],extent:[0,80,160,80,0]});
  ok(await f.check('paired'));
  const path='ref/component-built.json';
  await f.save(path,{...await f.read(path),expanded:[[],[1],[2],[],[1]]});
  bad(await f.check('paired'),/expanded.*成品实测值/);
  for(const side of ['original','built']) await f.save('ref/component-'+side+'.json',{expanded:true});
  b.assertions.splice(1);await f.stage('paired');bad(await f.check('paired'),/缺同输入实测序列 extent/);
});

test('不能用一句无效果覆盖多个区块的六类输入',async t=>{
  const f=await setup(t);
  await f.save('ref/input-observations.json',{observations:['已测量，全部无效果']});
  bad(await f.check('source'),/hover 无效果缺分区输入和前后观察：intro、credits/);
});

test('滚轮单步可以瞬移，响应仍须有中间读数并实测反向',()=>{
  const op={id:'turn',kind:'scroll',target:'.ring',section:'intro'};
  const run={behavior:op.id,target:op.target,side:'implementation',input:['wheel +300','wheel -300'],
    viewport:[1440,900],ms:[0,100,500,1000,1500],scroll:[0,300,300,0,0],motion:[0,-1,-6,-2,0]};
  assert.deepEqual(checkProductTrace(op,run),[]);
  assert.match(checkProductTrace(op,{...run,scroll:[0,300,300,300,300]}).join(),/反向/);
  assert.match(checkProductTrace(op,{...run,motion:[0,-6,-6,0,0]}).join(),/中间变化/);
});

test('动态 A 必须先明确核心适用，unknown/blocked/漏字段均不能锁 source',async t=>{
  const f = await setup(t); ok(await f.check('source'));
  for (const status of ['unknown','blocked']) {
    f.survey.core_motion.status = status; await f.stage('source');
    bad(await f.check('source'),/尚未确认或受阻/);
  }
  f.survey.core_motion.status = 'none'; f.survey.core_motion.effects = [];
  await f.stage('source'); bad(await f.check('source'),/标志性动态序列/);
  delete f.survey.core_motion; await f.stage('source'); bad(await f.check('source'),/v36/);
});

test('代表样段只绑定选中核心，其余核心保留 source 观察并在 paired 验证',async t=>{
  const f = await setup(t);
  f.inventory.sequences.push({id:'scroll-scene',input:'scroll',states:['ready','middle','open']});
  await f.save(f.contract.inventory,f.inventory);
  const later = structuredClone(f.survey.behaviors[0]);
  Object.assign(later,{id:'scroll-scene',category:'scroll',trigger:'滚轮'});
  later.assertions = ['scroll','motion'].map(role=>({property:role,role,grade:'measured',source:{file:'ref/later-original.json',pointer:'/'+role}}));
  f.survey.behaviors.push(later);
  f.survey.categories.find(c=>c.id === 'scroll').status = '已测量';
  f.survey.core_motion.effects.push({id:'later',behavior:'scroll-scene',assets:['gate']});
  for (const side of ['original','built']) {
    const run = await f.read('ref/drag-'+side+'.json');
    const dir='ref/animation/scroll-'+side;
    await cp(join(f.site,'ref/animation/'+side),join(f.site,dir),{recursive:true});
    const capture=await f.read(run.capture);
    run.capture=dir+'/capture.json';
    await f.save(run.capture,{...capture,trigger:'scroll'});
    await f.save('ref/later-'+side+'.json',{...run,behavior:'scroll-scene',input:['wheel +300','wheel -300'],
      ms:[0,100,200,400,600],scroll:[0,150,300,150,0],motion:[0,0.5,1,0.5,0]});
  }
  await f.stage('source'); ok(await f.check('source'));
  await f.stage('prototype'); const sample = await f.check('prototype'); ok(sample);
  assert.deepEqual(sample.earlyBehaviors,['drag']);
  assert(!sample.survey.behaviors.find(b=>b.id==='scroll-scene').built);
  await componentReuseFixture(f.site); await f.stage('paired'); ok(await f.check('paired'));
  const full = await f.read('ref/source-survey.json'); delete full.behaviors[1].assertions[0].built;
  await f.save('ref/source-survey.json',full); bad(await f.check('paired'),/两侧须独立实测/);
});

test('五个源码组件不能抵核心模型；GLB 研究与 DOM 自写必须分开',async t=>{
  const f = await setup(t);
  await componentReuseFixture(f.site); ok(await inspectAssetsPlan(f.site));
  f.contract.samples.find(s=>s.id==='gate').original.values.resource = 'https://example.test/gate.glb';
  await f.save('ref/a-reference.json',f.contract);
  bad(await f.check('source'),/动态模型资源.*model-3d/);
  const b = f.survey.behaviors[0]; b.mechanism = 'model-3d';
  await f.stage('source'); bad(await f.check('source'),/缺模型几何/);
  b.assertions.push({property:'三角形数',role:'geometry',grade:'measured',source:{file:'ref/model-original.json',pointer:'/mesh/geometry/triangles'}});
  await f.save('ref/model-original.json',{mesh:{geometry:{triangles:2216}},renderer:{context:'webgl2'}});
  await f.save('ref/model-built.json',{mesh:{geometry:{triangles:2}},renderer:{context:'webgl2'}});
  await f.stage('source'); bad(await f.check('source'),/renderer/);
  b.assertions.push({property:'上下文',role:'renderer',grade:'measured',source:{file:'ref/model-original.json',pointer:'/renderer/context'}});
  await f.stage('source'); ok(await f.check('source'));
  await f.stage('prototype'); bad(await f.check('prototype'),/成品实测值/);
  await f.save('ref/model-built.json',{mesh:{geometry:{triangles:2216}},renderer:{context:'webgl2'}});
  ok(await f.check('prototype'));
});

test('WebGL 正常环境与 fallback 单独记录；双方降级不能满足主场景',async t=>{
  const f = await setup(t), b = f.survey.behaviors[0];
  b.mechanism = 'webgl'; b.variant = 'fallback';
  await f.stage('source'); bad(await f.check('source'),/fallback/);
  b.variant = 'primary';
  b.assertions.push({property:'上下文',role:'renderer',grade:'measured',source:{file:'ref/context-original.json',pointer:'/context'}});
  await f.save('ref/context-original.json',{context:'canvas2d'});
  await f.save('ref/context-built.json',{context:'canvas2d'});
  await f.stage('source'); bad(await f.check('source'),/正常环境.*fallback/);
  await f.save('ref/context-original.json',{context:'webgl2'}); await f.stage('prototype');
  bad(await f.check('prototype'),/成品实测值/);
  await f.save('ref/context-built.json',{context:'webgl2'}); ok(await f.check('prototype'));
});

test('静态 A 依据 none 仍走三阶段；静态 Canvas 线索不强制 Three',async t=>{
  const f = await setup(t);
  Object.assign(f.inventory,{sequences:[],static_reason:'停顿、滚动与输入后主体无动态变化'});
  f.inventory.states = f.inventory.states.filter(s=>['ready','credits'].includes(s.id));
  f.inventory.samples = f.inventory.samples.filter(s=>s.kind!=='asset'); f.inventory.absent={asset:'文字与静态 Canvas 背景'};
  f.contract.states = f.contract.states.filter(s=>f.inventory.states.some(i=>i.id===s.id));
  f.contract.samples = f.contract.samples.filter(s=>f.inventory.samples.some(i=>i.id===s.id));
  await f.save(f.contract.inventory,f.inventory); await f.save('ref/a-reference.json',f.contract);
  for (const side of ['original','built']) {
    const path=f.contract.prototype[side], record=await f.read(path), heading=record.probes[1];
    record.probes=[{...heading,id:'article',role:'scene'},heading]; await f.save(path,record);
  }
  Object.assign(f.survey.sections[0],{states:['ready'],samples:['ink','space'],assetsAbsent:'文字与静态 Canvas 背景'});
  f.survey.behaviors=[];
  for (const c of f.survey.categories) c.status='已确认无此效果';
  f.survey.core_motion={status:'none',reason:'真实输入不产生场景动画，Canvas 只画固定背景',basis:'ref/input-observations.json',effects:[]};
  await f.save('ref/input-observations.json',{...await f.read('ref/input-observations.json'),canvases:[{width:1440,height:900}]});
  for (const phase of ['source','prototype']) {await f.stage(phase);ok(await f.check(phase));}
  await componentReuseFixture(f.site); await f.stage('paired'); ok(await f.check('paired'));
});
