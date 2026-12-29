import { useEffect, useRef, useState } from 'react'
import { Problem, useApp } from './ui'

export type Take = { blob: Blob; url: string; ms: number }
const LIMIT = 10_000
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']

/** A short beep, so the demo can be finished where the microphone is blocked. */
function testSound(): Take {
  const rate = 8000, n = rate / 2, wav = new DataView(new ArrayBuffer(44 + n))
  const put = (at: number, s: string) => [...s].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)))
  put(0, 'RIFF'); wav.setUint32(4, 36 + n, true); put(8, 'WAVEfmt '); wav.setUint32(16, 16, true)
  wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, rate, true); wav.setUint32(28, rate, true)
  wav.setUint16(32, 1, true); wav.setUint16(34, 8, true); put(36, 'data'); wav.setUint32(40, n, true)
  for (let i = 0; i < n; i++) wav.setUint8(44 + i, 128 + 50 * Math.sin((i / rate) * 440 * 2 * Math.PI) * (1 - i / n))
  const blob = new Blob([wav], { type: 'audio/wav' })
  return { blob, url: URL.createObjectURL(blob), ms: 500 }
}

export function Recorder({ take, onTake, publish, onPublish }: {
  take: Take | null; onTake: (t: Take | null) => void; publish: boolean; onPublish: (v: boolean) => void
}) {
  const { api } = useApp()
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const rec = useRef<MediaRecorder | null>(null)
  const timer = useRef(0)

  const stop = () => { if (rec.current?.state === 'recording') rec.current.stop() }
  useEffect(() => () => { clearTimeout(timer.current); rec.current?.stream.getTracks().forEach((t) => t.stop()) }, [])

  async function start() {
    setError('')
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      setError('This browser cannot record. You can still send the translation, and someone else can record it.')
      return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })
    } catch {
      setError('The microphone is blocked. Allow it in your browser settings, or send without a recording.')
      return
    }
    const chunks: Blob[] = []
    const r = new MediaRecorder(stream, { mimeType: TYPES.find((t) => MediaRecorder.isTypeSupported(t)), audioBitsPerSecond: 24_000 })
    const began = performance.now()
    r.ondataavailable = (e) => chunks.push(e.data)
    r.onstop = () => {
      clearTimeout(timer.current)
      stream.getTracks().forEach((t) => t.stop())
      setRecording(false)
      const ms = Math.min(Math.round(performance.now() - began), LIMIT)
      if (ms < 300) return setError('That was too short. Tap Record, speak, then tap Stop.')
      const blob = new Blob(chunks, { type: r.mimeType })
      onTake({ blob, url: URL.createObjectURL(blob), ms })
    }
    rec.current = r
    r.start()
    setRecording(true)
    timer.current = window.setTimeout(stop, LIMIT)
  }

  return (
    <div className="recorder">
      {recording ? (
        <button type="button" className="rec live" onClick={stop}><i /> Stop</button>
      ) : (
        <button type="button" className="rec" onClick={start}><i /> {take ? 'Record again' : 'Record'}</button>
      )}
      {recording && <span className="hint" role="status">Speak now. Up to 10 seconds.</span>}
      {!recording && take && <audio controls src={take.url} aria-label="Your recording" />}
      {!recording && take && (
        <label className="tick">
          <input type="checkbox" checked={publish} onChange={(e) => onPublish(e.target.checked)} />
          <span>My voice may be published in the free dataset. Copies people have downloaded cannot be recalled.</span>
        </label>
      )}
      <Problem>{error}</Problem>
      {api.demo && error && !take && <button type="button" onClick={() => { setError(''); onTake(testSound()) }}>Use a test sound (demo only)</button>}
    </div>
  )
}
