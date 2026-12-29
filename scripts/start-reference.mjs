// Start or resume source research in an existing A project. Never marks an observation verified.
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { draftSourceSurvey } from './lib/source-survey.mjs';

const scripts = dirname(fileURLToPath(import.meta.url));
const usage = 'node scripts/start-reference.mjs <参考URL> --root <原项目> [--site <已有网站目录>] [--refresh]';
async function readOptional(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
function run(script, args) {
  const result = spawnSync(process.execPath, [join(scripts, script), ...args], { stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(script + ' 未完成，请从已保存的证据继续，或修复报告的问题后重试。');
}
function samePage(a, b) {
  const left = new URL(a), right = new URL(b);
  left.hash = ''; right.hash = '';
  return left.href === right.href;
}
async function runResearch([address, ...args]) {
  if (address === '--help') { console.log(usage); return; }
  if (!URL.canParse(address)) throw Error(usage);
  const reference = new URL(address);
  if (!['http:','https:'].includes(reference.protocol) || reference.username || reference.password) throw Error(usage);
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--refresh') { options.refresh = true; continue; }
    if (!['--root', '--site'].includes(key) || !args[i+1] || args[i+1].startsWith('--')) throw Error(usage);
    options[key] = args[++i];
  }
  const root = await realpath(resolve(options['--root'] || '.'));
  const configFile = join(root, '.lsf/workflow.json');
  const config = await readOptional(configFile);
  const site = await realpath(resolve(root, options['--site'] || config?.site || '.'));
  const nested = relative(root, site);
  if (nested === '..' || nested.startsWith('../') || nested.startsWith('..\\') || isAbsolute(nested))
    throw Error('网站目录必须在原项目内');
  if (config) {
    if (config.design_mode !== 'A' || config.purpose !== 'website' || ![33,34,36].includes(config.a_reference_version) ||
        await realpath(resolve(root,config.site)) !== site || (config.reference && new URL(config.reference).href !== reference.href)) {
      throw Error('已有流程的版本、站点或主参考与本次不符，请使用原流程或在本次原项目的独立目录开展测试');
    }
  } else {
    run('workflow-check.mjs', ['begin','--root',root,'--site',site,'--design-mode','A','--reference',address]);
  }
  const output = join(site,'ref','scout');
  const topologyFile = join(output,'topology.json'), surveyFile = join(site,'ref','source-survey.json');
  let topology = await readOptional(topologyFile);
  if (topology && !samePage(topology.sourceUrl,address)) throw Error('现有侦察属于另一主参考，已保留原记录');
  if (!topology || options.refresh || !topology.states?.length) {
    run('scout-reference.mjs', [address, output]);
    topology = await readOptional(topologyFile);
  }
  if (!topology?.states?.length || !topology.entries?.length) throw Error('未获得可用的原站页面状态，请检查实际加载与侦察输出');
  const draft = draftSourceSurvey(topology);
  let survey = await readOptional(surveyFile);
  if (!survey) {
    await mkdir(dirname(surveyFile), { recursive:true });
    try { await writeFile(surveyFile, JSON.stringify(draft,null,2)+'\n', {flag:'wx'}); survey=draft; }
    catch (error) { if (error.code !== 'EEXIST') throw error; survey=await readOptional(surveyFile); }
  }
  const covered = new Set(survey.coverage.flatMap(row=>row.entries));
  const newIds = draft.coverage.flatMap(row=>row.entries).filter(id=>!covered.has(id));
  console.log(JSON.stringify({stage:'research', survey:surveyFile, topology:topologyFile, discovered:topology.entries.length,
    entries_pending:survey.coverage.filter(row=>row.disposition==='pending').reduce((sum,row)=>sum+row.entries.length,0),
    categories_unchecked:survey.categories.filter(row=>row.status==='未检查').map(row=>row.id),
    new_entries_to_classify:newIds, core_motion:survey.core_motion?.status ?? 'unknown',
    next:'必读统一提示词全文，运行 scripts/read-plan.mjs --mode A --stage research --text。检查可达页面和区块，逐类回放六类输入，关联控件和弹层，按 A模式证据格式的行为实测与对照记录轨迹，明确 core_motion。核心动效按 references/动画取证与逐帧对照.md 用 reanimate 采集连续帧与真实时钟记录，Canvas/WebGL 动态场景加 --gl --assets，静态内容不强制 GPU。未知或受阻不能默认跳过。source 通过才做样段，prototype 通过才展开整站。失败保留材料并补证，旧版本按提示从 source --upgrade 迁移。'},null,2));
}
runResearch(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode=1; });
