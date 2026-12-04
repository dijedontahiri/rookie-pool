import http from 'node:http'
import {WebSocketServer} from 'ws'
import {wirelessAddress} from './phone/bridge.mjs'

// One explicit host switch leases a listener on the active private interface. Closing the
// owner's tab revokes the listener, including upgraded connections, without touching loopback.
export function wifiTable(serve,upgrade){
  let active=null
  const control=new WebSocketServer({noServer:true,maxPayload:128,perMessageDeflate:false})
  const send=(ws,value)=>{if(ws.readyState===1)ws.send(JSON.stringify(value))}
  function stop(){
    if(!active)return
    const {server,sockets}=active;active=null
    server.close();for(const socket of sockets)socket.destroy()
  }
  control.on('connection',ws=>{
    ws.on('error',()=>{})
    if(active){send(ws,{error:'Wi-Fi play is already open in another window.'});ws.close();return}
    let ip
    try{ip=wirelessAddress()}catch(e){send(ws,{error:e.message});ws.close();return}
    const connections=new Set()
    const server=http.createServer((req,res)=>{
      if(!allowed(req)||req.url?.startsWith('/api/competition')||req.url?.startsWith('/cue/')){res.writeHead(403);res.end();return}
      serve(req,res)
    })
    const owned={server,sockets:connections,origin:''}
    active=owned
    function allowed(req){
      return active===owned&&owned.origin==='http://'+req.headers.host&&(!req.headers.origin||req.headers.origin===owned.origin)
    }
    server.on('upgrade',(req,socket,head)=>{
      if(!allowed(req)||req.headers.origin!==owned.origin||!['/ws','/quick','/friends'].includes(req.url)){socket.destroy();return}
      upgrade(req,socket,head)
    })
    server.on('connection',socket=>{connections.add(socket);socket.once('close',()=>connections.delete(socket))})
    server.maxConnections=72;server.requestTimeout=15000;server.headersTimeout=8000
    let retry=true
    server.on('error',err=>{
      if(active===owned&&retry&&err.code==='EADDRINUSE'){retry=false;server.listen(0,ip);return}
      send(ws,{error:'Wi-Fi sharing could not open.'});if(active===owned)stop();ws.close()
    })
    ws.once('close',()=>{if(active===owned)stop()})
    server.once('listening',()=>{
      if(active!==owned||ws.readyState!==1){server.close();return}
      owned.origin='http://'+ip+':'+server.address().port;send(ws,{origin:owned.origin})
    })
    server.listen(43979,ip)
  })
  return {isOrigin:x=>!!active?.origin&&x===active.origin,
    upgrade:(req,socket,head)=>control.handleUpgrade(req,socket,head,ws=>control.emit('connection',ws)),
    close(){stop();for(const ws of control.clients)ws.terminate();control.close()}}
}
