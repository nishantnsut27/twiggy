import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

const cities = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']
const dietLabels = { veg: 'Vegetarian', egg: 'Egg', nonveg: 'Non-vegetarian' }
const dietOptions = { '': 'All dishes', ...dietLabels }
const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

type Restaurant = { id: string; name: string; city: string; cuisine: string; is_open: boolean }
type Dish = { id: string; name: string; price: number; veg_type: keyof typeof dietLabels; prep_minutes: number }

function useList<T>(url: string) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ url: string; attempt: number; items: T[]; failed?: true }>()

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const items: T[] = await response.json()
        if (!controller.signal.aborted) setResult({ url, attempt, items })
      } catch {
        if (!controller.signal.aborted) setResult({ url, attempt, items: [], failed: true })
      }
    }

    void load()
    return () => controller.abort()
  }, [url, attempt])

  return {
    result: result?.url === url && result.attempt === attempt ? result : undefined,
    retry: () => setAttempt((previous) => previous + 1),
  }
}

function Availability({ open }: { open: boolean }) {
  return <span className={open ? 'availability is-open' : 'availability'}>{open ? 'Open' : 'Closed'}</span>
}

function ListMessage({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
  return (
    <div className="list-message">
      <p role="status">{text}</p>
      {action && <button className="action-button" type="button" onClick={onAction}>{action}</button>}
    </div>
  )
}

function Menu({ restaurant, regionRef, diet, onDietChange }: {
  restaurant: Restaurant
  regionRef: RefObject<HTMLElement | null>
  diet: string
  onDietChange: (diet: string) => void
}) {
  const query = diet ? `?veg_type=${diet}` : ''
  const { result: menu, retry } = useList<Dish>(`/api/restaurants/${restaurant.id}/menu${query}`)
  const count = menu?.items.length ?? 0

  return (
    <section className="menu" aria-labelledby="restaurant-name" ref={regionRef}>
      <div className="menu-banner">
        <div className="menu-photo" aria-hidden="true" />
        <div className="menu-banner-content">
          <Availability open={restaurant.is_open} />
          <h2 id="restaurant-name">{restaurant.name}</h2>
          <p>{restaurant.cuisine} <span aria-hidden="true">·</span> {restaurant.city}</p>
        </div>
      </div>
      <div className="menu-toolbar">
        <h3>Menu</h3>
        {menu && !menu.failed && <p className="list-count" role="status">{count} {count === 1 ? 'dish' : 'dishes'}</p>}
      </div>
      <fieldset className="diet-filter">
        <legend className="sr-only">Menu filter</legend>
        {Object.entries(dietOptions).map(([value, label]) => (
          <label key={value}>
            <input className="sr-only" name="menu-filter" type="radio" checked={diet === value}
              value={value} onChange={(event) => onDietChange(event.target.value)} />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>
      {!menu && <ListMessage text="Loading menu…" />}
      {menu?.failed && <ListMessage text="Could not load the menu." action="Retry menu" onAction={retry} />}
      {menu && !menu.failed && count === 0 && (
        <ListMessage text="No matching dishes." action={diet ? 'Show all dishes' : undefined} onAction={() => onDietChange('')} />
      )}
      {count > 0 && (
        <div className="dish-list">
          {menu?.items.map((dish) => (
            <article className="dish" key={dish.id}>
              <h4>{dish.name}</h4>
              <p className="dish-price">{rupees.format(dish.price)}</p>
              <div className="dish-details">
                <span className={`diet-tag diet-${dish.veg_type}`}>{dietLabels[dish.veg_type]}</span>
                <span>{dish.prep_minutes} min prep</span>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

function Catalogue() {
  const [city, setCity] = useState(cities[0])
  const [selected, setSelected] = useState('')
  const [diet, setDiet] = useState('')
  const menuRegion = useRef<HTMLElement>(null)
  const { result: restaurants, retry } = useList<Restaurant>(`/api/restaurants?city=${encodeURIComponent(city)}`)
  const current = restaurants?.items.find((restaurant) => restaurant.id === selected) ?? restaurants?.items[0]

  function selectRestaurant(id: string) {
    setSelected(id)
    const menu = menuRegion.current
    if (menu && menu.getBoundingClientRect().top < 0) menu.scrollIntoView({ block: 'start' })
  }

  return (
    <>
      <header className="masthead">
        <div className="masthead-inner">
          <h1 className="wordmark"><span className="brand-mark" aria-hidden="true" />Twiggy</h1>
          <div className="city-picker">
            <label htmlFor="catalogue-city">City</label>
            <select id="catalogue-city" value={city} onChange={(event) => {
              setCity(event.target.value)
              setSelected('')
              setDiet('')
            }}>
              {cities.map((name) => <option key={name}>{name}</option>)}
            </select>
          </div>
        </div>
      </header>
      <main className="layout">
        <section className="restaurants" aria-labelledby="restaurants-heading">
          <div className="restaurant-heading">
            <h2 id="restaurants-heading">Restaurants</h2>
            {current && <p className="list-count">{restaurants?.items.length} in {city}</p>}
          </div>
          {!restaurants && <ListMessage text="Loading restaurants…" />}
          {restaurants?.failed && <ListMessage text="Could not load restaurants." action="Retry restaurants" onAction={retry} />}
          {restaurants && !restaurants.failed && !current && <ListMessage text="No restaurants found." />}
          {current && (
            <>
              <div className="restaurant-picker">
                <label className="sr-only" htmlFor="catalogue-restaurant">Restaurant</label>
                <select id="catalogue-restaurant" value={current.id} onChange={(event) => selectRestaurant(event.target.value)}>
                  {restaurants?.items.map((restaurant) => (
                    <option key={restaurant.id} value={restaurant.id}>
                      {restaurant.name}{restaurant.id === current.id ? '' : ` · ${restaurant.cuisine}`}
                    </option>
                  ))}
                </select>
              </div>
              <ul className="restaurant-list">
                {restaurants?.items.map((restaurant) => (
                  <li key={restaurant.id}>
                    <button className="restaurant-button" type="button" aria-pressed={restaurant.id === current.id}
                      onClick={() => selectRestaurant(restaurant.id)}>
                      <span className="restaurant-summary">
                        <strong>{restaurant.name}</strong>
                        <small>{restaurant.cuisine}</small>
                      </span>
                      <Availability open={restaurant.is_open} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        {current && <Menu key={current.id} restaurant={current} regionRef={menuRegion} diet={diet} onDietChange={setDiet} />}
      </main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Catalogue />)
