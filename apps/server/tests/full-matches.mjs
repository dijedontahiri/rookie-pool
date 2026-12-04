/** Four independent WS seats play each real-time room from opening stroke to frame/rack end. */
import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import pg from 'pg'
import {playPhysicalMatch} from '../../../packages/rules/tests/full-local-matches.mjs'
import {displayedWins} from '../../../packages/domain/match-broadcast.ts'
import {decodeTrace,wireDeclaration} from '../../../packages/protocol/index.ts'
import {startServer} from '../main.mjs'
import {client,command,result,snapshot,headers,origin} from './clients.mjs'

const format=process.env.ROOKIE_MATCH_FORMAT??'doubles',usingBrowser=process.env.ROOKIE_MATCH_TRANSPORT==='browser'
assert(['singles','doubles'].includes(format))
const selected=process.env.ROOKIE_MATCH_SPORT
if(selected)assert(['pool','snooker'].includes(selected))
const subject=selected==='pool'?'pool rack':selected==='snooker'?'snooker frame':'pool rack and snooker frame'
test('full private '+format+' '+subject+' using '+(usingBrowser?'independent Chromium seat contexts':'independent WS seats'),{timeout:900000},async t=>{
  const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert(['localhost','127.0.0.1','[::1]'].includes(adminUrl.hostname))
  const dbname='rookie_full_test_'+randomUUID().replaceAll('-','')
  const admin=new pg.Client({connectionString:adminUrl.href});await admin.connect();await admin.query('CREATE DATABASE '+dbname)
  const db=new URL(adminUrl.href);db.pathname='/'+dbname
  let app,browser;const sockets=[]
  try{
    if(usingBrowser){const {chromium}=await import('playwright-core');browser=await chromium.launch({channel:'chrome',headless:true})}
    app=await startServer({databaseUrl:db.href,port:0,origins:[origin]})
    const post=(path,body)=>headers(app.port,'POST',path,body)
    async function run(sport){
      const host=await(await post('/api/rooms',{sport,format})).json()
      const players={},roster=format==='singles'?['A1','B1']:['A1','B1','A2','B2']
      for(const seat of roster){
        const auth=seat==='A1'?host:await(await post('/api/rooms/'+host.matchId+'/join',{inviteToken:host.inviteToken,seat})).json()
        const transport=usingBrowser?await (await import('./browser-peer.mjs')).browserTransport(browser,app.port):undefined
        const p=await client(app.port,auth,{transport});players[seat]=p;sockets.push(p.ws)
      }
      const all=Object.values(players)
      const revision=async n=>Promise.all(all.map(p=>p.until(e=>e.type==='snapshot'&&e.revision>=n)))
      async function submit(p,type,params){
        const cmd=command(p,type,params),ack=await result(p,cmd);await revision(ack.acceptedRevision);return cmd
      }
      for(const seat of roster)await submit(players[seat],'room.ready',{})
      const stats=Object.fromEntries(roster.map(k=>[k,0]))
      const initial=snapshot(all[0])
      const outcome=await playPhysicalMatch(sport,{initial,
        async stroke(m,candidate){
          const p=players[m.active],s=snapshot(p),white=candidate.setup.find(b=>b.id===0),prev=s.balls.find(b=>b.id===0)
          assert.equal(s.rulesState.active,m.active)
          if(prev.x!==white.x||prev.y!==white.y||prev.pocketed!==white.pocketed)await submit(p,'cue.place',{x:white.x,y:white.y})
          const declaration=wireDeclaration(candidate.d)
          if(declaration.kind!=='none')await submit(p,'shot.declare',{declaration})
          const shot={aimRadians:candidate.angle,cueSpeedMps:candidate.speed,tipSide:0,tipTop:0,elevationRadians:0,declaration}
          const commit=await submit(p,'shot.commit',{shot})
          const ready=await p.until(e=>e.type==='shot.ready'&&e.shotId===commit.commandId)
          const res=await headers(app.port,'GET',ready.traceUrl,null,p.auth.reconnectToken);assert.equal(res.status,200)
          const actual=await decodeTrace(await res.arrayBuffer(),ready.traceHash)
          assert.equal(actual.resultHash,candidate.trace.resultHash,'server/local physical result hash')
          const snaps=await Promise.all(all.map(q=>q.until(e=>e.type==='snapshot'&&e.lastShotId===commit.commandId,0,45000)))
          for(const peer of snaps){assert.deepEqual(peer.rulesState.score,candidate.n.score);assert.deepEqual(peer.balls,snaps[0].balls);assert.equal(peer.revision,snaps[0].revision)}
          for(const peer of snaps)assert.deepEqual(peer.broadcast,snaps[0].broadcast)
          if(sport==='snooker'){
            const visit=snaps[0].broadcast.visit
            assert(Array.isArray(visit),'This newly created room must preserve all scored balls')
            assert.equal(visit.reduce((sum,count,index)=>sum+count*(index+1),0),snaps[0].rulesState.breakPoints)
          }
          stats[m.active]++
        },
        async decision(m,choice){await submit(players[snapshot(all[0]).rulesState.active],'decision.choose',{choice})}
      })
      const state=snapshot(all[0]);assert.equal(state.authoritativePhase,'FINISHED');assert.equal(state.rulesState.winner,outcome.winner)
      assert.deepEqual(state.rulesState.score,outcome.finalScore)
      const wins=displayedWins(state.rulesState,state.broadcast)
      assert.equal(wins[outcome.winner],1)
      assert.equal(wins.A+wins.B,1)
      const report={broadcastWins:wins,format,poolRackProfile:initial.matchConfig.poolRackProfile??null,transport:usingBrowser?'chromium':'ws',...outcome,acceptedStrokesBySeat:stats,finalRevision:state.revision}
      t.diagnostic(JSON.stringify(report));return report
    }
    const results=await Promise.allSettled((selected?[selected]:['pool','snooker']).map(run))
    for(const r of results)if(r.status==='rejected')throw r.reason
  }finally{
    sockets.forEach(ws=>ws.terminate());await browser?.close();await app?.close();await admin.query('DROP DATABASE '+dbname);await admin.end()
  }
})
