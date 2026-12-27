import { useEffect, useRef, useState } from 'react'
import { spokenText } from './pronunciation'
import { useDictation } from './dictation'

const synth = window.speechSynthesis

function voiceScore(voice: SpeechSynthesisVoice, lang: string) {
  const exact = voice.lang.replace('_', '-').toLowerCase() === lang.toLowerCase()
  const natural = /natural|neural|enhanced|premium|google/i.test(voice.name)
  return (exact ? 4 : 0) + (natural ? 2 : 0) + Number(voice.default)
}

function choices(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice[] {
  const matching = voices.filter(voice => voice.lang.split(/[-_]/)[0].toLowerCase() === lang.slice(0, 2))
    .sort((a, b) => voiceScore(b, lang) - voiceScore(a, lang))
  if (!matching.length && lang === 'hi-IN') return choices(voices, 'en-IN')
  return matching
}

function ReadAloud({ reply, disabled, lang }: { reply: string; disabled: boolean; lang: string }) {
  const [on, setOn] = useState(false)
  const [voices, setVoices] = useState(() => synth.getVoices())
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const current = useRef<SpeechSynthesisUtterance | null>(null)
  const options = choices(voices, lang)
  const autoName = options[0]?.name.replace(/^Microsoft /, '').split(' - ')[0]

  function stop() {
    current.current = null
    synth.cancel()
  }

  useEffect(() => {
    const refresh = () => setVoices(synth.getVoices())
    synth.addEventListener('voiceschanged', refresh)
    refresh()
    return () => {
      synth.removeEventListener('voiceschanged', refresh)
      stop()
    }
  }, [])

  function speak(text: string) {
    stop()
    setError('')
    const locale = /[\u0900-\u097f]/.test(text) ? 'hi-IN' : lang
    const available = choices(synth.getVoices(), locale)
    const voice = available.find(v => v.voiceURI === selected[locale]) ?? available[0]
    if (!voice && synth.getVoices().length) {
      setError(locale === 'hi-IN' ? 'Install a Hindi voice or try a browser with Hindi speech.' : 'No English voice available.')
      return
    }
    const utterance = new SpeechSynthesisUtterance(spokenText(text, voice?.lang ?? locale))
    current.current = utterance
    if (voice) utterance.voice = voice
    utterance.lang = voice?.lang ?? locale
    utterance.rate = 0.96
    utterance.onerror = event => {
      if (current.current !== utterance || ['canceled', 'interrupted'].includes(event.error)) return
      setError('Could not play this voice. Try another voice or check your audio settings.')
    }
    synth.speak(utterance)
  }

  useEffect(() => {
    if (disabled || !on) stop()
  }, [disabled, on])
  useEffect(() => {
    if (!disabled && on && reply) speak(reply)
  }, [reply, on])
  useEffect(() => { setError('') }, [lang])

  return <>
    <button type="button" className="read-toggle" aria-pressed={on} aria-label="Read aloud"
      onClick={() => { setError(''); setOn(!on) }}>
      <VoiceIcon name="speaker" /><span>Read aloud</span><i aria-hidden="true" />
    </button>
    {on && <div className="voice-settings">
      {options.length > 0 && <select className="voice-picker" aria-label="Reading voice" value={selected[lang] ?? ''}
        onChange={e => { stop(); setError(''); setSelected({ ...selected, [lang]: e.target.value }) }}>
        <option value="">{lang === 'hi-IN' && /^en/i.test(options[0].lang) ? 'Hinglish' : 'Auto'} · {autoName}</option>
        {options.map(v => <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>)}
      </select>}
      <button type="button" className="voice-preview" aria-label="Preview voice" disabled={disabled}
        onClick={() => speak(lang === 'hi-IN' ? 'नमस्ते! आज आप क्या खाना चाहेंगे? मसाला डोसा या इडली सांभर?'
          : 'Hi! Would you like masala dosa or idli sambar?')}>
        <VoiceIcon name="play" />Preview
      </button>
    </div>}
    {on && error && <span role="alert">{error}</span>}
  </>
}

const icons = {
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4 M9 22h6',
  speaker: 'M11 4 5 9H2v6h3l6 5z M15 9a4 4 0 0 1 0 6 M18 5a9 9 0 0 1 0 14',
  play: 'M7 4 20 12 7 20Z',
  check: 'M5 12l4 4L19 6',
  close: 'M6 6l12 12M18 6 6 18',
}

function VoiceIcon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill={name === 'play' ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>
}

export function Voice({ reply, dictate, disabled }: {
  reply: string; dictate: (text: string) => void; disabled: boolean
}) {
  const [lang, setLang] = useState(navigator.language.startsWith('hi') ? 'hi-IN' : 'en-IN')
  const mic = useDictation(disabled, dictate)
  const active = mic.phase !== 'idle'
  const listening = mic.phase === 'listening'
  const status = mic.phase === 'opening' ? 'Opening mic…' : mic.phase === 'transcribing' ? 'Transcribing…'
    : mic.phase === 'recorded' ? 'Clip ready' : mic.meter?.remaining ? 'Paused' : 'Listening'
  return <>
    <div className="voice-toolbar" hidden={active}>
      <div className="voice-input">
        {mic.available && <button type="button" className="dictate" disabled={disabled}
          title={mic.cloud ? 'Groq transcribes after a 3-second pause' : 'Use browser dictation'}
          onClick={() => void mic.start(lang)}><VoiceIcon name="mic" />Dictate</button>}
        <select aria-label="Voice language" value={lang} onChange={e => { synth?.cancel(); setLang(e.target.value) }}>
          <option value="en-IN">English</option><option value="hi-IN">Hindi / Hinglish</option>
        </select>
      </div>
      {synth && <ReadAloud lang={lang} reply={reply} disabled={disabled || active} />}
    </div>
    {active && <div className="voice-capture">
      <div className="voice-line">
        <span role="status"><VoiceIcon name="mic" />{status}</span>
        {listening && mic.meter && <div className="mic-wave" aria-hidden="true">
          {mic.meter.bars.map((bar, i) => <i key={i} style={{ transform: 'scaleY(' + (0.12 + 0.88 * bar) + ')' }} />)}
        </div>}
        {(listening || mic.phase === 'recorded') && <button className="mic-done" type="button"
          aria-label={mic.cloud ? 'Transcribe' : 'Stop listening'} onClick={mic.finish}>
          <VoiceIcon name="check" />Done
        </button>}
        <button className="mic-cancel" type="button" aria-label="Cancel" title="Cancel" onClick={mic.cancel}>
          <VoiceIcon name="close" />
        </button>
      </div>
      {mic.cloud && mic.phase !== 'transcribing' && <small>
        {mic.meter?.remaining ? 'Transcribing in ' + mic.meter.remaining + 's · Speak to continue'
          : mic.meter || mic.phase === 'opening' ? 'Groq transcribes after a 3s pause · 30s max'
          : 'Tap Done to transcribe with Groq'}
      </small>}
    </div>}
    {!mic.available && <small>{window.isSecureContext ? 'Dictation needs a supported browser.' : 'Open this page over HTTPS to dictate.'}</small>}
    {mic.error && <span role="alert">{mic.error}</span>}
    {mic.fallback && <button type="button" className="text-button" disabled={disabled}
      onClick={() => void mic.start(lang, true)}>Try browser dictation</button>}
  </>
}
