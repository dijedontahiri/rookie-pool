/** Offline and private LAN browsers both expose getRandomValues. Only secure origins expose randomUUID. */
export function strokeId():string {
  if(typeof crypto.randomUUID==='function')return crypto.randomUUID()
  const bytes=crypto.getRandomValues(new Uint8Array(16))
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}
export async function contentDigest(value:ArrayBuffer) {
  const data=crypto.subtle?new Uint8Array(await crypto.subtle.digest('SHA-256',value))
    :(await import('@noble/hashes/sha2.js')).sha256(new Uint8Array(value))
  return Array.from(data,n=>n.toString(16).padStart(2,'0')).join('')
}
