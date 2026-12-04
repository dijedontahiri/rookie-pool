import {PairCode} from './PairCode'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Smartphone, Maximize2, Cast, MonitorPlay, Cable } from 'lucide-react'
import { Dialog } from './controls'
import { phoneCue } from './phone-host'
import './phone-cue.css'
export function TVEntry({onClick}:{onClick?:()=>void}){
  if (import.meta.env.MODE === 'demo') return null
  return <button className="phone-entry tv-entry"  onClick={()=>{onClick?.();phoneCue.open();window.dispatchEvent(new Event('rookie:open-tv'))}}><Cast aria-hidden="true"/> TV mode</button>
}
export function PhoneEntry({ onClick }: { onClick?: () => void }) {
  if (import.meta.env.MODE === 'demo') return null
  return (
    <button
      className="phone-entry"
      onClick={() => {
        onClick?.()
        phoneCue.open();window.dispatchEvent(new Event('rookie:open-phone'))
      }}
    >
      <Smartphone aria-hidden="true" /> Phone cue
    </button>
  )
}
export function PhoneOverlay() {
  const [tab,setTab]=useState<'phone'|'tv'>('phone')
  useEffect(()=>{const open=()=>setTab('tv');const phone=()=>setTab('phone');window.addEventListener('rookie:open-tv',open);window.addEventListener('rookie:open-phone',phone);return()=>{window.removeEventListener('rookie:open-tv',open);window.removeEventListener('rookie:open-phone',phone)}},[])
  const s = useSyncExternalStore(phoneCue.subscribe, phoneCue.get)
  if (!s.shown)
    return s.beacon ? (
      <button
        type="button"
        className={'cue-beacon' + (s.large ? ' enlarged' : '')}
        aria-label="Resize camera tracking marker"
        onClick={() => phoneCue.setLarge(!s.large)}
      >
        <img src="./handset/sight.svg" alt="Phone camera tracking marker" />
        <Maximize2 aria-hidden="true" />
      </button>
    ) : null
  return (
    <Dialog name={tab==='tv'?'TV mode':'Phone cue'} onClose={phoneCue.dismiss}>
      <div className="casting-tabs" role="group" aria-label="Play on TV"><button aria-pressed={tab==='phone'} onClick={()=>setTab('phone')}><Smartphone/>Phone cue</button><button aria-pressed={tab==='tv'} onClick={()=>setTab('tv')}><Cast/>TV display</button></div>
      <div className="phone-pair" data-mode={tab}>
        {s.phase === 'starting' && (
          <p role="status">Opening a connection on your Wi-Fi…</p>
        )}
        {s.phase === 'error' && (
          <>
            <p role="alert">{s.error}</p>
            <button className="pair-primary" onClick={phoneCue.open}>
              Try pairing again
            </button>
          </>
        )}
        {tab==='phone' && s.phase === 'invite' && (
          <>
            <PairCode url={s.url} />
            <div className="pair-copy">
              <h3>Scan to pair</h3>
              <p>Connect to the same Wi-Fi, then scan with your phone. Choose touch or camera on the controller.</p>
              <a
                href={s.url}
                target="_blank"
                rel="noreferrer"
                aria-label="Open phone controller link"
              >
                Open controller link
              </a>
              {s.phonePin&&<details className="manual-pair"><summary>Pair with a code</summary><p>Open <b>{new URL(s.url).host}</b> on the phone and enter <strong>{s.phonePin}</strong>.</p></details>}
              <button className="pair-primary" onClick={phoneCue.dismiss}>Continue on this screen</button>
            </div>
          </>
        )}
        {tab==='phone' && s.phase === 'paired' && s.desk !== 'off' && (
          <div className="pair-copy">
            <h3>{s.desk==='active' ? 'Computer camera connected' : 'Track the phone from this computer'}</h3>
            <p>{s.desk==='unavailable' ? 'The computer camera is unavailable. You can keep playing with touch.' : 'Face the phone screen toward this computer’s camera. The game measures the square on your phone to aim and play strokes.'}</p>
            {s.desk==='request' && <button className="pair-primary" onClick={phoneCue.startDesk}>Use computer camera</button>}
            {s.desk==='starting' && <p role="status">Waiting for camera permission…</p>}
            {s.desk==='active' && <button className="pair-primary" onClick={phoneCue.dismiss}>Return to game</button>}
            <button onClick={()=>{phoneCue.stopDesk();phoneCue.dismiss()}}>Use touch instead</button>
          </div>
        )}
        {tab==='phone' && s.phase === 'paired' && s.desk === 'off' && (
          <>
            <div className="pair-symbol">
              {s.camera ? (
                <img
                  src="./handset/sight.svg"
                  alt="Camera calibration marker"
                />
              ) : (
                <Smartphone />
              )}
            </div>
            <div className="pair-copy">
              <h3>Phone connected</h3>
              <p>
                {s.camera
                  ? 'Point the rear camera at this square. It follows you to the table.'
                  : 'Swipe on your phone to aim, or choose Camera for motion control.'}
              </p>
              <button className="pair-primary" onClick={phoneCue.dismiss}>
                Return to game
              </button>
            </div>
          </>
        )}
        {tab==='phone' && s.phase === 'reconnect' && (
          <div className="pair-copy">
            <h3>Phone disconnected</h3>
            <p>Return to the controller on your phone to reconnect.</p>
            <button onClick={phoneCue.replacePhone}>Pair another phone</button>
          </div>
        )}
        {tab==='phone' && s.fingerprint && (
          <details className="pair-trust">
            <summary>Camera certificate</summary>
            <p>
              For advanced phone-browser camera setup, compare this fingerprint with the certificate on your phone.
            </p>
            <b>{s.certLabel}</b>
            <code>{s.fingerprint}</code>
          </details>
        )}
        {tab==='tv'&&<div className="tv-options">
          {s.displayUrl&&<section><MonitorPlay/><div><h3>{s.displayConnected?'TV connected':'Connect a TV browser'}</h3>
          {s.displayConnected?<><p role="status">{s.displayStatus||'Share this game tab with your TV.'}</p><button className="pair-primary" onClick={s.displaySharing?phoneCue.stopDisplay:phoneCue.shareDisplay}>{s.displaySharing?'Stop sharing':'Share game'}</button> <button onClick={phoneCue.dismiss}>Return to game</button></>:<><p>Open this address on the TV using the same Wi-Fi.</p><a href={s.displayUrl} target="_blank" rel="noreferrer" aria-label="Open TV display">{s.displayUrl.replace('http://','')}</a><strong className="cast-pin" aria-label="TV pairing code">{s.displayPin}</strong></>}
          </div></section>}
          <section><Cable/><div><h3>AirPlay, Chromecast or HDMI</h3><p>For AirPlay, select the TV in Mac Control Centre → Screen Mirroring. In Chrome, choose Cast from the browser menu and share this tab. HDMI uses your connected display.</p>
          {window.__ROOKIE_NATIVE_OFFLINE__&&<button className="pair-primary" onClick={()=>window.webkit?.messageHandlers?.rookieHost?.postMessage('choose-tv')}>Choose Mac display</button>}</div></section>
          <button onClick={()=>setTab('phone')}><Smartphone/> Pair a phone controller</button>
        </div>}
        {tab==='phone'&&s.phase==='invite'&&!s.displayConnected&&<button className="pair-end" onClick={phoneCue.end}>Cancel pairing</button>}
        {tab==='phone'&&(s.phase==='paired'||s.phase==='reconnect')&&<button className="pair-end" onClick={s.displayConnected?phoneCue.replacePhone:phoneCue.end}>{s.displayConnected?'Disconnect phone':'End phone session'}</button>}
        {tab==='tv'&&s.displayConnected&&<button className="pair-end" onClick={phoneCue.disconnectDisplay}>Disconnect TV</button>}
      </div>
    </Dialog>
  )
}
