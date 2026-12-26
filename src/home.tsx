import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { CityPicker, ListMessage, useCity, useCuisines, useRestaurants } from './catalogue'
import { CuisinePhoto } from './cuisine-photo'
import { Link, PageHeading } from './router'
import { Thali, whenQuiet } from './thali'

export function suggestions() {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
  const meal = hour < 5 ? 'Quick late-night snack' : hour < 11 ? 'Light breakfast' :
    hour < 16 ? 'Spicy lunch' : hour < 19 ? 'Quick evening snack' : 'Mild dinner'
  return ['Suggest a ' + meal.toLowerCase(), 'Something spicy under ₹300', 'Paneer for two', 'Kuch halka khana, jaldi chahiye']
}

const phone = '(max-width: 760px)'
const openText = ({ open, all }: { open: number; all: number }) => open === all ? `${open} open now` : `${open} of ${all} open now`

// A browser builds the drawing code for a leaning card when it first shows one, which can freeze the first scroll for a second.
// So one almost invisible copy leans once while the page is still at rest.
function rehearse(row: Element) {
  const copy = row.cloneNode(true) as HTMLElement
  copy.className = 'cuisine-row rehearsal'
  copy.inert = true
  document.body.append(copy)
  // Counted in frames, because the first one can take longer than the whole movement would.
  let shown = 0
  let frame = requestAnimationFrame(function lean() {
    if (++shown > 40) return copy.remove()
    copy.style.animationDelay = `${shown * -25}ms`
    if (shown === 14) copy.classList.add('is-lit')
    frame = requestAnimationFrame(lean)
  })
  return () => {
    cancelAnimationFrame(frame)
    copy.remove()
  }
}

// The row at the middle of the free part of the screen. On phones the thali covers the top.
function useRowInView(names: string) {
  const list = useRef<HTMLUListElement>(null)
  const [row, setRow] = useState<number>()

  useEffect(() => {
    setRow(undefined)
    const rows = [...list.current!.children]
    if (!rows.length) return
    const media = matchMedia(phone)
    let observer: IntersectionObserver
    const watch = () => {
      observer?.disconnect()
      observer = new IntersectionObserver((entries) => {
        const entered = entries.filter((entry) => entry.isIntersecting).at(-1)
        if (entered) setRow(rows.indexOf(entered.target))
        // Above the first row nothing is chosen. Below the last row, the last one stays.
        else if (entries.some(({ target, boundingClientRect, rootBounds }) => target === rows[0] && boundingClientRect.top > (rootBounds?.top ?? 0))) {
          setRow(undefined)
        }
      }, { rootMargin: media.matches ? '-70% 0px -30% 0px' : '-50% 0px -50% 0px' })
      rows.forEach((element) => observer.observe(element))
    }
    watch()
    media.addEventListener('change', watch)
    let tidy = () => {}
    const cancel = matchMedia('(prefers-reduced-motion: reduce)').matches
      ? tidy : whenQuiet(() => { tidy = rehearse(rows[0].firstElementChild!) })
    return () => {
      cancel()
      tidy()
      observer.disconnect()
      media.removeEventListener('change', watch)
    }
  }, [names])

  return { list, row }
}

export function Home({ onAsk }: { onAsk: (message: string) => void }) {
  const { city, choose } = useCity()
  const { failed, retry } = useRestaurants()
  const cuisines = useCuisines(city)
  const [message, setMessage] = useState('')
  const [pointed, setPointed] = useState<number>()
  const question = useRef<HTMLInputElement>(null)
  const { list, row } = useRowInView(cuisines.map(({ cuisine }) => cuisine).join())
  // A tapped or turned katori opens its card. Scrolling on hands the thali back to the list.
  const [picked, setPicked] = useState<{ index: number; from: number }>()
  const lit = picked?.index ?? pointed ?? row
  const card = picked && cuisines[picked.index]

  useEffect(() => {
    const letGo = () => {
      setPointed(undefined)
      setPicked((current) => current && Math.abs(scrollY - current.from) > 40 ? undefined : current)
    }
    addEventListener('scroll', letGo, { passive: true })
    return () => removeEventListener('scroll', letGo)
  }, [])

  useEffect(() => setPicked(undefined), [city])
  useEffect(() => {
    if (!picked) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setPicked(undefined) }
    addEventListener('keydown', close)
    return () => removeEventListener('keydown', close)
  }, [picked])

  const step = (by: number) => setPicked((current) => current && { ...current, index: (current.index + by + cuisines.length) % cuisines.length })
  const linkTo = (cuisine: string) => `/restaurants?${new URLSearchParams({ city: city!, cuisine })}`

  function submit(event: FormEvent) {
    event.preventDefault()
    if (message.trim()) onAsk(message.trim())
    else question.current?.focus()
  }

  return (
    <main className="home">
      <div className="home-inner">
        <section className="home-ask" aria-labelledby="home-heading">
          <PageHeading id="home-heading" title="Order food with Genie">Say what you feel like. Genie finds it, you say yes.</PageHeading>
          <form className="ask-box" onSubmit={submit}>
            <label htmlFor="home-message">What would you like to eat?</label>
            <div>
              <input id="home-message" ref={question} type="text" maxLength={1000} autoComplete="off" enterKeyHint="send"
                placeholder="Do dosa, less spicy" value={message} onChange={(event) => setMessage(event.target.value)} />
              <button className="primary-button is-key" type="submit">Ask Genie</button>
            </div>
          </form>
          <div className="suggestions">
            {suggestions().map((text) => <button key={text} className="action-button" type="button" onClick={() => onAsk(text)}>{text}</button>)}
          </div>
        </section>
        <div className="home-vessel">
          <Thali city={city} cuisines={cuisines.map(({ cuisine }) => cuisine)} lit={lit} onPick={(index) => setPicked({ index, from: scrollY })} />
          {card && (
            <div className="cuisine-card" role="group" aria-label="Chosen cuisine">
              <CuisinePhoto key={card.cuisine} cuisine={card.cuisine} sizes="150px" eager />
              <div className="cuisine-card-text" key={`${card.cuisine} text`} role="status">
                <strong>{card.cuisine}</strong>
                <p>{openText(card)}</p>
                <Link className="primary-button is-key" to={linkTo(card.cuisine)}>See restaurants</Link>
              </div>
              <div className="cuisine-card-keys">
                <button type="button" aria-label="Previous cuisine" onClick={() => step(-1)}>‹</button>
                <button type="button" aria-label="Next cuisine" onClick={() => step(1)}>›</button>
                <button type="button" aria-label="Close" onClick={() => setPicked(undefined)}>×</button>
              </div>
            </div>
          )}
        </div>
        <section className="home-cuisines" aria-labelledby="cuisines-heading">
          <div className="home-cuisines-head">
            <h2 id="cuisines-heading">{city ? `What ${city} is cooking` : 'What your city is cooking'}</h2>
            <CityPicker id="home-city" label="City" city={city} onChoose={choose} />
          </div>
          {failed && <ListMessage text="Could not load restaurants." action="Retry" onAction={retry} />}
          <ul className="cuisine-rows" ref={list} aria-busy={!cuisines.length && !failed} onPointerLeave={() => setPointed(undefined)}>
            {cuisines.map(({ cuisine, open, all }, index) => (
              <li key={cuisine}>
                <Link className={index === lit ? 'cuisine-row is-lit' : 'cuisine-row'} to={linkTo(cuisine)}
                  onPointerMove={({ pointerType, movementX, movementY }) => {
                    if (pointerType === 'mouse' && (movementX || movementY)) setPointed(index)
                  }}
                  onFocus={({ currentTarget }) => {
                    // Centring the focused row lights it the same way scrolling does.
                    if (currentTarget.matches(':focus-visible')) requestAnimationFrame(() => currentTarget.scrollIntoView({ block: 'center' }))
                  }}>
                  <CuisinePhoto cuisine={cuisine} sizes="(max-width: 760px) 100vw, 50vw" eager={index === 0} />
                  <span className="cuisine-row-text">
                    <strong>{cuisine}</strong>
                    <span>{openText({ open, all })}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {city && <Link className="text-link" to={`/restaurants?${new URLSearchParams({ city })}`}>See every restaurant in {city}</Link>}
        </section>
      </div>
    </main>
  )
}
