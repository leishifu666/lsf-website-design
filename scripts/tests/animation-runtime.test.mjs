import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertFreshOutput, flag, skillRoot, upstreamHelp, runtime } from '../lib/animation-runtime.mjs';

test('output guard preserves evidence and follows upstream last-value-wins flags', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lsf-animation-'));
  try {
    const empty = join(dir, 'empty'); mkdirSync(empty);
    writeFileSync(join(dir, 'evidence.json'), '{}');
    assert.throws(() => assertFreshOutput('capture', ['--out', dir]), /Refusing/);
    assert.throws(() => assertFreshOutput('compare', ['--out', empty, `--out=${dir}`]), /Refusing/);
    assert.doesNotThrow(() => assertFreshOutput('capture', ['--out', empty]));
    assert.doesNotThrow(() => assertFreshOutput('frames', ['--probe', '--out', dir]));
    assert.throws(() => assertFreshOutput('gl', ['compare', '--out', join(dir, 'evidence.json')]), /Refusing/);
    assert.throws(() => assertFreshOutput('easing', ['--out', join(dir, 'unused.json')]), /stdout/);
    assert.throws(() => assertFreshOutput('capture', ['--out']), /requires/);
    assert.equal(flag(['--out=x', '--out', 'y'], 'out'), 'y');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('every CLI help exposes actual upstream arguments without installing dependencies', () => {
  for (const command of ['capture', 'frames', 'compare', 'sheet', 'easing', 'gl']) {
    const result = spawnSync(process.execPath, [join(skillRoot, 'scripts/animation-tool.mjs'), command, '--help'], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`${command}\\.ts`));
  }
  const captureHelp = upstreamHelp('capture');
  assert.match(captureHelp, /--clock MODE\s+real \(default\)/);
  assert.match(captureHelp, /virtual: step instrumented/);
  assert.match(captureHelp, /Repeat the source capture to measure render noise/);
  assert.match(captureHelp, /frame-state\.json \(estimated for real-clock video\)/);
  assert.match(captureHelp, /real: keep this much time after the trigger input finishes/);
  assert.match(captureHelp, /--scroll-steps/);
  assert.match(upstreamHelp('gl'), /--timing 80/);
});

test('逐帧验收拒绝只有 pass、零比较、静止、采集不同和超差报告', t => {
  const dir=mkdtempSync(join(tmpdir(),'lsf-frame-report-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'report.json');
  const report={frames:3,compared:3,setupWarnings:[],fps:10,offset:0,threshold:.05,motionThreshold:.08,
    pass:{pixels:true,timing:true},meanMismatch:0,activity:{reference:[0,.1,.2],clone:[0,.1,.2]},
    motion:{reference:{first:1},clone:{first:1},timingError:{startS:0,endS:0,durationS:0}},
    frameDetails:[0,1,2].map(i=>({i,t:i/10,cloneIndex:i,mismatch:0}))};
  function check(data){
    writeFileSync(file,JSON.stringify(data));
    return spawnSync(process.execPath,[join(skillRoot,'scripts/animation-tool.mjs'),'verify',file],
      {encoding:'utf8',windowsHide:true});
  }
  const pass=check(report);assert.equal(pass.status,0,pass.stderr);
  assert.equal(check({pass:report.pass}).status,1);
  for(const alter of [r=>r.compared=0,r=>r.setupWarnings.push('viewport'),r=>r.activity.clone.fill(0),
    r=>r.motion.timingError.startS=.5,r=>r.frameDetails[1].mismatch=.6,r=>r.pass.pixels=false]){
    const copy=structuredClone(report);alter(copy);
    assert.equal(check(copy).status,1);
  }
});

test('current supported Node is used without any Bun installation', () => {
  assert.equal(runtime({}, '24.11.0'), process.execPath);
  assert.equal(runtime({}, '22.18.0'), process.execPath);
});
