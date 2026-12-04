import {useEffect,useRef,useState} from 'react'
import {Users,UserPlus,Trophy,Mail,Check,Wifi} from 'lucide-react'
import {startNativeRoomService,type Access} from './room'
import {RoomLink} from '../../../packages/ui/RoomLink'
import {club} from '../../../packages/club/store'
type Friend={id:string;name:string;relationship:'friends'|'received'|'sent';presence?:string}
type Board={code:string;friends:Friend[];results:{code:string;name:string;played:number;wins:number;sport:string}[];offer?:{id:string;from:string;to:string;sport:string}}
export function useFriends(service:string,receive:(a:Access)=>void){
  const [board,setBoard]=useState<Board|null>(null),[error,setError]=useState(''),[connected,setConnected]=useState(false)
  const socket=useRef<WebSocket|null>(null),receiveRef=useRef(receive),stamp=useRef(0)
  receiveRef.current=receive
  function close(){stamp.current++;const old=socket.current;socket.current=null;old?.close();setConnected(false);setBoard(null)}
  useEffect(()=>()=>{stamp.current++;socket.current?.close();socket.current=null},[service])
  const send=(data:unknown)=>{if(socket.current?.readyState===1)socket.current.send(JSON.stringify(data))}
  async function open(name:string){
    if(socket.current&&socket.current.readyState<2)return
    const id=++stamp.current;setError('');setConnected(false)
    try{
      await startNativeRoomService(service);if(id!==stamp.current)return
      const origin=new URL(service).origin,key='rookie-friend-pass-'+origin
      // Local-network ports can differ on a busy host. Retain the pass for the selected service origin.
      const ws=new WebSocket(origin.replace(/^http/,'ws')+'/friends');socket.current=ws
      ws.onopen=()=>{let pass={};try{pass=JSON.parse(localStorage.getItem(key)??'{}')}catch{}send({t:'join',name,...pass})}
      ws.onmessage=event=>{if(socket.current!==ws)return
        const m=JSON.parse(event.data)
        if(m.t==='pass'){try{localStorage.setItem(key,JSON.stringify({id:m.id,key:m.key}))}catch{}setConnected(true)}
        if(m.t==='club')setBoard(m)
        if(m.t==='error')setError(m.message)
        if(m.t==='table')receiveRef.current({...m.access,server:origin,format:'singles',viaFriends:true})
      }
      ws.onclose=()=>{if(socket.current===ws){socket.current=null;setConnected(false);setBoard(null);setError('The club connection closed. Reconnect to see your friends.')}}
      ws.onerror=()=>{if(socket.current===ws)setError('The match service could not be reached. Check the connection and rejoin.')}
    }catch(e){setError((e as Error).message)}
  }
  function reconnect(){
    try{if(localStorage.getItem('rookie-friend-pass-'+new URL(service).origin))void open(club.get().player.name)}catch{}
  }
  return {board,error,connected,send,open,close,reconnect}
}
export function Friends({desk,wifi,local,shareWifi}:{desk:ReturnType<typeof useFriends>;wifi:string;local:boolean;shareWifi:()=>void}){
  const [name,setName]=useState(club.get().player.name),[friend,setFriend]=useState(''),[sport,setSport]=useState<'pool'|'snooker'>('pool')
  const {board,send}=desk,rows=board?.results.filter(r=>r.sport===sport)??[]
  useEffect(()=>{desk.reconnect()},[])
  return <div className="friends-desk">
    {!board?<form onSubmit={e=>{e.preventDefault();void desk.open(name)}}><label className="room-field">Club name<input aria-label="Club name" required maxLength={32} value={name} onChange={e=>setName(e.target.value)}/></label><p>Friends can see when you are in the club. Accepted head-to-head games count toward your friends leaderboard.</p><button className="room-primary"><Users/>Join friends club</button></form>:<>
      <div className="friend-pass"><span>Your friend code</span><strong data-my-code>{board.code}</strong></div>
      <form className="add-friend" onSubmit={e=>{e.preventDefault();send({t:'add',friend:friend.toUpperCase()});setFriend('')}}><input aria-label="Friend code" placeholder="Friend code" minLength={10} maxLength={10} required value={friend} onChange={e=>setFriend(e.target.value.trim())}/><button aria-label="Add friend"><UserPlus/></button></form>
      <div className="room-picker"><button aria-pressed={sport==='pool'} onClick={()=>setSport('pool')}>8-ball</button><button aria-pressed={sport==='snooker'} onClick={()=>setSport('snooker')}>Snooker</button></div>
      {board.offer&&<div className="friend-offer"><Mail/><b>{board.offer.from===board.code?'Invitation sent':(board.friends.find(f=>f.id===board.offer?.from)?.name??'Friend')+' invited you to '+(board.offer.sport==='pool'?'8-ball':'snooker')}</b>{board.offer.to===board.code&&<><button onClick={()=>send({t:'respond',offer:board.offer?.id,accept:true})}>Play now</button><button onClick={()=>send({t:'respond',offer:board.offer?.id,accept:false})}>Decline</button></>}</div>}
      {board.friends.map(f=><div className="friend-row" key={f.id}><span><b>{f.name}</b><small>{f.relationship==='received'?'Friend request':f.relationship==='sent'?'Request sent':f.presence}</small></span>
        {f.relationship==='received'?<button onClick={()=>send({t:'accept',friend:f.id})}><Check/>Accept</button>:f.relationship==='friends'&&<button disabled={!!board.offer||f.presence!=='In club'} onClick={()=>send({t:'invite',friend:f.id,sport})}>Invite to play</button>}
        <button aria-label={'Remove '+f.name} onClick={()=>send({t:'remove',friend:f.id})}>×</button></div>)}
      <section className="friends-ranking" aria-label="Friends leaderboard"><h2><Trophy/>Friends leaderboard</h2>{rows.length?<table><thead><tr><th>Player</th><th>Played</th><th>Wins</th></tr></thead><tbody>{rows.map(r=><tr key={r.code}><td>{r.name}</td><td>{r.played}</td><td>{r.wins}</td></tr>)}</tbody></table>:<p>Finish a {sport==='pool'?'pool rack':'snooker frame'} with a friend to enter the board.</p>}</section>
    </>}
    {local&&<button className="room-secondary" onClick={shareWifi}><Wifi/>{wifi?'Close Wi-Fi club':'Open club on Wi-Fi'}</button>}
    {wifi&&<RoomLink title="Invite to this club" value={wifi+'/#friends=1'} label="Club address" field="club-address" copyLabel="Copy club address"/>}
    {desk.error&&<p role="alert">{desk.error}</p>}
  </div>
}
