import {randomBytes,randomUUID,createHash,createHmac,timingSafeEqual} from 'node:crypto'
import {WebSocketServer} from 'ws'
import {namedPlayer} from '../../packages/club/career.ts'

const digest=key=>createHash('sha256').update(key).digest('hex')
const code=()=>randomBytes(5).toString('hex').toUpperCase()
const initialSeat=(key,room,seat)=>createHmac('sha256',key).update('rookie-friend-seat-1|'+room+'|'+seat).digest('base64url')
const valid=id=>typeof id==='string'&&/^[0-9A-F]{10}$/.test(id)
const send=(ws,m)=>{if(ws?.readyState===1&&ws.bufferedAmount<65536)ws.send(JSON.stringify(m))}
export const socialSchema=`
CREATE TABLE IF NOT EXISTS rookie_private.members(code text PRIMARY KEY,secret_hash text NOT NULL,name text NOT NULL);
CREATE TABLE IF NOT EXISTS rookie_private.friendships(a text REFERENCES rookie_private.members, b text REFERENCES rookie_private.members, requested_by text NOT NULL,accepted boolean NOT NULL DEFAULT false,PRIMARY KEY(a,b),CHECK(a<b));
CREATE TABLE IF NOT EXISTS rookie_private.friend_tables(room uuid PRIMARY KEY REFERENCES rookie_private.rooms,a text REFERENCES rookie_private.members,b text REFERENCES rookie_private.members);
CREATE TABLE IF NOT EXISTS rookie_private.friend_results(room uuid REFERENCES rookie_private.friend_tables,frame int,sport text NOT NULL,winner text NOT NULL,loser text NOT NULL,PRIMARY KEY(room,frame));`

/** Friendship is durable. Availability and match offers last only while their owners are connected. */
export function friendDesk(db,authority){
  const wsServer=new WebSocketServer({noServer:true,maxPayload:2048,perMessageDeflate:false})
  const live=new Map(),offers=new Map()
  async function links(id){
    return (await db.pool.query(`SELECT m.code,m.name,f.accepted,f.requested_by FROM rookie_private.friendships f
      JOIN rookie_private.members m ON m.code=CASE WHEN f.a=$1 THEN f.b ELSE f.a END WHERE $1 IN(f.a,f.b) ORDER BY m.name,m.code`,[id])).rows
  }
  async function publish(id){
    const ws=live.get(id);if(!ws)return
    const friends=await links(id),people=[id,...friends.filter(p=>p.accepted).map(p=>p.code)]
    const results=(await db.pool.query(`SELECT m.code,m.name,count(r.room)::int played,count(r.room) FILTER(WHERE r.winner=m.code)::int wins,r.sport
      FROM rookie_private.members m JOIN rookie_private.friend_results r ON m.code IN(r.winner,r.loser)
      WHERE m.code=ANY($1) AND r.winner=ANY($1) AND r.loser=ANY($1) GROUP BY m.code,m.name,r.sport ORDER BY wins DESC,played,m.name`,[people])).rows
    const pending=[...offers.values()].find(o=>o.to===id||o.from===id)
    send(ws,{t:'club',code:id,friends:friends.map(p=>({id:p.code,name:p.name,relationship:p.accepted?'friends':p.requested_by===id?'sent':'received',presence:p.accepted?(live.get(p.code)?.playing?'Playing':live.has(p.code)?'In club':'Offline'):undefined})),results,offer:pending&&{id:pending.id,from:pending.from,to:pending.to,sport:pending.sport}})
  }
  async function notify(id){const members=await links(id);await Promise.all([id,...members.filter(p=>p.accepted).map(p=>p.code)].map(publish))}
  function removeOffer(offer){clearTimeout(offer.timer);offers.delete(offer.id);void Promise.all([publish(offer.from),publish(offer.to)]).catch(()=>{})}
  wsServer.on('connection',ws=>{
    let user='',serial=Promise.resolve(),count=0,start=Date.now()
    const authTimer=setTimeout(()=>{if(!user)ws.close(4001,'Join the club to continue')},10000)
    ws.on('error',()=>{})
    async function receive(m){
      if(!m||typeof m!=='object')throw Error('Invalid club request.')
      if(Date.now()-start>60000){count=0;start=Date.now()}if(++count>65)throw Error('Please wait a moment before trying again.')
      if(!user){
        if(m.t!=='join')throw Error('Open the friends desk first.')
        let id=m.id,key=m.key,name
        if(id||key){
          if(!valid(id)||typeof key!=='string'||key.length!==32)throw Error('This club pass could not be opened.')
          const row=(await db.pool.query('SELECT name,secret_hash FROM rookie_private.members WHERE code=$1',[id])).rows[0]
          if(!row||!timingSafeEqual(Buffer.from(row.secret_hash),Buffer.from(digest(key))))throw Error('This club pass could not be opened.')
          name=row.name
        }else{
          if(typeof m.name!=='string')throw Error('Enter a club name.')
          name=namedPlayer(m.name,'club').name;id=code();key=randomBytes(24).toString('base64url')
          await db.pool.query('INSERT INTO rookie_private.members VALUES($1,$2,$3)',[id,digest(key),name])
        }
        if(ws.readyState!==1)return
        clearTimeout(authTimer);const old=live.get(id);user=id;ws.memberName=name;ws.memberKey=key;live.set(id,ws);old?.close(4001,'Club opened in another window')
        send(ws,{t:'pass',id,key})
        // Recover an accepted invitation whose first seat grant never reached its owner.
        // After the first bind the authority's rotated reconnect token takes over.
        const current=(await db.pool.query(`SELECT s.room_id,s.seat,s.token_hash,s.generation FROM rookie_private.friend_tables t
          JOIN rookie_private.seats s ON s.room_id=t.room AND s.seat=CASE WHEN t.a=$1 THEN 'A1' ELSE 'B1' END
          JOIN rookie_private.rooms r ON r.id=t.room WHERE $1 IN(t.a,t.b) AND s.expires_at>now()
          AND r.state->>'authoritativePhase' NOT IN ('FINISHED','SUSPENDED') ORDER BY r.created_at DESC LIMIT 1`,[id])).rows[0]
        if(current){
          ws.playing=current.room_id
          if(current.generation===0){
            const reconnectToken=initialSeat(key,current.room_id,current.seat)
            if(digest(reconnectToken)===current.token_hash)send(ws,{t:'table',access:{matchId:current.room_id,seat:current.seat,reconnectToken}})
          }
        }
        await notify(id);return
      }
      if(live.get(user)!==ws)throw Error('The club is open in another window.')
      if(m.t==='refresh'){await publish(user);return}
      if(m.t==='respond'){
        const o=offers.get(m.offer);if(!o||o.to!==user||o.allocating)throw Error('This invitation has ended.')
        if(typeof m.accept!=='boolean')throw Error('Choose whether to play this invitation.')
        if(!m.accept){removeOffer(o);return}
        const host=live.get(o.from)
        if(!host||host.playing||ws.playing){removeOffer(o);throw Error('Your friend is no longer available.')}
        o.allocating=true;clearTimeout(o.timer)
        try{
          const [a,b]=await authority.allocate(o.sport,'singles','disabled',{name:host.memberName,country:'club'},o.sport==='pool'?'black':undefined,{player:{name:ws.memberName,country:'club'}},
            (c,r)=>c.query('INSERT INTO rookie_private.friend_tables VALUES($1,$2,$3)',[r.matchId,o.from,user]),
            (room,seat)=>initialSeat(seat==='A1'?host.memberKey:ws.memberKey,room,seat))
          for(const [id,access] of [[o.from,a],[user,b]]){const owner=live.get(id);if(owner){owner.playing=access.matchId;send(owner,{t:'table',access})}}
          await Promise.all([notify(o.from),notify(user)])
        }finally{removeOffer(o)}
        return
      }
      if(!valid(m.friend)||m.friend===user)throw Error('Enter your friend’s ten-character code.')
      const pair=[user,m.friend].sort()
      if(m.t==='add'){
        const existing=(await db.pool.query('SELECT code FROM rookie_private.members WHERE code=$1',[m.friend])).rows[0]
        if(!existing)throw Error('No player has that friend code.')
        const total=await db.pool.query('SELECT count(*)::int n FROM rookie_private.friendships WHERE a=ANY($1) OR b=ANY($1)',[pair])
        if(total.rows[0].n>=128)throw Error('The friends list is full.')
        await db.pool.query('INSERT INTO rookie_private.friendships(a,b,requested_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[...pair,user])
      }else if(m.t==='accept'){
        await db.pool.query('UPDATE rookie_private.friendships SET accepted=true WHERE a=$1 AND b=$2 AND requested_by=$3',[...pair,m.friend])
      }else if(m.t==='remove'){
        await db.pool.query('DELETE FROM rookie_private.friendships WHERE a=$1 AND b=$2',pair)
        for(const o of offers.values())if(pair.includes(o.from)&&pair.includes(o.to)&&!o.allocating)removeOffer(o)
      }else if(m.t==='invite'){
        if(!['pool','snooker'].includes(m.sport)||!live.has(m.friend)||live.get(m.friend).playing||ws.playing)throw Error('Both players must be in the club.')
        const friend=await db.pool.query('SELECT accepted FROM rookie_private.friendships WHERE a=$1 AND b=$2',pair)
        if(!friend.rows[0]?.accepted||[...offers.values()].some(o=>pair.includes(o.from)||pair.includes(o.to)))throw Error('Finish the current invitation first.')
        const o={id:randomUUID(),from:user,to:m.friend,sport:m.sport};o.timer=setTimeout(()=>removeOffer(o),90000);o.timer.unref();offers.set(o.id,o)
      }else throw Error('Unknown club action.')
      await Promise.all(pair.map(publish))
    }
    ws.on('message',(raw,binary)=>{if(binary){ws.close();return}serial=serial.then(()=>receive(JSON.parse(raw))).catch(e=>send(ws,{t:'error',message:e.code?'The club service is busy. Try again.':String(e.message).slice(0,110)}))})
    ws.on('close',()=>{clearTimeout(authTimer);if(!user||live.get(user)!==ws)return;live.delete(user)
      for(const o of offers.values())if(!o.allocating&&(o.to===user||o.from===user))removeOffer(o)
      void notify(user).catch(()=>{})
    })
  })
  return {upgrade:(req,s,h)=>{if(wsServer.clients.size>=128){s.destroy();return}wsServer.handleUpgrade(req,s,h,ws=>wsServer.emit('connection',ws))},
    async tableState(id,playing){
      const members=(await db.pool.query('SELECT a,b FROM rookie_private.friend_tables WHERE room=$1',[id])).rows[0]
      if(!members)return
      for(const member of [members.a,members.b]){const ws=live.get(member);if(ws&&(playing||ws.playing===id))ws.playing=playing?id:null}
      await Promise.all([members.a,members.b].map(notify))
    },
    close(){for(const o of offers.values())clearTimeout(o.timer);offers.clear();for(const ws of wsServer.clients)ws.terminate();wsServer.close()}}
}
