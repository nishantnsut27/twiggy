import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

export const cities = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']
const dietLabels = { veg: 'Vegetarian', egg: 'Egg', nonveg: 'Non-vegetarian' }
const dietOptions = { '': 'All', veg: 'Veg', egg: 'Egg', nonveg: 'Non-veg' }
export const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

// A menu can list one name at several prices, so the price says which dish is meant.
export function orderMessage(dish: { name: string; price: number }, restaurant: string) {
  return `Add the ${rupees.format(dish.price)} ${dish.name} from ${restaurant}`
}

type Restaurant = { id: string; name: string; city: string; cuisine: string; is_open: boolean; rating: number; open_hours: string }
type Dish = {
  id: string; name: string; price: number; veg_type: keyof typeof dietLabels; prep_minutes: number; spice_level: number; rating: number
}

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

export function DietMark({ type }: { type: string }) {
  return <span className={`diet-mark is-${type}`} role="img" aria-label={dietLabels[type as keyof typeof dietLabels] ?? type} />
}

function ListMessage({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
  return (
    <div className="list-message">
      <p role="status">{text}</p>
      {action && <button className="action-button" type="button" onClick={onAction}>{action}</button>}
    </div>
  )
}

function Menu({ restaurant, regionRef, diet, onDietChange, onAskGenie }: {
  restaurant: Restaurant
  regionRef: RefObject<HTMLElement | null>
  diet: string
  onDietChange: (diet: string) => void
  onAskGenie: (message: string) => void
}) {
  const query = diet ? `?veg_type=${diet}` : ''
  const { result: menu, retry } = useList<Dish>(`/api/restaurants/${restaurant.id}/menu${query}`)
  const count = menu?.items.length ?? 0

  return (
    <section className="menu" aria-labelledby="restaurant-name" ref={regionRef}>
      <div className="menu-banner">
        <div className="menu-photo" aria-hidden="true" />
        <div className="menu-banner-content">
          <h2 id="restaurant-name">{restaurant.name}</h2>
          <p>{restaurant.cuisine} · Rated {restaurant.rating} · <span className="hours">{restaurant.open_hours.replace('-', ' to ')}</span></p>
          {!restaurant.is_open && <p className="closed-note">Closed right now. You can still read the menu.</p>}
        </div>
      </div>
      <div className="menu-toolbar">
        <h3>Menu</h3>
        {menu && !menu.failed && <p className="list-count" role="status">{count} {count === 1 ? 'dish' : 'dishes'}</p>}
        <fieldset className="diet-filter">
          <legend className="sr-only">Menu filter</legend>
          {Object.entries(dietOptions).map(([value, label]) => (
            <label key={value}>
              <input className="sr-only" name="menu-filter" type="radio" checked={diet === value}
                value={value} onChange={(event) => onDietChange(event.target.value)} />
              <span>{value && <span className={`diet-mark is-${value}`} aria-hidden="true" />}{label}</span>
            </label>
          ))}
        </fieldset>
      </div>
      {!menu && <ListMessage text="Loading menu…" />}
      {menu?.failed && <ListMessage text="Could not load the menu." action="Retry menu" onAction={retry} />}
      {menu && !menu.failed && count === 0 && (
        <ListMessage text="No matching dishes." action={diet ? 'Show all dishes' : undefined} onAction={() => onDietChange('')} />
      )}
      {count > 0 && (
        <div className="dish-list">
          {menu?.items.map((dish) => (
            <article className="dish" key={dish.id}>
              <DietMark type={dish.veg_type} />
              <h4>{dish.name}</h4>
              <p className="dish-price">{rupees.format(dish.price)}</p>
              <p className="dish-details">{dish.prep_minutes} min prep · Spice {dish.spice_level}/5 · Rated {dish.rating}</p>
              {restaurant.is_open && (
                <button className="dish-order" type="button" aria-label={`Ask Genie for ${dish.name}, ${rupees.format(dish.price)}`}
                  onClick={() => onAskGenie(orderMessage(dish, restaurant.name))}>Ask Genie</button>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

export function Catalogue({ city, onCityChange, onAskGenie }: {
  city: string
  onCityChange: (city: string) => void
  onAskGenie: (message: string) => void
}) {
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
    <main className="layout">
      <section className="restaurants" aria-labelledby="restaurants-heading">
        <div className="city-picker">
          <label htmlFor="catalogue-city">City</label>
          <select id="catalogue-city" value={city} onChange={(event) => onCityChange(event.target.value)}>
            {cities.map((name) => <option key={name}>{name}</option>)}
          </select>
        </div>
        <div className="restaurant-heading">
          <h2 id="restaurants-heading">Restaurants</h2>
          {current && <p className="list-count">{restaurants?.items.filter(({ is_open }) => is_open).length} of {restaurants?.items.length} open now</p>}
        </div>
        {!restaurants && <ListMessage text="Loading restaurants…" />}
        {restaurants?.failed && <ListMessage text="Could not load restaurants." action="Retry restaurants" onAction={retry} />}
        {restaurants && !restaurants.failed && !current && <ListMessage text="No restaurants found." />}
        {current && (
          <>
            <div className="restaurant-picker">
              <label htmlFor="catalogue-restaurant">Restaurant</label>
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
                      <small>{restaurant.cuisine} · {restaurant.rating}</small>
                    </span>
                    {!restaurant.is_open && <span className="closed-tag">Closed</span>}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {current && <Menu key={current.id} restaurant={current} regionRef={menuRegion} diet={diet}
        onDietChange={setDiet} onAskGenie={onAskGenie} />}
    </main>
  )
}
