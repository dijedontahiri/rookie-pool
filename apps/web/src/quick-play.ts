import type {Sport} from '../../../packages/domain/index.ts'
import type {Access} from './room'
import type {Player} from '../../../packages/club/career'

export function findOpponent(server:string,sport:Sport,player:Player|undefined,signal:AbortSignal,waiting:()=>void):Promise<Access>{
  const ticket=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
  const origin=new URL(server).origin
  return new Promise((resolve,reject)=>{
    let socket:WebSocket|undefined,retries=0,timer=0,done=false
    function finish(error?:Error,seat?:Access){
      if(done)return
      done=true;clearTimeout(timer);clearTimeout(deadline);signal.removeEventListener('abort',cancel)
      if(socket&&socket.readyState<2)socket.close()
      if(error)reject(error);else resolve(seat!)
    }
    const cancel=()=>finish(new DOMException('Search cancelled','AbortError'))
    const deadline=setTimeout(()=>finish(Error('Search ended. You can search again.')),175000)
    function connect(){
      if(signal.aborted){cancel();return}
      try{socket=new WebSocket(origin.replace(/^http/,'ws')+'/quick')}catch{finish(Error('Check the match service address.'));return}
      socket.onopen=()=>socket!.send(JSON.stringify({ticket,sport,player}))
      socket.onmessage=e=>{
        let msg
        try{msg=JSON.parse(e.data)}catch{return}
        if(msg.state==='waiting')waiting()
        if(msg.state==='matched'&&msg.access?.matchId&&msg.access.reconnectToken)finish(undefined,{...msg.access,server:origin,role:'player',format:'singles'})
      }
      socket.onclose=e=>{
        if(done)return
        if(e.code===1006&&retries++<2){timer=window.setTimeout(connect,450*retries);return}
        finish(Error('The match search ended. Check the connection and search again.'))
      }
      socket.onerror=()=>{}
    }
    signal.addEventListener('abort',cancel,{once:true});connect()
  })
}
