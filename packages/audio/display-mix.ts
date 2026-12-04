// The TV keeps one stereo track while the local and network tables change audio contexts.
type Output={context:AudioContext;node:AudioNode}
const outputs=new Set<Output>()
let active:ReturnType<typeof createMix>|undefined

function createMix(context:AudioContext){
  const target=context.createMediaStreamDestination()
  const taps=new Map<Output,{feed:MediaStreamAudioDestinationNode;input:MediaStreamAudioSourceNode}>()
  let onTV=false
  function add(output:Output){
    if(taps.has(output))return
    const feed=output.context.createMediaStreamDestination()
    const input=context.createMediaStreamSource(feed.stream)
    input.connect(target);output.node.connect(feed);taps.set(output,{feed,input})
    if(onTV)output.node.disconnect(output.context.destination)
  }
  function drop(output:Output){
    const tap=taps.get(output)
    if(!tap)return
    if(onTV)output.node.connect(output.context.destination)
    output.node.disconnect(tap.feed);tap.input.disconnect()
    tap.feed.stream.getTracks().forEach(track=>track.stop())
    taps.delete(output)
  }
  return {
    track:target.stream.getAudioTracks()[0],add,drop,
    routeToTV(enabled:boolean){
      if(enabled===onTV)return
      for(const {node,context} of taps.keys()){
        if(enabled)node.disconnect(context.destination)
        else node.connect(context.destination)
      }
      onTV=enabled
    },
    stop(){
      for(const output of taps.keys())drop(output)
      target.stream.getTracks().forEach(track=>track.stop())
      void context.close().catch(()=>{})
      if(active?.track===target.stream.getAudioTracks()[0])active=undefined
    },
  }
}

export function registerTableOutput(context:AudioContext,node:AudioNode){
  const output={context,node}
  outputs.add(output);active?.add(output)
  return ()=>{active?.drop(output);outputs.delete(output)}
}

export function openDisplayMix(){
  if(typeof AudioContext==='undefined'||!AudioContext.prototype.createMediaStreamDestination)return
  active?.stop()
  const context=new AudioContext({latencyHint:'interactive'})
  const mix=createMix(context)
  active=mix
  for(const output of outputs)mix.add(output)
  void context.resume().catch(()=>{})
  return mix
}
