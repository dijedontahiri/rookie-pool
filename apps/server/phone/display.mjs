import {randomInt} from 'node:crypto'
import {WebSocketServer} from 'ws'

export function pairingPin(previous){
  let value
  do { value=String(randomInt(100000,1000000)) } while(value===previous)
  return value
}
export function attemptWindow(){
  let since=Date.now(),count=0
  return ()=>{if(Date.now()-since>60000){since=Date.now();count=0}return ++count<=8}
}

// The receiver exchanges media signaling and playback status. Room commands stay on their own channel.
export function displayRelay(host, onPresence){
  const sockets=new WebSocketServer({noServer:true,maxPayload:65536,perMessageDeflate:false})
  let display=null,pin=pairingPin(),share,heartbeat
  const admit=attemptWindow()
  function send(ws,message){if(ws?.readyState===1)ws.send(JSON.stringify(message))}
  function description(s){return typeof s==='string'&&s.length<60000&&s.startsWith('v=0')&&s.includes('m=video')}
  function release(ws){
    if(display!==ws)return
    clearInterval(heartbeat)
    display=null;share=undefined
    onPresence(false);send(host,{t:'display',up:false,pin})
  }
  function monitor(ws){
    let responsive=true
    ws.on('pong',()=>{responsive=true})
    heartbeat=setInterval(()=>{
      if(!responsive){release(ws);ws.terminate();return}
      responsive=false;ws.ping()
    },8000)
    heartbeat.unref()
  }
  function upgrade(req,socket,head){
    if(sockets.clients.size>=5){socket.destroy();return}
    sockets.handleUpgrade(req,socket,head,ws=>{
      let tagged=false
      ws.on('error',()=>{})
      const timer=setTimeout(()=>{if(display!==ws)ws.close(4001,'Enter the TV code')},15000)
      ws.on('message',(buf,binary)=>{
        if(ws.readyState!==1)return
        let m;try{if(binary)throw Error();m=JSON.parse(buf)}catch{ws.close(4001,'Invalid display message');return}
        if(ws!==display){
          if(m?.t!=='join'||!admit()||m.key!==pin||display){ws.close(4001,'Check the code on the game screen');return}
          clearTimeout(timer);display=ws;tagged=m.playback===1;pin=pairingPin(pin);monitor(ws);onPresence(true)
          send(ws,{t:'paired'});send(host,{t:'display',up:true});return
        }
        if(share===undefined)return
        const taggedReply=(tagged&&share!==null)||m?.share!==undefined
        if(taggedReply&&m?.share!==share)return
        if(m?.t==='answer'&&description(m.sdp))send(host,{t:'display-answer',share:share??undefined,sdp:m.sdp})
        else if(m?.t==='playback'&&typeof m.playing==='boolean'&&typeof m.muted==='boolean'&&typeof m.audio==='boolean')send(host,{t:'display-playback',share:share??undefined,playing:m.playing,muted:m.muted,audio:m.audio})
        else if(!tagged&&m?.t==='watching')send(host,{t:'display-playing',share:share??undefined})
      })
      ws.once('close',()=>{clearTimeout(timer);release(ws)})
    })
  }
  function signal(m){
    if(m.t==='display-offer'&&description(m.sdp)&&display){share=Number.isSafeInteger(m.share)?m.share:null;send(display,{t:'offer',share:share??undefined,sdp:m.sdp});return}
    if(m.t==='display-stop'){share=undefined;send(display,{t:'stop'})}
    if(m.t==='display-disconnect'&&display){
      const prior=display
      release(prior)
      prior.close(1000,'Display disconnected')
    }
  }
  return {get pin(){return pin},get connected(){return !!display},upgrade,signal,close(){for(const ws of sockets.clients)ws.terminate();sockets.close()}}
}
