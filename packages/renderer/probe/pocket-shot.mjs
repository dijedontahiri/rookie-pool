import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TABLES } from '../../domain/index.ts';
import { corpus } from '../../physics/tests/corpus.mjs';
import { loadBilliards } from '../../physics/solve.ts';
import { sampleShot } from '../../physics/sample.ts';

const output = process.env.ROOKIE_RENDER_EVIDENCE;
if (!output) throw Error('Set ROOKIE_RENDER_EVIDENCE to an evidence directory.');
await mkdir(output, { recursive: true });
const solve = await loadBilliards(Uint8Array.from(await readFile(new URL('../../physics/rookie-billiards.wasm', import.meta.url))).buffer);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = [];
try {
  const page = await browser.newPage({viewport:{ width:1440, height:900 },reducedMotion:"reduce"});
  const backend = process.env.ROOKIE_BACKEND ?? 'webgl2';
  const origin = process.env.ROOKIE_PROBE_ORIGIN ?? 'http://127.0.0.1:5194';
  await page.goto(origin + '/packages/renderer/probe/?backend='+encodeURIComponent(backend));
  await page.waitForFunction(() => window.rookieProbe);
  for (const [name, input] of corpus().filter(([key]) => key.startsWith('side-jaw/0.65/'))) {
    const trace = await solve(input);
    const contact = trace.events.find(e => e.type === 'cushion');
    const drop = trace.events.find(e => e.type === 'pocket');
    assert(contact);
    const kind = TABLES.pool.cushions[contact.other].kind;
    if(drop) assert.equal(kind,'jaw');
    assert.equal(Boolean(drop), name.endsWith('0.032'));
    const id = drop ? 'captured' : 'refused';
    const times = [0, contact.time, drop ? drop.time + .055 : contact.time + .23, trace.duration];
    const nearPocket = TABLES.pool.pockets.reduce((near, p) =>
      Math.hypot(p.x - contact.x, p.y - contact.y) < Math.hypot(near.x - contact.x, near.y - contact.y) ? p : near);
    await page.evaluate(async ({balls, shot, pocket, impact}) => {
      const view = window.rookieProbe;
      const aim = { angle:shot.aimRadians, side:0, top:0, power:.35, visible:true, guide:false };
      view.setBalls(balls); view.setAim(aim); view.setCamera('cue');
      view.setReplayAngle({kind:'pocket',ball:0,pocket,impact,subject:impact,approach:{x:-Math.sin(shot.aimRadians),y:Math.cos(shot.aimRadians)}});
      await view.whenPresented(); view.presentFrame();
      view.setAim({...aim, visible:false});
    }, {...input,pocket:nearPocket.id,impact:{x:contact.x,y:contact.y}});
    for (const [index, time] of times.entries()) {
      await page.evaluate(balls => { window.rookieProbe.setBalls(balls); window.rookieProbe.presentFrame(); }, sampleShot(trace, time));
      await page.screenshot({path:join(output, 'jaw-' + id + '-' + index + '.jpg'), type:'jpeg', quality:90});
    }
    results.push({backend:await page.evaluate(()=>window.rookieProbe.diagnostics().backend),fixture:name, replayPocket:nearPocket.id, firstCushionKind:kind, firstContactS:contact.time, captureS:drop?.time ?? null, samplesS:times,
      finalPocketed:trace.settled[0].pocketed, traceHash:trace.resultHash});
  }
  await writeFile(join(output, 'jaw-traces.json'), JSON.stringify(results, null, 2) + '\n');
} finally {
  await browser.close();
}
