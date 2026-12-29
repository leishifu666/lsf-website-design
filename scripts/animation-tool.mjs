#!/usr/bin/env node
import {readFile} from 'node:fs/promises';
import { commands, doctor, environment, execute, setup, upstreamHelp } from './lib/animation-runtime.mjs';

const help = `LSF animation tools — pinned reanimate upstream, native Windows/macOS/Linux entry.

  node <skill>/scripts/animation-tool.mjs doctor
  node <skill>/scripts/animation-tool.mjs setup [--browser]
  node <skill>/scripts/animation-tool.mjs verify <comparison/report.json>
  node <skill>/scripts/animation-tool.mjs <capture|frames|compare|sheet|easing|gl> [upstream arguments]
  node <skill>/scripts/animation-tool.mjs <command> --help

Node >=24 recommended (22.18+ or existing BUN_PATH also supported).
setup installs only skill-local npm packages, video encoder and platform helpers.
Only setup --browser downloads Chromium; existing Chrome/Edge or CHROME_PATH is reused.
FFMPEG_PATH overrides the local encoder. LSF_PROXY/HTTPS_PROXY/HTTP_PROXY are supported;
LSF_PROXY_BYPASS defaults to localhost,127.0.0.1,[::1]. No global install or system setting changes.
Existing nonempty --out directories and gl compare report files are refused. Use a new round.
compare exit 0 means report generation, NOT passing fidelity: inspect report.json pass and setupWarnings.
gl compare exit 1 means failed non-clock channel checks. Structure is diagnostic only;
zero evaluated channels can exit 0. Easing has no pass/fail exit code.
Virtual-clock evidence must be complemented with real-clock interaction review.\n`;

// "compare" writes diagnostics even for a mismatch. "verify" consumes those
// diagnostics only for same-content, same-settings frame comparisons.
function verifyReport(report){
  const {pass,frameDetails,compared,frames,setupWarnings,activity,motion,threshold,motionThreshold,fps,offset}=report;
  if(!Array.isArray(setupWarnings)||setupWarnings.length)throw Error('采集条件不一致或缺少 setupWarnings，请按相同条件重采');
  if(!Array.isArray(frameDetails)||frameDetails.length!==frames||!Number.isInteger(compared)||compared<3||
    !Number.isFinite(fps)||fps<=0||!Number.isInteger(offset))throw Error('缺可对齐的首、中、尾帧');
  const fraction=v=>Number.isFinite(v)&&v>=0&&v<=1;
  const matched=frameDetails.filter(f=>f.mismatch!==null);
  if(matched.length!==compared||frameDetails.some((f,i)=>f.i!==i||!Number.isFinite(f.t)||
    (i&&f.t<=frameDetails[i-1].t)||(f.mismatch!==null&&(!fraction(f.mismatch)||f.cloneIndex!==i+offset))))
    throw Error('逐帧读数、时间或对齐索引不完整');
  for(const side of ['reference','clone']){
    const curve=activity?.[side];
    if(!Array.isArray(curve)||!curve.every(fraction)||!matched.some(f=>curve[side==='reference'?f.i:f.cloneIndex]>0)||
       matched.some(f=>!fraction(curve[side==='reference'?f.i:f.cloneIndex]))||!(motion?.[side]?.first>=0))
      throw Error(side+' 缺可测运动，静帧不能证明时序一致');
  }
  const mean=matched.reduce((sum,f)=>sum+f.mismatch,0)/matched.length;
  // The upstream JSON rounds each frame and the aggregate to four decimals.
  if(pass?.pixels!==true||!fraction(threshold)||!fraction(report.meanMismatch)||
    Math.abs(mean-report.meanMismatch)>.000101||mean>threshold+.000051)
    throw Error('逐帧像素误差未通过或与汇总不一致');
  const timing=motion?.timingError;
  if(pass?.timing!==true||!Number.isFinite(motionThreshold)||motionThreshold<0||
    ['startS','endS','durationS'].some(k=>!Number.isFinite(timing?.[k])||Math.abs(timing[k])>motionThreshold))
    throw Error('时序误差未通过或缺起止、持续时间读数');
  return {compared,meanMismatch:report.meanMismatch,timing,scope:'仅核对本次逐帧报告。触发操作、中断与恢复另行实测'};
}

const [command, ...args] = process.argv.slice(2);
// Playwright reads its cache location when imported. This affects this process only.
process.env.PLAYWRIGHT_BROWSERS_PATH = environment().PLAYWRIGHT_BROWSERS_PATH;
try {
  if (!command || command === '--help' || command === 'help') console.log(help);
  else if (command === 'doctor') { const report = doctor(); console.log(JSON.stringify(report, null, 2)); process.exitCode = report.ready ? 0 : 1; }
  else if (command === 'setup') process.exitCode = setup(args);
  else if(command==='verify'){
    if(args.length!==1||args[0]==='--help')throw Error('verify <comparison/report.json>');
    console.log(JSON.stringify(verifyReport(JSON.parse(await readFile(args[0],'utf8'))),null,2));
  }
  else if (commands.includes(command)) {
    if (!args.length || args.includes('--help')) console.log(upstreamHelp(command));
    else process.exitCode = execute(command, args);
  } else throw new Error(`Unknown animation command: ${command}. Use --help.`);
} catch (error) {
  console.error(`animation-tool: ${error.message}`);
  process.exitCode = 1;
}
