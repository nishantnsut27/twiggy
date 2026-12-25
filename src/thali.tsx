import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { restingNameSpot } from './thali-layout'
import type { createThali, ThaliState } from './thali-scene'

const stills = import.meta.glob<string>('./assets/thali/*.webp', { eager: true, query: '?url', import: 'default' })

type Props = Partial<ThaliState> & { onPick?: (index: number) => void }

// Runs heavy work once the page has loaded and the browser has nothing else to do.
export function whenQuiet(start: () => void) {
  let cancel = () => {}
  const wait = () => {
    if (!window.requestIdleCallback) {
      const timer = setTimeout(start, 300)
      cancel = () => clearTimeout(timer)
      return
    }
    const handle = requestIdleCallback(start, { timeout: 2500 })
    cancel = () => cancelIdleCallback(handle)
  }
  if (document.readyState === 'complete') wait()
  else {
    addEventListener('load', wait, { once: true })
    cancel = () => removeEventListener('load', wait)
  }
  return () => cancel()
}

// A still picture of the city's thali shows at once and the 3D one takes its place when ready. Without a GPU the picture stays.
// The scene is decorative. With `onPick`, each katori also gets a real button with its cuisine's name, and dragging turns the thali.
export function Thali({ city, cuisines = [], lids = 0, lit, closed = false, busy = false, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const names = useRef<HTMLDivElement>(null)
  const thali = useRef<ReturnType<typeof createThali>>(undefined)
  const state = useRef<ThaliState>({ city, cuisines, lids, lit, closed, busy })
  const grip = useRef<{ x: number; from: number; moved: boolean }>(undefined)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [pictured, setPictured] = useState<string>()
  const list = cuisines.join()
  const covered = closed || lids > 0
  const still = stills[`./assets/thali/${covered ? 'cover' : city?.toLowerCase()}.webp`]

  // The covered picture is for a placed order. A cart with dishes waits for the 3D thali, which shows how many there are.
  const picture = status === 'failed' || (status === 'loading' && !(lids && !closed)) ? still : undefined

  useEffect(() => {
    let left = false
    const surface = canvas.current!
    const fail = () => { if (!left) setStatus('failed') }
    surface.addEventListener('webglcontextlost', fail)
    const cancel = whenQuiet(() => {
      import('./thali-scene').then(({ createThali }) => {
        if (left) return
        thali.current = createThali(surface, state.current, (index, transform) => {
          const name = names.current?.children[index] as HTMLElement | undefined
          if (name) name.style.transform = transform
        })
        return thali.current.ready.then(() => { if (!left) setStatus('ready') })
      }).catch(fail)
    })
    return () => {
      left = true
      cancel()
      thali.current?.dispose()
      thali.current = undefined
    }
  }, [])

  useEffect(() => {
    state.current = { city, cuisines, lids, lit, closed, busy }
    thali.current?.update(state.current)
  }, [city, list, lids, lit, closed, busy])

  // Until the scene moves the names, they sit where the picture has its katoris.
  useLayoutEffect(() => {
    if (status === 'ready' || !names.current) return
    const place = () => {
      const { clientWidth, clientHeight } = box.current!
      const buttons = [...names.current?.children ?? []] as HTMLElement[]
      buttons.forEach((name, index) => { name.style.transform = restingNameSpot(buttons.length, index, clientWidth, clientHeight) })
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [list, status])

  function release(event: PointerEvent<HTMLElement>, cancelled = false) {
    const held = grip.current
    grip.current = undefined
    if (!held || !thali.current || !onPick) return
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect()
    const index = held.moved ? thali.current.front() : cancelled ? undefined : thali.current.katoriAt((event.clientX - left) / width, (event.clientY - top) / height)
    // Settles on the nearest katori, even when that one was already in front.
    thali.current.update(state.current)
    if (index !== undefined) onPick(index)
  }

  return (
    <div className={`thali is-${status}${onPick ? ' is-interactive' : ''}`} ref={box}>
      {picture && <img src={picture} alt="" width={1088} height={1008} onLoad={() => setPictured(picture)} />}
      {status === 'loading' && (!picture || pictured !== picture) && <p className="thali-wait" aria-hidden="true"><span>Loading your thali…</span></p>}
      {status !== 'failed' && (
        <canvas ref={canvas} aria-hidden="true"
          onPointerDown={onPick && ((event) => {
            if (event.button) return
            grip.current = { x: event.clientX, from: event.clientX, moved: false }
            event.currentTarget.setPointerCapture(event.pointerId)
          })}
          onPointerMove={onPick && ((event) => {
            const held = grip.current
            if (!held) return
            if (!held.moved && Math.abs(event.clientX - held.from) < 6) return
            held.moved = true
            thali.current?.turnBy((event.clientX - held.x) / event.currentTarget.clientWidth * 3.4)
            held.x = event.clientX
          })}
          onPointerUp={onPick && release}
          onPointerCancel={onPick && ((event) => release(event, true))} />
      )}
      {onPick && (
        <div className="thali-names" ref={names} role="group" aria-label="Cuisines on the thali">
          {cuisines.map((cuisine, index) => (
            <button key={cuisine} type="button" className={index === lit ? 'is-lit' : ''} onClick={() => onPick(index)}>{cuisine}</button>
          ))}
        </div>
      )}
    </div>
  )
}
