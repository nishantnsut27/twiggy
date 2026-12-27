import { ApiError, badInput } from '../http'

const prompts = {
  en: 'Indian dishes: masala dosa, dosas, idlis, chole bhature, paneer tikka, biryani, thali. Prices in rupees.',
  hi: 'खाने का ऑर्डर: 1 पनीर टिक्का, 2 इडली, 3 मसाला डोसा, 4 थाली, छोले भटूरे और बिरयानी। बजट 500 रुपये।',
}

export async function transcribe(config: { keys: string[]; baseUrl: string }, audio: Buffer, type: string,
  language: unknown, signal: AbortSignal) {
  if (language !== 'en' && language !== 'hi') badInput('Choose English or Hindi.')
  if (!Buffer.isBuffer(audio) || !audio.length || !/^audio\/(webm|ogg|mp4|wav)$/.test(type)) {
    badInput('Record a voice message first.')
  }
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(audio)], { type }), 'order.' + type.slice(6))
  form.set('model', 'whisper-large-v3-turbo')
  form.set('language', language)
  form.set('temperature', '0')
  form.set('prompt', prompts[language])
  form.set('response_format', 'verbose_json')

  for (const key of config.keys) {
    const response = await fetch(config.baseUrl + '/audio/transcriptions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form, signal,
    }).catch(() => undefined)
    if (!response) break
    if (!response.ok) {
      await response.body?.cancel()
      if ([401, 403, 429].includes(response.status)) continue
      if (response.status === 400) badInput('Could not read the recording. Try recording again.')
      break
    }
    const result = await response.json().catch(() => null)
    if (typeof result?.text !== 'string') break
    const text = result.text.trim()
    const segments = result.segments as { no_speech_prob: number }[] | undefined
    if (!text || (segments?.length && segments.every(s => s.no_speech_prob > 0.8))) {
      throw new ApiError(422, 'no_speech', 'No speech detected. Try again a little closer to the mic.')
    }
    // Limit spelling corrections to known dish phrases. Never guess a quantity or an approval.
    return text.replace(/\bmasala doses\b/gi, 'masala dosas')
      .replace(/\bmasala dose\b/gi, 'masala dosa')
      .replace(/\b(?:idle|idly) samb(?:ar|har)\b/gi, 'idli sambar')
      .slice(0, 1000)
  }
  throw new ApiError(503, 'transcription_unavailable', 'Voice transcription is busy. Try again or type your message.')
}
