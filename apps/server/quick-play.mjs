import {WebSocketServer} from 'ws'
import {shape} from './match.mjs'
import {namedPlayer} from '../../packages/club/career.ts'

/** A search exists only while its owner is present. Matched offers survive a short transport loss. */
export function quickPlay(authority){
  const sockets=new WebSocketServer({noServer:true,maxPayload:1024,perMessageDeflate:false})
  const tickets=new Map(),waiting=new Map()
  const send=(ws,m)=>{if(ws?.readyState===1)ws.send(JSON.stringify(m))}
  function forget(entry){
    if(waiting.get(entry.sport)===entry)waiting.delete(entry.sport)
    if(tickets.get(entry.key)===entry)tickets.delete(entry.key)
    clearTimeout(entry.expiry)
  }
  function reap(entry,ms){
    clearTimeout(entry.expiry)
    entry.expiry=setTimeout(()=>{forget(entry);entry.ws?.close(1000,'Search expired')},ms)
    entry.expiry.unref()
  }
  async function enter(ws,m){
    if(!shape(m,['ticket','sport'],['player'])||!['pool','snooker'].includes(m.sport)||typeof m.ticket!=='string'||!/^[a-f0-9]{64}$/.test(m.ticket))throw Error('Invalid search')
    if(m.player&&(!shape(m.player,['name','country'])||!namedPlayer(m.player.name,m.player.country)))throw Error('Invalid player')
    let entry=tickets.get(m.ticket)
    if(entry){
      if(entry.sport!==m.sport)throw Error('Invalid ticket')
      const prior=entry.ws;entry.ws=ws;ws.entry=entry
      prior?.close(1000,'Search moved')
      send(ws,entry.access?{state:'matched',access:entry.access}:{state:'waiting'})
      return
    }
    if(tickets.size>=128)throw Error('Search capacity reached')
    entry={key:m.ticket,sport:m.sport,player:m.player,ws,forming:false}
    tickets.set(entry.key,entry);ws.entry=entry
    const other=waiting.get(entry.sport)
    if(!other||other.ws?.readyState!==1){if(other)forget(other);waiting.set(entry.sport,entry);reap(entry,180000);send(ws,{state:'waiting'});return}
    waiting.delete(entry.sport)
    entry.forming=other.forming=true;clearTimeout(other.expiry)
    try{
      const seats=await authority.quickPair(m.sport,other.player,entry.player)
      for(const [i,e] of [other,entry].entries()){
        e.forming=false;e.access=seats[i];send(e.ws,{state:'matched',access:e.access});reap(e,90000)
      }
    }catch{
      for(const e of [other,entry]){forget(e);e.ws?.close(1011,'Table unavailable')}
    }
  }
  sockets.on('connection',ws=>{
    const intro=setTimeout(()=>ws.close(4003,'Search required'),6000)
    let alive=true
    const heartbeat=setInterval(()=>{if(!alive){ws.terminate();return}alive=false;ws.ping()},12000)
    heartbeat.unref();ws.on('pong',()=>{alive=true})
    ws.on('error',()=>{})
    ws.once('message',(buf,binary)=>{
      clearTimeout(intro)
      if(binary){ws.close(4003);return}
      let data;try{data=JSON.parse(buf)}catch{ws.close(4003);return}
      void enter(ws,data).catch(()=>ws.close(4003,'Search unavailable'))
    })
    ws.on('close',()=>{
      clearTimeout(intro);clearInterval(heartbeat);const e=ws.entry
      if(!e||e.ws!==ws)return
      e.ws=null
      if(!e.forming&&!e.access)forget(e)
    })
  })
  return {upgrade:(req,socket,head)=>sockets.handleUpgrade(req,socket,head,ws=>sockets.emit('connection',ws)),
    close(){for(const e of tickets.values())forget(e);for(const ws of sockets.clients)ws.terminate();sockets.close()}}
}
