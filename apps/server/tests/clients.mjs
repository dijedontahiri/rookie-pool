import WebSocket from 'ws'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
export const wait=ms=>new Promise(r=>setTimeout(r,ms))
export const origin='http://127.0.0.1:49831'
export async function client(port,auth,{confirm=true,transport}={}){
  const ws=transport??new WebSocket('ws://127.0.0.1:'+port+'/ws',{origin})
  const log=[],wakes=new Set()
  ws.on('message',b=>{const e=JSON.parse(b.toString());log.push(e);for(const cb of wakes)cb()})
  ws.on('error',()=>{})
  await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);if(transport)void ws.open().catch(reject)})
  const c={ws,log,auth,send(x){ws.send(JSON.stringify({protocolVersion:1,...x}))},until(f,from=0,ms=15_000){
    return new Promise((ok,fail)=>{const timer=setTimeout(()=>{wakes.delete(check);fail(Error('Event timeout: '+log.slice(-6).map(e=>e.type+'/'+(e.code??e.authoritativePhase??'')).join(',')))},ms)
      const check=()=>{const e=log.slice(from).find(f);if(e){clearTimeout(timer);wakes.delete(check);ok(e)}};wakes.add(check);check()})}}
  c.send({type:'match.resume',matchId:auth.matchId,reconnectToken:auth.reconnectToken})
  const bound=await c.until(e=>e.type==='session.bound'||e.type==='command.rejected')
  if(bound.type!=='session.bound')return {...c,rejected:bound.code}
  c.auth={...auth,reconnectToken:bound.reconnectToken}
  if(confirm)c.send({type:'session.confirm'})
  await c.until(e=>e.type==='snapshot'||e.type==='observer.wait')
  return c
}
export const snapshot=c=>c.log.filter(e=>e.type==='snapshot').at(-1)
export function command(c,type,fields={},s=snapshot(c)){
  return {protocolVersion:1,type,matchId:s.matchId,commandId:randomUUID(),expectedRevision:s.revision,turnId:s.turnId,configFingerprint:s.configFingerprint,...fields}
}
export async function result(c,msg,expected){
  const from=c.log.length;c.send(msg)
  const res=await c.until(e=>e.commandId===msg.commandId&&(e.type==='command.accepted'||e.type==='command.rejected'),from)
  if(expected)assert.equal(res.code,expected)
  else assert.equal(res.type,'command.accepted',res.code)
  return res
}
export async function headers(port,method,path,body,token){
  return fetch('http://127.0.0.1:'+port+path,{method,headers:{Origin:origin,...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})})
}
