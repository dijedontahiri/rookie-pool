import {friendDesk} from './friends.mjs'
import http from 'node:http'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {stat} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {WebSocketServer} from 'ws'
import {connect} from './db.mjs'
import {Authority} from './authority.mjs'
import {quickPlay} from './quick-play.mjs'
import {wifiTable} from './wifi.mjs'
import {phoneBridge,fileAssets} from './phone/bridge.mjs'
import {webAssets} from './web-assets.mjs'
import {ensure,identifier,reject,sha,shape,uuid} from './match.mjs'

const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.wav':'audio/wav','.mp4':'video/mp4','.glb':'model/gltf-binary','.txt':'text/plain'}
const publicCodes=new Set(['ACCESS_DENIED','ROOM_FULL','REPLAY_UNAVAILABLE','BUSY','INVALID_SCHEMA','NOT_STRIKER','NOT_ACTIVE_SHOOTER','STALE_REVISION','STALE_TURN','CONFIG_MISMATCH','WRONG_PHASE','DUPLICATE_PAYLOAD_CONFLICT','ILLEGAL_PLACEMENT','INVALID_DECLARATION','NON_FINITE','UNSUPPORTED_SHOT','INVALID_TIP_OFFSET','INVALID_DECISION','WAITING_FOR_RECONNECT','SEAT_SUPERSEDED','RATE_LIMIT','NOT_FOUND','OBSERVER_CAPACITY','OBSERVATION_NOT_RELEASED','NOT_PLAYER','TOO_LARGE','PERSISTENCE_UNAVAILABLE'])
const safeCode=e=>publicCodes.has(e.code)||/^EVENT_[A-Z_]+$/.test(e.code??'')?e.code:'PERSISTENCE_UNAVAILABLE'
async function body(req,limit=8192){
  ensure(req.headers['content-type']?.split(';')[0]==='application/json','INVALID_SCHEMA')
  const chunks=[];let size=0
  for await(const b of req){size+=b.length;ensure(size<=limit,'TOO_LARGE');chunks.push(b)}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{reject('INVALID_SCHEMA')}
}
function json(res,status,value){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value))}
function limiter(budget,interval){let tokens=budget,last=Date.now();return ()=>{const now=Date.now();tokens=Math.min(budget,tokens+(now-last)*budget/interval);last=now;if(tokens<1)return false;tokens--;return true}}
export async function startServer(options={}){
  const host=options.host??'127.0.0.1'
  ensure(['127.0.0.1','::1'].includes(host),'ACCESS_DENIED')
  const root=options.staticRoot??fileURLToPath(new URL('../web/dist/',import.meta.url))
  const files=webAssets(root);await files.refresh()
  const custom=options.origins??(process.env.ROOKIE_ORIGINS??'').split(',').map(v=>v.trim()).filter(Boolean)
  const origins=new Set(custom.map(s=>{
    try{const u=new URL(s);if(u.origin===s&&['http:','https:'].includes(u.protocol))return s}catch{}
    throw Error('Origin must be an exact http(s) origin including its port')
  }))
  const hosts=new Set()
  const published=options.publicOrigin??process.env.ROOKIE_PUBLIC_ORIGIN
  let proxyHost=null
  if(published){
    const u=new URL(published)
    if(u.protocol!=='https:'||u.origin!==published)throw Error('ROOKIE_PUBLIC_ORIGIN must be an exact HTTPS origin, without credentials or a path.')
    proxyHost=u.host;hosts.add(proxyHost);origins.add(u.origin)
  }
  const db=await connect(options.databaseUrl??process.env.ROOKIE_DATABASE_URL)
  const authority=new Authority(db,options)
  let desk=null
  if(options.competitionEnabled??process.env.ROOKIE_COMPETITION_ENABLED==='1'){
    const {setup,CompetitionDesk}=await import('./competition/desk.mjs')
    try{await setup(db.pool);desk=new CompetitionDesk(db,root)}catch(e){await authority.close();throw e}
  }
  const wsServer=new WebSocketServer({noServer:true,maxPayload:8192,perMessageDeflate:false})
  const admission=limiter(90,60_000),eventDeskAdmission=limiter(240,60_000),upgradeLimit=limiter(120,60_000)
  const handle=(req,res)=>{void serve(req,res).catch(e=>{
    if(res.headersSent){res.destroy();return}
    const code=safeCode(e);json(res,code==='RATE_LIMIT'?429:code==='NOT_FOUND'?404:(code==='ACCESS_DENIED'||code==='EVENT_FORBIDDEN')?403:code==='PERSISTENCE_UNAVAILABLE'?503:code==='ROOM_FULL'?409:400,{code})
  })}
  const server=http.createServer(handle)
  const friends=friendDesk(db,authority),quick=quickPlay(authority),wifi=wifiTable(handle,upgrade)
  authority.onFriendState=(id,playing)=>friends.tableState(id,playing)
  const allowedHost=h=>hosts.has(h)||wifi.isOrigin('http://'+h)
  const allowedOrigin=o=>origins.has(o)||wifi.isOrigin(o)
  server.headersTimeout=8000;server.requestTimeout=15000;server.keepAliveTimeout=5000
  async function serve(req,res){
    ensure(allowedHost(req.headers.host),'ACCESS_DENIED')
    const url=new URL(req.url,'http://127.0.0.1'),route=url.pathname,origin=req.headers.origin
    if(published&&origin===published)ensure(req.headers.host===proxyHost,'ACCESS_DENIED')
    if(wifi.isOrigin(origin))ensure(wifi.isOrigin('http://'+req.headers.host),'ACCESS_DENIED')
    if(origin){ensure(allowedOrigin(origin),'ACCESS_DENIED');res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin')}
    res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff')
    if(req.method==='OPTIONS'){
      ensure(origin&&allowedOrigin(origin)&&route.startsWith('/api/'),'ACCESS_DENIED')
      res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Max-Age':'300'});res.end();return
    }
    if(route==='/api/health'&&req.method==='GET'){json(res,200,{service:'rookie-private',protocolVersion:1,formats:['singles','doubles']});return}
    if(req.method==='POST'){
      ensure(origin&&allowedOrigin(origin),'ACCESS_DENIED')
      if(route==='/api/competition/action'){
        ensure(desk,'NOT_FOUND');ensure(eventDeskAdmission(),'RATE_LIMIT')
        const token=/^Bearer ([\w-]{43})$/.exec(req.headers.authorization??'')?.[1]
        const request=await body(req,24000),answer=await desk.act(token,request)
        if(['hold','release','correct','cancel','no-show','award','void'].includes(request.type)){
          const event=await db.pool.query('SELECT state FROM rookie_competition.events WHERE id=$1',[request.eventId])
          for(const p of Object.values(event.rows[0]?.state.pairs??{}))for(const id of [p.room,...p.removedRooms].filter(Boolean))await authority.broadcast(id)
        }
        json(res,200,answer);return
      }
      ensure(admission(),'RATE_LIMIT');const data=await body(req)
      if(route==='/api/rooms'){
        ensure(shape(data,['sport'],['format','observerPolicy','player','poolCalls','presentation','targetWins']),'INVALID_SCHEMA');json(res,201,await authority.create(data.sport,data.format,data.observerPolicy,data.player,data.poolCalls,{presentation:data.presentation,targetWins:data.targetWins}));return
      }
      const join=route.match(/^\/api\/rooms\/([a-f\d-]{36})\/join$/i)
      if(join){ensure(shape(data,['inviteToken'],['seat','player']),'INVALID_SCHEMA');json(res,200,await authority.join(join[1],data.inviteToken,data.seat,data.player));return}
      const watch=route.match(/^\/api\/rooms\/([a-f\d-]{36})\/watch$/i)
      if(watch){ensure(shape(data,['watchToken']),'INVALID_SCHEMA');json(res,200,await authority.observers.enroll(watch[1],data.watchToken));return}
    }
    const observation=route.match(/^\/api\/rooms\/([a-f\d-]{36})\/observation$/i)
    if(req.method==='GET'&&observation){
      const token=/^Bearer ([\w-]{32,128})$/.exec(req.headers.authorization??'')?.[1];ensure(token,'ACCESS_DENIED')
      json(res,200,await authority.observers.viaHttp(observation[1],token,url.searchParams.has('at')?Number(url.searchParams.get('at')):Date.now()));return
    }
    const replay=route.match(/^\/api\/rooms\/([a-f\d-]{36})\/replays\/([\w-]{16,80})(?:\/(meta)|\/chunks\/(\d{1,4}))?$/i)
    if(req.method==='GET'&&replay){
      const token=/^Bearer ([\w-]{32,128})$/.exec(req.headers.authorization??'')?.[1];ensure(token,'ACCESS_DENIED')
      if(replay[3]){json(res,200,await authority.replay(replay[1],replay[2],token,true));return}
      const x=await authority.replay(replay[1],replay[2],token)
      let bytes=x.trace
      if(replay[4]!==undefined){const start=Number(replay[4])*49152;ensure(start<bytes.byteLength,'NOT_FOUND');bytes=bytes.subarray(start,start+49152)}
      res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store','Content-Length':bytes.length,'X-Trace-Sha256':x.trace_hash,'X-Chunk-Sha256':sha(bytes),'Access-Control-Expose-Headers':'X-Trace-Sha256, X-Chunk-Sha256'});res.end(bytes);return
    }
    const f=route==='/'?'/index.html':route
    if((req.method==='GET'||req.method==='HEAD')&&f==='/index.html'){
      const shell=await files.shell()
      if(!shell){res.setHeader('Retry-After','1');json(res,503,{code:'WEB_BUILD_PENDING'});return}
      res.writeHead(200,{'Content-Type':mime['.html'],'Content-Length':shell.length,'Cache-Control':'no-cache'})
      res.end(req.method==='HEAD'?undefined:shell);return
    }
    if((req.method==='GET'||req.method==='HEAD')&&await files.has(f)){
      const filepath=path.join(root,f.slice(1)),info=await stat(filepath).catch(()=>null)
      ensure(info?.isFile(),'NOT_FOUND')
      res.writeHead(200,{'Content-Length':info.size,'Content-Type':mime[path.extname(filepath)]??'application/octet-stream',
        'Cache-Control':f.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache'})
      if(req.method==='HEAD')res.end();else createReadStream(filepath).on('error',()=>res.destroy()).pipe(res)
      return
    }
    reject('NOT_FOUND')
  }
  const phones=phoneBridge({assets:fileAssets(root),allowedHost:req=>hosts.has(req.headers.host)&&req.headers.host!==proxyHost&&req.headers.origin==='http://'+req.headers.host})
  server.on('upgrade',upgrade)
  function upgrade(req,socket,head){
    if(phones.upgrade(req,socket,head))return
    if(req.url==='/wifi'&&hosts.has(req.headers.host)&&req.headers.host!==proxyHost&&origins.has(req.headers.origin)&&/^http:\/\/(127\.0\.0\.1|(?:[a-z0-9-]+\.)*localhost|\[::1\]):\d+$/.test(req.headers.origin)&&upgradeLimit()){
      wifi.upgrade(req,socket,head);return
    }
    if(!['/ws','/quick','/friends'].includes(req.url)||!allowedHost(req.headers.host)||!allowedOrigin(req.headers.origin)||(wifi.isOrigin(req.headers.origin)&&!wifi.isOrigin('http://'+req.headers.host))||(published&&req.headers.origin===published&&req.headers.host!==proxyHost)||!upgradeLimit()){
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return}
    if(req.url==='/friends'){friends.upgrade(req,socket,head);return}
    if(req.url==='/quick'){quick.upgrade(req,socket,head);return}
    wsServer.handleUpgrade(req,socket,head,ws=>wsServer.emit('connection',ws))
  }
  wsServer.on('connection',ws=>{
    const authTimeout=setTimeout(()=>{if(!ws.actor)ws.close(4003,'Session required')},8000)
    const rate=limiter(45,10_000);let pipeline=Promise.resolve(),queued=0
    ws.on('error',()=>{})
    ws.on('close',()=>{clearTimeout(authTimeout);void authority.lost(ws).catch(()=>{})})
    ws.on('message',(buf,binary)=>{
      if(binary||!rate()||++queued>12){ws.close(4008,'Request limit');return}
      pipeline=pipeline.then(async()=>{
        let cmd={}
        try{
          try{cmd=JSON.parse(buf.toString('utf8'))}catch{reject('INVALID_SCHEMA')}
          ensure(cmd&&typeof cmd==='object'&&cmd.protocolVersion===1&&typeof cmd.type==='string','INVALID_SCHEMA')
          if(!ws.actor){
            ensure(cmd.type==='match.resume'&&shape(cmd,['type','protocolVersion','matchId','reconnectToken'],['lastEventSequence']),'ACCESS_DENIED')
            await authority.bind(ws,cmd.matchId,cmd.reconnectToken);clearTimeout(authTimeout);return
          }
          const a=ws.actor,watch=a.role==='spectator';ensure((watch?authority.observers.sockets.get(a.observerId):authority.connections.get(authority.key(a.id,a.seat)))===ws,'SEAT_SUPERSEDED')
          if(cmd.type==='time.sync'){ensure(shape(cmd,['type','clientTime','protocolVersion'])&&Number.isFinite(cmd.clientTime),'INVALID_SCHEMA');authority.send(ws,{type:'time.sync',clientTime:cmd.clientTime});return}
          if(cmd.type==='session.confirm'){ensure(shape(cmd,['type','protocolVersion']),'INVALID_SCHEMA');await (watch?authority.observers.confirm(ws):authority.confirm(ws));return}
          if(watch){
            if(cmd.type==='spectator.seek'){ensure(shape(cmd,['type','protocolVersion','at']),'INVALID_SCHEMA');await authority.observers.seek(ws,cmd.at);return}
            if(cmd.type==='snapshot.request'){ensure(shape(cmd,['type','protocolVersion']),'INVALID_SCHEMA');await authority.observers.seek(ws,null);return}
            reject('NOT_PLAYER')
          }
          if(cmd.type==='cue.preview'){
            ensure(shape(cmd,['type','protocolVersion','turnId','revision','angle'])&&typeof cmd.turnId==='string'&&cmd.turnId.length<=128&&Number.isSafeInteger(cmd.revision)&&Number.isFinite(cmd.angle)&&Math.abs(cmd.angle)<=Math.PI,'INVALID_SCHEMA')
            authority.showCue(ws,cmd);return
          }
          if(cmd.type==='command.status'){ensure(shape(cmd,['type','protocolVersion','commandId'],['matchId'])&&(!cmd.matchId||cmd.matchId===a.id),'INVALID_SCHEMA');await authority.status(ws,cmd);return}
          if(cmd.type==='replay.share'){ensure(shape(cmd,['type','protocolVersion','shotId'])&&identifier(cmd.shotId),'INVALID_SCHEMA');await authority.share(ws,cmd.shotId);return}
          if(cmd.type==='snapshot.request'){ensure(shape(cmd,['type','protocolVersion']),'INVALID_SCHEMA');await authority.broadcast(a.id);return}
          await authority.command(ws,cmd)
        }catch(e){
          const revision=ws.actor?.role==='player'?await db.pool.query("SELECT state->>'revision' rev FROM rookie_private.rooms WHERE id=$1",[ws.actor.id]).then(v=>Number(v.rows[0]?.rev)).catch(()=>null):null
          authority.send(ws,{type:'command.rejected',code:safeCode(e),commandId:identifier(cmd?.commandId)?cmd.commandId:null,currentRevision:revision})
          if(!ws.actor)ws.close(4003,'Session rejected')
        }finally{queued--}
      }).catch(()=>ws.close(1011,'Authority unavailable'))
    })
  })
  try{
    await authority.recover()
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(options.port??Number(process.env.ROOKIE_PORT??4191),host,ok)})
  }catch(e){await authority.close();throw e}
  const port=server.address().port
  for(const h of [host==='::1'?'[::1]':host,'localhost']){hosts.add(h+':'+port);origins.add('http://'+h+':'+port)}
  let stopping
  function close(){
    if(!stopping)stopping=(async()=>{const shutdown=new Promise(ok=>server.close(ok));wifi.close();friends.close();quick.close();phones.close();wsServer.clients.forEach(ws=>ws.terminate());wsServer.close();await authority.close();await shutdown})()
    return stopping
  }
  db.onLeaseLost(()=>void close().catch(()=>{}))
  return {port,authority,close}
}
if(process.env.ROOKIE_NATIVE_CHILD!=='1'&&process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const app=await startServer()
  console.log('ROOKIE private rooms listening at http://127.0.0.1:'+app.port)
  let stopped=false;const stop=async()=>{if(!stopped){stopped=true;await app.close()}};process.on('SIGTERM',stop);process.on('SIGINT',stop)
}
