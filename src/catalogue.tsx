import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { profileData } from './customer'
import { navigate, useLocation } from './router'
import { useToken } from './session'

export const cities = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']
const cityKey = 'twiggy-city'
const dietLabels: Record<string, string> = { veg: 'Vegetarian', egg: 'Contains egg', nonveg: 'Non-vegetarian' }
export const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})
export const rated = (rating: number | string) => `Rated\u00a0${Number(rating).toFixed(1)}`

export type Restaurant = { id: string; name: string; city: string; cuisine: string; is_open: boolean; rating: number; open_hours: string }

export const lastCity = () => cities.find((city) => city === localStorage.getItem(cityKey))
export const rememberCity = (city: string) => localStorage.setItem(cityKey, city)

// The address decides the city, then the profile, then the last choice. Undefined means the profile is still loading.
export function useCity() {
  const { pathname, query } = useLocation()
  const token = useToken()
  const { value: profile, failed } = profileData.use()
  const requested = cities.find((name) => name.toLowerCase() === query.get('city')?.toLowerCase())
  const waiting = !requested && token && !profile && !failed
  return {
    city: waiting ? undefined : requested ?? profile?.city ?? lastCity() ?? cities[0],
    choose(city: string) {
      rememberCity(city)
      const next = new URLSearchParams(query)
      next.set('city', city)
      navigate(`${pathname}?${next}`, { replace: true })
    },
  }
}

const saved = new Map<string, unknown>()

// Shows the last answer at once when a customer comes back to a page, then checks for a newer one.
export function useList<T>(url: string) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ url: string; items?: T[]; failed?: boolean }>()

  useEffect(() => {
    const controller = new AbortController()
    fetch(url, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error()))
      .then((items: T[]) => {
        saved.set(url, items)
        setResult({ url, items })
      })
      .catch(() => { if (!controller.signal.aborted) setResult({ url, failed: true }) })
    return () => controller.abort()
  }, [url, attempt])

  const current = result?.url === url ? result : undefined
  const items = current?.items ?? saved.get(url) as T[] | undefined
  return {
    items,
    failed: !items && Boolean(current?.failed),
    retry() {
      setResult(undefined)
      setAttempt((previous) => previous + 1)
    },
  }
}

export const useRestaurants = () => useList<Restaurant>('/api/restaurants')

// Where a restaurant stands among those with its cuisine in its city. It stays the same whatever the list is filtered to.
export function placeAmong(items: Restaurant[], { id, city, cuisine }: Restaurant) {
  return items.filter((other) => other.city === city && other.cuisine === cuisine).findIndex((other) => other.id === id)
}

// The cuisines a city has, in the order its restaurants are listed.
export function useCuisines(city?: string) {
  const { items } = useRestaurants()
  const cuisines = new Map<string, { cuisine: string; open: number; all: number }>()
  for (const { cuisine, is_open } of items?.filter((restaurant) => restaurant.city === city) ?? []) {
    const { open, all } = cuisines.get(cuisine) ?? { open: 0, all: 0 }
    cuisines.set(cuisine, { cuisine, open: open + Number(is_open), all: all + 1 })
  }
  return [...cuisines.values()]
}

export function DietMark({ type }: { type: string }) {
  return <span className={`diet-mark is-${type}`} role="img" aria-label={dietLabels[type] ?? type} />
}

export function ListMessage({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
  return (
    <div className="list-message">
      <p role="status">{text}</p>
      {action && <button className="action-button" type="button" onClick={onAction}>{action}</button>}
    </div>
  )
}

export function CityPicker({ id, label, city, onChoose }: {
  id: string
  label: string
  city?: string
  onChoose: (city: string) => void
}) {
  return (
    <div className="city-picker">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={city ?? ''} disabled={!city} onChange={(event) => onChoose(event.target.value)}>
        {!city && <option value="">Loading…</option>}
        {cities.map((name) => <option key={name}>{name}</option>)}
      </select>
    </div>
  )
}

// One choice out of a few, with a highlight that slides to the selected one.
export function Segments({ legend, name, value, options, onChange }: {
  legend: string
  name: string
  value: string
  options: { value: string; label: ReactNode }[]
  onChange: (value: string) => void
}) {
  const group = useRef<HTMLDivElement>(null)
  const [mark, setMark] = useState<CSSProperties>()
  const values = options.map((option) => option.value).join()

  useLayoutEffect(() => {
    const box = group.current!
    const place = () => {
      const chosen = box.querySelector<HTMLElement>('label:has(:checked)')
      setMark(chosen ? {
        width: chosen.offsetWidth, height: chosen.offsetHeight, transform: `translate(${chosen.offsetLeft}px, ${chosen.offsetTop}px)`,
      } : undefined)
      return chosen
    }
    const chosen = place()
    if (chosen) box.scrollTo({ left: chosen.offsetLeft - (box.clientWidth - chosen.offsetWidth) / 2 })
    const observer = new ResizeObserver(place)
    box.querySelectorAll('label').forEach((label) => observer.observe(label))
    return () => observer.disconnect()
  }, [value, values])

  return (
    <fieldset className="segments">
      <legend className="sr-only">{legend}</legend>
      <div className="segments-track" ref={group}>
        {mark && <span className="segments-mark" style={mark} aria-hidden="true" />}
        {options.map((option) => (
          <label key={option.value}>
            <input className="sr-only" type="radio" name={name} value={option.value} checked={option.value === value}
              onChange={() => onChange(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
