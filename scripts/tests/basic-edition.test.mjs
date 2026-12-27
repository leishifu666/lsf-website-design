import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,access,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {skillRoot,readingPlan,reviewFiles} from '../lib/resources.mjs';

test('基础版安装器仅生成九个公开入口，移出的入口不可安装',async()=>{
  const temp=await mkdtemp(join(tmpdir(),'lsf-basic-'));
  try{
    const catalog=JSON.parse(await readFile(join(skillRoot,'references/命令入口.json'),'utf8'));
    assert.deepEqual(catalog.map(e=>e.mode),['A','B','C','D','F','G','H','I','J']);
    const skills=join(temp,'skills');
    const result=spawnSync(process.execPath,[join(skillRoot,'scripts/install-mode-entries.mjs'),'--skills-dir',skills],{encoding:'utf8',windowsHide:true});
    assert.equal(result.status,0,result.stdout+result.stderr);
    assert.deepEqual((await readdir(skills)).sort(),catalog.map(e=>e.name).sort());
    for(const entry of catalog)assert((await readFile(join(skills,entry.name,'SKILL.md'),'utf8')).includes(`模式${entry.mode}`));
    const animation=await readFile(join(skills,'lsf-web-animate','SKILL.md'),'utf8');
    assert.match(animation,/references\/复刻动画\.md/);
    assert.match(animation,/references\/动画取证与逐帧对照\.md/);
    const removed=spawnSync(process.execPath,[join(skillRoot,'scripts/install-mode-entries.mjs'),'--skills-dir',join(temp,'removed'),'--mode','E'],{encoding:'utf8',windowsHide:true});
    assert.notEqual(removed.status,0);
    assert.match(removed.stderr,/未找到指定模式/);
    await assert.rejects(access(join(temp,'removed')));
  }finally{await rm(temp,{recursive:true,force:true});}
});

test('基础版制作及评审入口拒绝已移出的模式，且不写入项目状态',async()=>{
  const temp=await mkdtemp(join(tmpdir(),'lsf-basic-workflow-'));
  try{
    assert.throws(()=>readingPlan({mode:'E'}),/未知模式/);
    assert.throws(()=>reviewFiles('E'),/仅支持A\/B\/C/);
    const result=spawnSync(process.execPath,[join(skillRoot,'scripts/workflow-check.mjs'),'begin','--root',temp,'--site','.','--design-mode','E'],{encoding:'utf8',windowsHide:true});
    assert.notEqual(result.status,0);
    assert.match(result.stdout+result.stderr,/仅支持A\/B\/C/);
    await assert.rejects(access(join(temp,'.lsf')));
  }finally{await rm(temp,{recursive:true,force:true});}
});

test('基础版公开资源排除本地发行目录，交互检查不按位移判定',async()=>{
  const {listResources}=await import('../lib/resources.mjs');
  assert(!(await listResources()).some(file=>file.startsWith('release/')));
  const read=file=>readFile(join(skillRoot,file),'utf8');
  const defaults=JSON.parse(await read('references/workflow-defaults.json'));
  assert.deepEqual(defaults.animation.forbidden_effects,[]);
  for(const file of ['SKILL.md','references/交互动效.md','references/参考网站反推提示词.md',
    'templates/网站制作提示词.md','templates/评审评分表.md','agents/website-prompt-reverser.toml',
    'agents/website-prompt-adapter.toml']){
    assert.doesNotMatch(await read(file),/禁用按钮hover|固定交互禁令|HOVER_VIOLATION|禁用hover规则|上浮及hover带动图标运动禁止/,file);
  }
  assert.match(await read('references/参考网站反推提示词.md'),/HOVER_OBSERVATION/);
});
