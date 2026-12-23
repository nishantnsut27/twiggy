import { useEffect, useRef, useState } from 'react'
import type { createTiffin, TiffinState } from './tiffin-scene'
import poster from './assets/tiffin.webp'

// Decorative: the text next to it always says the same thing. Without a GPU the picture stands in for the scene.
export function Tiffin({ tiers, sealed, busy }: TiffinState) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const tiffin = useRef<ReturnType<typeof createTiffin>>(undefined)
  const state = useRef<TiffinState>({ tiers, sealed, busy })
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')

  useEffect(() => {
    let left = false
    const surface = canvas.current!
    const fail = () => { if (!left) setStatus('failed') }
    surface.addEventListener('webglcontextlost', fail)
    import('./tiffin-scene').then(({ createTiffin }) => {
      if (left) return
      tiffin.current = createTiffin(surface, state.current)
      setStatus('ready')
    }).catch(fail)
    return () => {
      left = true
      tiffin.current?.dispose()
    }
  }, [])

  useEffect(() => {
    state.current = { tiers, sealed, busy }
    tiffin.current?.update(state.current)
  }, [tiers, sealed, busy])

  return (
    <div className={`tiffin is-${status}`} aria-hidden="true"
      onPointerMove={({ clientX, currentTarget }) => {
        const { left, width } = currentTarget.getBoundingClientRect()
        tiffin.current?.lookAt(((clientX - left) / width) * 2 - 1)
      }}
      onPointerLeave={() => tiffin.current?.lookAt(0)}>
      {status === 'failed' ? <img src={poster} alt="" /> : <canvas ref={canvas} />}
    </div>
  )
}
