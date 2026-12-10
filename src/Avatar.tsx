import { useEffect, useRef, useState } from 'react'
import type { AgentManager } from '@d-id/client-sdk'
import { Video, Square, Volume2 } from 'lucide-react'
import { api, errorText } from './api.ts'
import { avatarSessionSchema } from './liveTypes.ts'

export function Avatar({ speech, muted = false }: { speech: string; muted?: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const manager = useRef<AgentManager | null>(null)
  const generation = useRef(0)
  const [state, setState] = useState('Disconnected')
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (video.current) {
      video.current.muted = muted
    }
  }, [muted])

  useEffect(() => () => {
    generation.current++
    const current = manager.current
    manager.current = null
    void current?.disconnect().catch(() => console.error('[aria-avatar] Disconnect failed during cleanup.'))
  }, [])

  async function connect() {
    const version = ++generation.current
    setBusy(true)
    setError('')
    setState('Connecting')
    let current: AgentManager | undefined
    try {
      const previous = manager.current
      manager.current = null
      await previous?.disconnect()
      const session = await api('avatar', avatarSessionSchema, {})
      const { createAgentManager } = await import('@d-id/client-sdk')
      if (version !== generation.current) return
      current = await createAgentManager(session.agentId, {
        auth: { type: 'key', clientKey: session.clientKey },
        analytics: { enabled: false },
        streamOptions: { fluent: true },
        callbacks: {
          onSrcObjectReady(stream) {
            if (version !== generation.current || !video.current) return
            video.current.srcObject = stream
            void video.current.play().catch(() => {
              if (version === generation.current) setError('Avatar playback was blocked. Use the video play control.')
            })
          },
          onVideoStateChange(value) { if (version === generation.current) setState(`Stream ${value}`) },
          onConnectionStateChange(value) {
            if (version !== generation.current) return
            setState(value)
            setConnected(value === 'connected')
          },
          onError() { if (version === generation.current) { setError('D-ID reported a streaming failure. Reconnect to retry.'); setConnected(false) } },
        },
      })
      if (version !== generation.current) { await current.disconnect(); return }
      manager.current = current
      await current.connect()
      if (version !== generation.current) await current.disconnect()
    } catch (err) {
      if (version === generation.current) {
        setError(errorText(err))
        setState('Connection failed')
        setConnected(false)
        manager.current = null
      }
      await current?.disconnect().catch(() => console.error('[aria-avatar] Failed session cleanup.'))
    } finally { if (version === generation.current) setBusy(false) }
  }

  async function disconnect() {
    generation.current++
    const current = manager.current
    manager.current = null
    setBusy(true)
    setConnected(false)
    setState('Disconnecting')
    try { await current?.disconnect(); setState('Disconnected') }
    catch (err) { setError(errorText(err)) }
    finally { if (video.current) video.current.srcObject = null; setBusy(false) }
  }

  async function speak() {
    if (!manager.current || muted) return
    const version = generation.current
    setBusy(true)
    setError('')
    try { await manager.current.speak({ type: 'text', input: speech }) }
    catch (err) { if (version === generation.current) setError(errorText(err)) }
    finally { if (version === generation.current) setBusy(false) }
  }

  return <section className="avatar-panel stack">
    <div className="section-title"><h3>D-ID presence</h3><span className="badge">{muted ? `${state} · Muted` : state}</span></div>
    <video ref={video} poster="/aria-avatar-poster.png" autoPlay playsInline muted={muted} controls aria-label="D-ID live avatar" />
    <div className="cluster">
      <button onClick={() => void connect()} disabled={busy || connected}><Video size={16} />Connect avatar</button>
      <button onClick={() => void disconnect()} disabled={state === 'Disconnected' || state === 'Disconnecting'} aria-label="Disconnect avatar"><Square size={16} /></button>
      <button onClick={() => void speak()} disabled={!connected || busy || muted}><Volume2 size={16} />Speak script</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <p className="subtle">Studio WebRTC preview of Aria&apos;s D-ID V4 Expressive agent (active Teams calls stream server-side LiveKit Echo + synced WebRTC audio into Aria&apos;s 720p native call video). Only the public script is spoken.</p>
  </section>
}
