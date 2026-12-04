import {socialSchema} from './friends.mjs'
import pg from 'pg'
export async function connect(databaseUrl){
  if(!databaseUrl)throw Error('Set ROOKIE_DATABASE_URL to a dedicated ROOKIE PostgreSQL database.')
  const pool=new pg.Pool({connectionString:databaseUrl,max:6,connectionTimeoutMillis:4000})
  // pg reports idle disconnects asynchronously. Losing the advisory-lock connection ends this authority.
  pool.on('error',()=>{})
  const lease=await pool.connect()
  let lost=false,listener=null
  lease.on('error',()=>{if(!lost){lost=true;listener?.()}})
  try{
    // One room authority per database. Never split timers or seat ownership across processes.
    const {rows}=await lease.query("SELECT pg_try_advisory_lock(hashtext(current_database()),hashtext('rookie-private-authority-v1')) AS acquired")
    if(!rows[0].acquired)throw Error('An authority already owns this ROOKIE database.')
    await lease.query(`
      CREATE SCHEMA IF NOT EXISTS rookie_private;
      CREATE TABLE IF NOT EXISTS rookie_private.rooms(
        id uuid PRIMARY KEY, invite_hash text NOT NULL, state jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
      ALTER TABLE rookie_private.rooms ADD COLUMN IF NOT EXISTS watch_hash text;
      CREATE TABLE IF NOT EXISTS rookie_private.observers(
        id uuid PRIMARY KEY,room_id uuid NOT NULL REFERENCES rookie_private.rooms(id),token_hash text NOT NULL,
        previous_hash text,previous_until timestamptz,expires_at timestamptz NOT NULL,generation int NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS observers_token_lookup ON rookie_private.observers(room_id,token_hash);
      CREATE TABLE IF NOT EXISTS rookie_private.observer_history(
        room_id uuid NOT NULL REFERENCES rookie_private.rooms(id),seq bigint NOT NULL,release_at bigint NOT NULL,snapshot jsonb NOT NULL,
        PRIMARY KEY(room_id,seq));
      CREATE INDEX IF NOT EXISTS observer_release_lookup ON rookie_private.observer_history(room_id,release_at,seq);
      CREATE TABLE IF NOT EXISTS rookie_private.seats(
        room_id uuid NOT NULL REFERENCES rookie_private.rooms(id), seat text NOT NULL,
        token_hash text NOT NULL, generation int NOT NULL DEFAULT 0, expires_at timestamptz NOT NULL,
        PRIMARY KEY(room_id,seat));
      ALTER TABLE rookie_private.seats ADD COLUMN IF NOT EXISTS previous_hash text;
      ALTER TABLE rookie_private.seats ADD COLUMN IF NOT EXISTS previous_until timestamptz;
      CREATE TABLE IF NOT EXISTS rookie_private.commands(
        room_id uuid NOT NULL REFERENCES rookie_private.rooms(id), id text NOT NULL, seat text NOT NULL,
        payload_hash text NOT NULL, ack jsonb NOT NULL, PRIMARY KEY(room_id,id));
      CREATE TABLE IF NOT EXISTS rookie_private.events(
        room_id uuid NOT NULL REFERENCES rookie_private.rooms(id), seq bigint NOT NULL,
        kind text NOT NULL, detail jsonb NOT NULL, event_time timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(room_id,seq));
      CREATE TABLE IF NOT EXISTS rookie_private.shots(
        room_id uuid NOT NULL REFERENCES rookie_private.rooms(id), id text NOT NULL, stage text NOT NULL,
        input jsonb NOT NULL, trace bytea, trace_hash text, next_state jsonb, start_at bigint, end_at bigint,
        expected_revision bigint, share_hash text, PRIMARY KEY(room_id,id));
      ALTER TABLE rookie_private.shots ADD COLUMN IF NOT EXISTS stable_share_hash text;
      ALTER TABLE rookie_private.shots ADD COLUMN IF NOT EXISTS observer_trace_at bigint;
      ALTER TABLE rookie_private.shots ADD COLUMN IF NOT EXISTS observer_start_at bigint;
      ALTER TABLE rookie_private.shots ADD COLUMN IF NOT EXISTS observer_end_at bigint;
    `)
    await lease.query(socialSchema)
  }catch(e){lease.release();await pool.end();throw e}
  async function transaction(fn){
    const c=await pool.connect()
    try{
      if(lost)throw Error('Authority lease lost')
      await c.query('BEGIN');const result=await fn(c)
      if(lost)throw Error('Authority lease lost')
      await c.query('COMMIT');return result
    }
    catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
  }
  return {pool,transaction,onLeaseLost(fn){listener=fn;if(lost)listener()},async close(){listener=null;if(!lost)await lease.query('SELECT pg_advisory_unlock_all()').catch(()=>{});lease.release(lost);await pool.end()}}
}
