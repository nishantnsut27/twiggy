import { useState } from 'react'
import type { FormEvent } from 'react'
import { CityPicker, ListMessage, useCity, useRestaurants } from './catalogue'
import { Link, PageHeading } from './router'
import { Tiffin } from './tiffin'

export const suggestions = ['Something spicy under ₹300', 'Paneer for two', 'Kuch halka khana, jaldi chahiye']

export function Home({ onAsk }: { onAsk: (message: string) => void }) {
  const { city, choose } = useCity()
  const { items, failed, retry } = useRestaurants()
  const [message, setMessage] = useState('')
  const cuisines = new Map<string, { open: number; all: number }>()
  for (const { cuisine, is_open } of items?.filter((restaurant) => restaurant.city === city) ?? []) {
    const count = cuisines.get(cuisine) ?? { open: 0, all: 0 }
    cuisines.set(cuisine, { open: count.open + Number(is_open), all: count.all + 1 })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (message.trim()) onAsk(message.trim())
  }

  return (
    <main className="home">
      <section className="home-stage" aria-labelledby="home-heading">
        <div className="home-inner">
          <div className="home-ask">
            <PageHeading id="home-heading" title="Order food with Genie">Say what you feel like. Genie packs it, you say yes.</PageHeading>
            <form className="ask-box" onSubmit={submit}>
              <label htmlFor="home-message">What would you like to eat?</label>
              <div>
                <input id="home-message" type="text" maxLength={1000} autoComplete="off" enterKeyHint="send"
                  placeholder="Do dosa, less spicy" value={message} onChange={(event) => setMessage(event.target.value)} />
                <button className="primary-button" type="submit" disabled={!message.trim()}>Ask Genie</button>
              </div>
            </form>
            <div className="suggestions">
              {suggestions.map((text) => <button key={text} className="action-button" type="button" onClick={() => onAsk(text)}>{text}</button>)}
            </div>
          </div>
          <Tiffin tiers={3} sealed={false} busy={false} />
        </div>
      </section>
      <section className="home-cuisines" aria-labelledby="cuisines-heading">
        <div className="home-cuisines-head">
          <h2 id="cuisines-heading">{city ? `What ${city} is cooking` : 'What your city is cooking'}</h2>
          <CityPicker id="home-city" label="City" city={city} onChoose={choose} />
        </div>
        {failed && <ListMessage text="Could not load restaurants." action="Retry" onAction={retry} />}
        <ul className="cuisine-tiers" aria-busy={!cuisines.size && !failed}>
          {[...cuisines].map(([cuisine, { open, all }]) => (
            <li key={cuisine}>
              <Link className="cuisine-tier" data-cuisine={cuisine}
                to={`/restaurants?${new URLSearchParams({ city: city!, cuisine })}`}>
                <strong>{cuisine}</strong>
                <span>{open === all ? `${open} open now` : `${open} of ${all} open now`}</span>
              </Link>
            </li>
          ))}
        </ul>
        {city && <Link className="text-link" to={`/restaurants?${new URLSearchParams({ city })}`}>See every restaurant in {city}</Link>}
      </section>
    </main>
  )
}
