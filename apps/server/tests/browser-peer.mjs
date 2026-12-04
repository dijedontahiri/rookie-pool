import {EventEmitter} from 'node:events'

/** A real Chromium origin + native browser WebSocket per isolated seat context.
 * These protocol tests measure full frame transport. Separate game UI E2Es drive the HUD. */
export async function browserTransport(browser,port){
  const scope=await browser.newContext(),page=await scope.newPage()
  const ws=new EventEmitter()
  ws.terminate=()=>{void scope.close().catch(()=>{})}
  ws.send=data=>void page.evaluate(value=>window.testPeer.send(value),data).catch(e=>ws.emit('error',e))
  await page.exposeFunction('notifyTransport',(type,data)=>{if(type==='message')ws.emit(type,Buffer.from(data));else ws.emit(type,data)})
  await page.goto('http://127.0.0.1:'+port+'/api/health')
  // Defer opening until the familiar event-based adapter has installed its listeners.
  ws.open=()=>page.evaluate(port=>{
    const peer=window.testPeer=new WebSocket('ws://127.0.0.1:'+port+'/ws')
    peer.addEventListener('open',()=>window.notifyTransport('open'))
    peer.addEventListener('error',()=>window.notifyTransport('error','BROWSER_WEBSOCKET_ERROR'))
    peer.addEventListener('message',e=>window.notifyTransport('message',e.data))
  },port)
  return ws
}
