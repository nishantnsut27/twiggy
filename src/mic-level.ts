export const pauseMs = 3000

// Require sustained input so a click alone doesn't start the silence countdown.
export function speechDetector() {
  let floor = 0.002
  let consecutive = 0
  let lastVoice: number | undefined
  return (level: number, now: number) => {
    const loud = level > Math.max(0.007, floor * 3)
    if (!loud) floor += (level - floor) * 0.08
    consecutive = loud ? consecutive + 1 : 0
    if (consecutive >= 3 || (loud && lastVoice !== undefined && now - lastVoice < 250)) lastVoice = now
    const quiet = lastVoice === undefined ? 0 : now - lastVoice
    return {
      heard: lastVoice !== undefined,
      remaining: quiet >= 500 ? Math.ceil((pauseMs - quiet) / 1000) : undefined,
      finished: quiet >= pauseMs && !loud,
    }
  }
}

export type Meter = { bars: number[]; heard: boolean; remaining?: number }

export function monitorMic(context: AudioContext, stream: MediaStream, update: (meter: Meter) => void, finish: () => void) {
  const source = context.createMediaStreamSource(stream)
  const analyser = context.createAnalyser()
  analyser.fftSize = 2048
  source.connect(analyser)
  const data = new Float32Array(analyser.fftSize)
  const detect = speechDetector()
  const bars: number[] = Array(32).fill(0)
  let peak = 0
  let tick = 0
  const interval = window.setInterval(() => {
    if (context.state !== 'running') return
    analyser.getFloatTimeDomainData(data)
    let sum = 0
    for (const value of data) sum += value * value
    const level = Math.sqrt(sum / data.length)
    const { heard, remaining, finished } = detect(level, performance.now())
    if (finished) return finish()
    peak = Math.max(peak, level)
    if (++tick % 2) return
    bars.shift()
    bars.push(Math.min(1, Math.sqrt(Math.max(0, peak - 0.003) * 2.5)))
    peak = 0
    update({ bars: [...bars], heard, remaining })
  }, 50)
  return () => {
    clearInterval(interval)
    source.disconnect()
  }
}
