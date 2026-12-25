import { useState } from 'react'

const files = import.meta.glob<string>('./assets/cuisines/*.webp', { eager: true, query: '?url', import: 'default' })
const kinds = 3

function fileFor(cuisine: string, kind: number, size = '') {
  const name = `./assets/cuisines/${cuisine.toLowerCase().replaceAll(' ', '-')}`
  return files[`${name}${kind ? `-${kind + 1}` : ''}${size}.webp`]
}

// The cuisine colour stays behind the photo. A slow picture says that it is loading, and a failed one leaves a plain tile.
// The alt text is empty because the cuisine is always named next to the photo.
// Restaurants pass their place in the city's list of that cuisine, so neighbours show different dishes.
export function CuisinePhoto({ cuisine, place = 0, sizes, eager = false }: { cuisine: string; place?: number; sizes: string; eager?: boolean }) {
  const [failed, setFailed] = useState<string>()
  const [loaded, setLoaded] = useState<string>()
  const kind = place % kinds
  const large = fileFor(cuisine, kind)
  return (
    <span className="cuisine-photo" data-cuisine={cuisine}>
      {large && failed !== large && (
        <img key={large} src={large} srcSet={`${fileFor(cuisine, kind, '-small')} 360w, ${large} 1200w`} sizes={sizes} width={1200} height={800}
          alt="" decoding="async" loading={eager ? 'eager' : 'lazy'} onLoad={() => setLoaded(large)} onError={() => setFailed(large)} />
      )}
      {large && loaded !== large && failed !== large && (
        <span className="photo-wait" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4.500" width="18" height="15" rx="3" /><circle cx="8.500" cy="10" r="1.600" /><path d="m4 17 5-4 3.500 3 3.500-4 5 5" /></svg>
          <span>Photo loading</span>
        </span>
      )}
    </span>
  )
}
