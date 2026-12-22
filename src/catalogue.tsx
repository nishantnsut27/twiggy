import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

const cities = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']
const dietLabels = { veg: 'Vegetarian', egg: 'Egg', nonveg: 'Non-vegetarian' }

type Restaurant = { id: string; name: string; cuisine: string; is_open: boolean }
type Dish = { id: string; name: string; price: number; veg_type: keyof typeof dietLabels; prep_minutes: number }

function useList<T>(url: string) {
  const [result, setResult] = useState<{ url: string; items: T[]; failed?: true }>()

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const items: T[] = await response.json()
        if (!controller.signal.aborted) setResult({ url, items })
      } catch {
        if (!controller.signal.aborted) setResult({ url, items: [], failed: true })
      }
    }

    void load()
    return () => controller.abort()
  }, [url])

  return result?.url === url ? result : undefined
}

function Menu({ restaurant }: { restaurant: Restaurant }) {
  const [diet, setDiet] = useState('')
  const query = diet ? `?veg_type=${diet}` : ''
  const menu = useList<Dish>(`/api/restaurants/${restaurant.id}/menu${query}`)

  return (
    <section>
      <h2>{restaurant.name}</h2>
      <div>
        <label htmlFor="menu-filter">Menu filter</label>{' '}
        <select id="menu-filter" value={diet} onChange={(event) => setDiet(event.target.value)}>
          <option value="">All dishes</option>
          {Object.entries(dietLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </div>
      <p role="status">
        {!menu && 'Loading menu…'}
        {menu?.failed && 'Could not load the menu. Refresh to retry.'}
        {menu && !menu.failed && !menu.items.length && 'No matching dishes.'}
      </p>
      {menu?.items.map((dish) => (
        <article key={dish.id}>
          <div>
            <strong>{dish.name}</strong>
            <small>{dietLabels[dish.veg_type]} · {dish.prep_minutes} min</small>
          </div>
          <b>₹{dish.price}</b>
        </article>
      ))}
    </section>
  )
}

function Catalogue() {
  const [city, setCity] = useState(cities[0])
  const [selected, setSelected] = useState('')
  const restaurants = useList<Restaurant>(`/api/restaurants?city=${encodeURIComponent(city)}`)
  const current = restaurants?.items.find((restaurant) => restaurant.id === selected) ?? restaurants?.items[0]

  return (
    <main>
      <header>
        <h1>Twiggy</h1>
        <div>
          <label htmlFor="catalogue-city">City</label>{' '}
          <select id="catalogue-city" value={city} onChange={(event) => {
            setCity(event.target.value)
            setSelected('')
          }}>
            {cities.map((name) => <option key={name}>{name}</option>)}
          </select>
        </div>
      </header>
      <div className="layout">
        <section>
          <h2>Restaurants</h2>
          <p role="status">
            {!restaurants && 'Loading restaurants…'}
            {restaurants?.failed && 'Could not load restaurants. Refresh to retry.'}
            {restaurants && !restaurants.failed && !current && 'No restaurants found.'}
          </p>
          {restaurants?.items.map((restaurant) => (
            <button
              key={restaurant.id}
              type="button"
              aria-pressed={restaurant.id === current?.id}
              onClick={() => setSelected(restaurant.id)}
            >
              {restaurant.name}
              <small>{restaurant.cuisine} · {restaurant.is_open ? 'Open' : 'Closed'}</small>
            </button>
          ))}
        </section>
        {current && <Menu key={current.id} restaurant={current} />}
      </div>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Catalogue />)
