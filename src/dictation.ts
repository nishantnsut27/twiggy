import { useEffect, useRef, useState } from 'react'
import { problemText, request } from './session'
import { monitorMic, type Meter } from './mic-level'

interface Recognition {
  lang: string
  start(): void
  stop(): void
  abort(): void
  onstart: () => void
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onerror: (event: { error: string }) => void
  onend: () => void
}
type Constructor = new () => Recognition
const browser = window as Window & { SpeechRecognition?: Constructor; webkitSpeechRecognition?: Constructor }
const Recognizer = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
const format = navigator.mediaDevices &&
  ['audio/webm', 'audio/mp4', 'audio/ogg'].find(type => window.MediaRecorder?.isTypeSupported?.(type))

const noSpeech = 'No speech detected. Try again a little closer to the mic.'
function micError(reason: string) {
  switch (reason) {
    case 'NotAllowedError': case 'not-allowed': return 'Allow microphone access in your site and device settings, then try again.'
    case 'NotFoundError': return 'No microphone found. Connect a mic and try again.'
    case 'NotReadableError': case 'audio-capture': return 'Microphone unavailable. Close other apps using it and try again.'
    case 'no-speech': return noSpeech
    case 'network': case 'service-not-allowed': return 'Browser dictation is unavailable. Check your connection or try another browser.'
    case 'language-not-supported': return 'This browser does not support the selected language.'
    default: return 'Recording stopped. Try again or type your message.'
  }
}

type Phase = 'idle' | 'opening' | 'listening' | 'recorded' | 'transcribing'
type Session = { cancel: () => void; finish?: () => void }

export function useDictation(disabled: boolean, dictate: (text: string) => void) {
  const active = useRef<Session | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [fallback, setFallback] = useState(false)
  const [nativeMode, setNativeMode] = useState(!format)
  const [meter, setMeter] = useState<Meter>()

  function cancel() {
    const session = active.current
    active.current = null
    session?.cancel()
    setMeter(undefined)
    setPhase('idle')
  }

  useEffect(() => {
    if (disabled) cancel()
    const leave = () => cancel()
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      const session = active.current
      active.current = null
      session?.cancel()
    }
  }, [disabled])

  async function start(lang: string, native = !format) {
    if (disabled || active.current) return
    window.speechSynthesis?.cancel()
    setError('')
    setFallback(false)
    setNativeMode(native)
    setPhase('opening')
    const controller = new AbortController()
    let stream: MediaStream | undefined
    let input: Recognition | undefined
    let context: AudioContext | undefined
    let stopMeter: (() => void) | undefined
    let timer: number
    const release = () => {
      stopMeter?.()
      stopMeter = undefined
      void context?.close().catch(() => {})
      context = undefined
      stream?.getTracks().forEach(track => track.stop())
    }
    const session: Session = {
      cancel() {
        clearTimeout(timer)
        controller.abort()
        release()
        input?.abort()
      },
    }
    active.current = session

    function end(text: string, message = '', offerBrowser = false) {
      if (active.current !== session) return
      cancel()
      if (text.trim()) dictate(text.trim())
      else setError(message || noSpeech)
      setFallback(offerBrowser && Boolean(Recognizer))
    }

    try {
      if (native && Recognizer) {
        const recognition = input = new Recognizer()
        recognition.lang = lang
        recognition.onstart = () => {
          if (active.current === session) setPhase('listening')
        }
        recognition.onresult = event => end(Array.from(event.results, result => result[0].transcript).join(' '))
        recognition.onerror = event => end('', micError(event.error))
        recognition.onend = () => end('')
        session.finish = () => {
          clearTimeout(timer)
          timer = window.setTimeout(() => end(''), 4000)
          try { recognition.stop() } catch { end('', micError('recording')) }
        }
        timer = window.setTimeout(() => end('', 'Dictation timed out. Try again.'), 45_000)
        recognition.start()
        return
      }

      // Create the context during the tap, before the permission dialog consumes user activation.
      try {
        context = new AudioContext()
        void context.resume().catch(() => {})
      } catch { /* Manual transcription still works without audio analysis. */ }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (active.current !== session) return release()
      const recorder = new MediaRecorder(stream, { mimeType: format, audioBitsPerSecond: 64000 })
      const chunks: Blob[] = []
      let submit = false
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      recorder.onerror = () => end('', micError('recording'), true)
      recorder.onstop = () => {
        clearTimeout(timer)
        release()
        if (active.current !== session) return
        const clip = new Blob(chunks, { type: format })
        if (!clip.size) return end('')
        session.finish = async () => {
          session.finish = undefined
          setPhase('transcribing')
          try {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)])
            const result = await request<{ text: string }>('/api/genie/transcribe?lang=' + lang.slice(0, 2),
              { method: 'POST', body: clip, signal })
            end(result.text)
          } catch (error) {
            const timeout = error instanceof Error && error.name === 'TimeoutError'
            end('', timeout ? 'Transcription timed out. Try a shorter recording.' : problemText(error), true)
          }
        }
        if (submit) session.finish()
        else setPhase('recorded')
      }
      session.finish = () => {
        if (active.current !== session || submit) return
        submit = true
        if (recorder.state === 'recording') recorder.stop()
      }
      recorder.start()
      setPhase('listening')
      let heard = false
      if (context) {
        try {
          stopMeter = monitorMic(context, stream, reading => {
            if (active.current !== session) return
            heard = reading.heard
            setMeter(reading)
          }, session.finish)
        } catch { /* Keep the recorder and the Done button available. */ }
      }
      timer = window.setTimeout(() => {
        if (recorder.state !== 'recording') return
        if (heard) session.finish?.()
        else if (stopMeter && context?.state === 'running') end('')
        else recorder.stop()
      }, 30_000)
    } catch (error) {
      const name = error instanceof Error ? error.name : ''
      end('', micError(name), !native && name !== 'NotAllowedError')
    }
  }

  return {
    phase, meter, error, fallback, start, cancel, finish: () => active.current?.finish?.(),
    available: Boolean(format || Recognizer), cloud: phase === 'idle' ? Boolean(format) : !nativeMode,
  }
}
