import { useState } from 'react'

const files = import.meta.glob<string>('./assets/cuisines/*.webp', { eager: true, query: '?url', import: 'default' })
const fileFor = (cuisine: string, size = '') => files[`./assets/cuisines/${cuisine.toLowerCase().replaceAll(' ', '-')}${size}.webp`]

// The cuisine colour stays behind the photo, so a slow or failed picture leaves a plain tile instead of a broken one.
// The alt text is empty because the cuisine is always named next to the photo.
export function CuisinePhoto({ cuisine, sizes, eager = false }: { cuisine: string; sizes: string; eager?: boolean }) {
  const [failed, setFailed] = useState<string>()
  const large = fileFor(cuisine)
  return (
    <span className="cuisine-photo" data-cuisine={cuisine}>
      {large && failed !== cuisine && (
        <img key={cuisine} src={large} srcSet={`${fileFor(cuisine, '-small')} 360w, ${large} 1200w`} sizes={sizes} width={1200} height={800}
          alt="" decoding="async" loading={eager ? 'eager' : 'lazy'} onError={() => setFailed(cuisine)} />
      )}
    </span>
  )
}
