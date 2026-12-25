import { useState } from 'react'

const files = import.meta.glob<string>('./assets/cuisines/*.webp', { eager: true, query: '?url', import: 'default' })
const kinds = 3

function fileFor(cuisine: string, kind: number, size = '') {
  const name = `./assets/cuisines/${cuisine.toLowerCase().replaceAll(' ', '-')}`
  return files[`${name}${kind ? `-${kind + 1}` : ''}${size}.webp`]
}

// The cuisine colour stays behind the photo, so a slow or failed picture leaves a plain tile instead of a broken one.
// The alt text is empty because the cuisine is always named next to the photo.
// Restaurants pass their place in the city's list of that cuisine, so neighbours show different dishes.
export function CuisinePhoto({ cuisine, place = 0, sizes, eager = false }: { cuisine: string; place?: number; sizes: string; eager?: boolean }) {
  const [failed, setFailed] = useState<string>()
  const kind = place % kinds
  const large = fileFor(cuisine, kind)
  return (
    <span className="cuisine-photo" data-cuisine={cuisine}>
      {large && failed !== large && (
        <img key={large} src={large} srcSet={`${fileFor(cuisine, kind, '-small')} 360w, ${large} 1200w`} sizes={sizes} width={1200} height={800}
          alt="" decoding="async" loading={eager ? 'eager' : 'lazy'} onError={() => setFailed(large)} />
      )}
    </span>
  )
}
