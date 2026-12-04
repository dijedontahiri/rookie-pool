type Progress = {done?:boolean;received?:number;total?:number;error?:string}
let registration:Promise<ServiceWorkerRegistration>|undefined
function getRegistration(){
  if(!('serviceWorker' in navigator))throw Error('Offline saving needs HTTPS or localhost in a supported browser.')
  if(import.meta.env.DEV)throw Error('Offline saving is available in the production build.')
  registration??=navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).catch(error=>{registration=undefined;throw error})
  return registration
}
export async function offline(action:'save'|'status',progress?:(n:number)=>void):Promise<boolean>{
  if(action==='save')void navigator.storage?.persist?.().catch(()=>false)
  const sw=(await getRegistration()).active
  if(!sw)throw Error('The offline worker is starting. Try again.')
  const version=document.querySelector<HTMLMetaElement>('meta[name="rookie-build"]')?.content
  return new Promise((resolve,reject)=>{
    const channel=new MessageChannel();let timeout:ReturnType<typeof setTimeout>
    const close=()=>{clearTimeout(timeout);channel.port1.close()}
    const arm=()=>{clearTimeout(timeout);timeout=setTimeout(()=>{close();reject(Error('Download interrupted. Retry to resume saving the table.'))},45000)}
    arm()
    channel.port1.onmessage=({data}:{data:Progress})=>{
      arm()
      if(data.error){close();reject(Error(data.error))}
      else if(data.done!==undefined){close();resolve(data.done)}
      else if(data.total)progress?.((data.received??0)/data.total)
    }
    sw.postMessage({action,version},[channel.port2])
  })
}
