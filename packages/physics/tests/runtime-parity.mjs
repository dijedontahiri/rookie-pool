import {createServer} from 'vite';
const {chromium,firefox,webkit}=await import(process.env.PLAYWRIGHT_DRIVER || 'playwright-core');
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {platform,arch} from 'node:os';
import assert from 'node:assert/strict';
import {PHYSICS_HASH} from '../pins.ts';
import {makeSetup} from '../../practice/drills.ts';
import {powerToSpeed} from '../../domain/index.ts';
import {corpus} from './corpus.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const cases=corpus();
for(const [label,power] of [['clear',53],['intercepted',25]]){
  cases.push(['pool/jump-'+label,{sport:'pool',balls:makeSetup('pool','jump').balls,
    shot:{capability:'pool-jump-practice-v1',elevationRadians:Math.PI/4,aimRadians:0,cueSpeedMps:powerToSpeed(power),tipSide:0,tipTop:0}}]);
}
const expected=[];const durations=[];
const worker=new Worker(new URL('../node-worker.mjs',import.meta.url));
const report={node:process.version,platform:platform(),arch:arch(),physicsHash:PHYSICS_HASH,cases:cases.length,browsers:[]};
try {
  let id=0;
  async function dispatch(request){const pending=once(worker,'message');worker.postMessage({id:++id,request});const [{result,error}]=await pending;if(error)throw Error(error);return result;}
  for(const [label,request] of cases){const result=await dispatch(request);expected.push([label,result.resultHash]);}
  const dense=cases.filter(([name])=>name.endsWith('/maximum-rack'));
  for(let n=0;n<80;n++){const start=performance.now();await dispatch(dense[n%2][1]);durations.push(performance.now()-start);}
  durations.sort((a,b)=>a-b);report.nodeWorkerRoundTripMs={shots:80,p50:durations[39],p95:durations[75],p99:durations[79]};
} finally {await worker.terminate();}
const server=await createServer({root,configFile:false,logLevel:'error',optimizeDeps:{noDiscovery:true},server:{host:'127.0.0.1',port:0,fs:{allow:[root]}},plugins:[{name:'parity-probe',configureServer(s){s.middlewares.use('/parity',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>ROOKIE worker parity probe</title>');});}}]});
try {
  await server.listen();const origin=`http://127.0.0.1:${server.httpServer.address().port}`;
  const targets=[['Chromium',chromium,process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}],['Firefox',firefox,process.env.FIREFOX_PATH?{executablePath:process.env.FIREFOX_PATH}:{}],['WebKit',webkit,process.env.WEBKIT_PATH?{executablePath:process.env.WEBKIT_PATH}:{}]];
  for(const [name,engine,options] of targets) {
    let browser;
    try {
      browser=await engine.launch({headless:true,...options});const page=await browser.newPage();await page.goto(`${origin}/parity`);
      const got=await page.evaluate(async data=>{
        const {PhysicsClient}=await import('/packages/physics/index.ts');const client=new PhysicsClient();const results=[];
        try {for(const [label,r] of data){const trace=await client.simulate(r.sport,r.balls,r.shot);results.push([label,trace.resultHash]);}}finally{client.dispose();}
        return results;
      },cases);assert.deepEqual(got,expected);report.browsers.push({name,version:browser.version(),matched:got.length});
    } catch(error){report.browsers.push({name,error:String(error).slice(0,500)});process.exitCode=1;}
    finally{await browser?.close();}
  }
} finally {await server.close();}
console.log(JSON.stringify(report,null,2));
