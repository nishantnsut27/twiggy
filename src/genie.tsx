import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent, KeyboardEvent, ReactNode } from 'react'
import { AddControl, CartLines, cartSummary, CartTotal, countText, NewCartDialog, type ChangeCart } from './cart'
import { DietMark, rated, rupees, useCuisines } from './catalogue'
import { allergenNames, cartData, diets, profileData, useCartChange } from './customer'
import {
  streamMessage, type Cart, type Checkout, type Conversation, type GenieEvent, type Order, type PendingCheckout,
  type Step, type ToolStep, type Turn,
} from './genie-stream'
import { GroupLink } from './genie-extras'
import { Voice } from './voice'
import { suggestions } from './home'
import { newerOrder, OrderCard } from './order'
import { Link, PageHeading } from './router'
import { problemText, request, RequestError, wait, type Profile } from './session'
import { Thali } from './thali'
import { describeTool } from './tool-summary'
import './genie.css'

export type Opening = { message: string; send: boolean }

function applyEvent(turn: Turn, { event, data }: GenieEvent): Turn {
  const steps = [...turn.steps]
  const last = steps.at(-1)
  switch (event) {
    case 'text':
      if (last?.type === 'text') steps[steps.length - 1] = { type: 'text', text: last.text + data.delta }
      else steps.push({ type: 'text', text: data.delta })
      break
    case 'tool': {
      const index = steps.findIndex((step) => step.type === 'tool' && step.id === data.id && step.status === 'running')
      if (index < 0) steps.push(data)
      else steps[index] = data
      break
    }
    case 'checkout':
      steps.push(data)
      break
    case 'done':
      return { ...turn, status: data.status }
  }
  return { ...turn, steps }
}

function withoutUnfinishedText(turn: Turn): Turn {
  const steps = [...turn.steps]
  while (steps.at(-1)?.type === 'text') steps.pop()
  return { ...turn, steps, status: 'running' }
}

function ToolTrace({ step }: { step: ToolStep }) {
  const summary = describeTool(step)
  return (
    <details className={`tool tool-${step.status}`}>
      <summary>
        <span className="tool-mark" aria-hidden="true" />
        <span className="tool-label">{summary}</span>
      </summary>
      <div className="tool-detail" tabIndex={0} role="region" aria-label={`Details: ${summary}`}>
        <p className="tool-heading">{step.name}{step.duration_ms !== undefined && ` · ${step.duration_ms} ms`}</p>
        <pre>{JSON.stringify(step.args, null, 2)}</pre>
        {step.result && <><p className="tool-heading">Result</p><pre>{step.result}</pre></>}
      </div>
    </details>
  )
}

type DishPick = { id: string; name: string; restaurant: string; price: number; spice: string; rating: string; minutes?: string; diet: string }
const searchLine = /^(\S+) (.+) \| \S+ (.+) \| ₹(\d+) \| spice (\d) \| rated ([\d.]+)(?: \| (\d+) min)? \| (veg|egg|nonveg) \| allergens: /
const mostPicks = 5

function searchResults(step: Step): DishPick[] {
  if (step.type !== 'tool' || step.name !== 'search_restaurants' || step.status !== 'done') return []
  return (step.result ?? '').split('\n').flatMap((line) => {
    const [, id, name, restaurant, price, spice, rating, minutes, diet] = searchLine.exec(line) ?? []
    return id ? [{ id, name, restaurant, price: Number(price), spice, rating, minutes, diet }] : []
  })
}

// Every row and every fact comes from a search in this turn. The reply can only narrow the list, never add to it.
function picksFrom(turn: Turn): DishPick[] {
  if (turn.steps.some((step) => step.type === 'checkout' || step.type === 'order' ||
    (step.type === 'tool' && (step.name === 'add_to_cart' || step.name === 'update_cart') && step.status === 'done'))) return []
  const reply = turn.steps.map((step) => step.type === 'text' ? step.text : '').join(' ').toLowerCase()
  const searches = turn.steps.map(searchResults).filter((found) => found.length)
  const all = [...new Map(searches.flat().map((pick) => [pick.id, pick])).values()]
  // In the order of the reply, so "the first one" means the same dish to the customer and to Genie.
  // Genie often leaves out a size such as "(Regular)", but a different size that it did write is a different dish.
  const place = ({ name }: DishPick) => {
    const full = name.toLowerCase()
    const at = reply.indexOf(full)
    if (at >= 0 || !full.endsWith(')')) return at
    const short = full.slice(0, full.lastIndexOf(' ('))
    const after = reply.indexOf(short)
    return after >= 0 && !reply.startsWith(' (', after + short.length) ? after : -1
  }
  const named = all.filter((pick) => place(pick) >= 0).sort((a, b) => place(a) - place(b))
  const exact = named.filter((pick) => reply.includes(pick.restaurant.toLowerCase()))
  return (exact.length ? exact : named.length ? named : searches.at(-1) ?? []).slice(0, mostPicks)
}

function TurnPicks({ turn, busy, onChange }: { turn: Turn; busy: boolean; onChange?: ChangeCart }) {
  const picks = picksFrom(turn)
  if (!picks.length) return null
  return (
    <ul className="picks" aria-label="Dishes Genie found">
      {picks.map((pick) => (
        <li key={pick.id}>
          <DietMark type={pick.diet} />
          <div className="pick-text">
            <strong>{pick.name}</strong>
            <p>{pick.restaurant}</p>
            <p>{pick.minutes && `${pick.minutes} min · `}Spice {pick.spice}/5 · {rated(pick.rating)}</p>
          </div>
          <span className="dish-price">{rupees.format(pick.price)}</span>
          {onChange && <AddControl id={pick.id} name={pick.name} price={pick.price} busy={busy} onChange={onChange} />}
        </li>
      ))}
    </ul>
  )
}

function CheckoutCard({ checkout, active, onAnswer }: {
  checkout: Checkout
  active: boolean
  onAnswer: (message: string) => void
}) {
  const { value: profile } = profileData.use()
  const expiry = new Date(checkout.expires_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
  if (!active) {
    return (
      <section className="chat-card is-closed" aria-label="Checkout">
        <p className="checkout-question">{checkout.question}</p>
        <p className="card-note">This confirmation is closed.</p>
      </section>
    )
  }
  return (
    <section className="chat-card" aria-label="Checkout">
      <CartLines cart={checkout} />
      <CartTotal cart={checkout} />
      {profile && (
        <p className="checkout-address">
          {profile.address ? `Delivering to ${profile.address}` : <>No delivery address saved. <Link to="/profile">Add one</Link></>}
        </p>
      )}
      <p className="checkout-question">{checkout.question}</p>
      <div className="card-actions">
        <button className="primary-button is-key" type="button" onClick={() => onAnswer('Yes')}>Yes</button>
        <button className="action-button" type="button" onClick={() => onAnswer('Not yet')}>Not yet</button>
      </div>
      <p className="card-note">This price is held until {expiry}.</p>
    </section>
  )
}

// Consecutive tool calls form one trace.
function grouped(steps: Step[]) {
  const groups: { index: number; tools?: ToolStep[]; step: Step }[] = []
  steps.forEach((step, index) => {
    const last = groups.at(-1)
    if (step.type === 'tool' && last?.tools) last.tools.push(step)
    else groups.push({ index, step, tools: step.type === 'tool' ? [step] : undefined })
  })
  return groups
}

function StepView({ step, active, onAnswer, onOrderChange }: {
  step: Exclude<Step, ToolStep>
  active: boolean
  onAnswer: (message: string) => void
  onOrderChange: (order: Order) => void
}) {
  switch (step.type) {
    case 'text': return <p className="reply">{step.text}</p>
    case 'checkout': return <CheckoutCard checkout={step} active={active} onAnswer={onAnswer} />
    case 'order': return <OrderCard order={step.order} onChange={onOrderChange} />
  }
}

function useGenie() {
  const [turns, setTurns] = useState<Turn[]>([])
  const { value: cart } = cartData.use()
  const { value: profile } = profileData.use()
  const [pending, setPending] = useState<PendingCheckout | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unavailable' | 'failed'>('loading')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const stream = useRef<AbortController>(undefined)
  const mounted = useRef(true)

  // The server may still be finishing a tool after a disconnect, so wait for it before showing the result.
  const synchronize = useCallback(async () => {
    try {
      let conversation = await request<Conversation>('/api/genie/conversation')
      for (let attempt = 0; conversation.busy && attempt < 120 && mounted.current; attempt++) {
        await wait(1000)
        conversation = await request<Conversation>('/api/genie/conversation')
      }
      const current = await request<Cart>('/api/cart')
      if (!mounted.current) return
      cartData.set(current)
      setTurns(conversation.turns)
      setPending(conversation.pending_checkout)
      setPhase(conversation.available ? 'ready' : 'unavailable')
    } catch (error) {
      if (!mounted.current) return
      setProblem(problemText(error))
      setPhase((phase) => phase === 'loading' ? 'failed' : phase)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void synchronize()
    return () => {
      mounted.current = false
      stream.current?.abort()
    }
  }, [synchronize])

  async function run(turn: Turn, confirmation?: { id: string; stage: string }) {
    const controller = new AbortController()
    stream.current = controller
    setBusy(true)
    setProblem('')
    setPending(null)
    setAnnouncement('Genie is replying.')
    setTurns((previous) => [...previous.filter(({ id }) => id !== turn.id), turn])
    const change = (update: (turn: Turn) => Turn) =>
      setTurns((previous) => previous.map((entry) => entry.id === turn.id ? update(entry) : entry))
    let reply = ''
    let finished = false
    try {
      for await (const message of streamMessage({ message: turn.message, message_id: turn.id, confirmation }, controller.signal)) {
        if (message.event === 'cart') cartData.set(message.data)
        if (message.event === 'tool' && message.data.name === 'restrict_profile' && message.data.status === 'done') void profileData.load()
        if (message.event === 'checkout') {
          setPending(message.data)
          reply = message.data.question
        }
        if (message.event === 'order') {
          const order = message.data
          setTurns((previous) => previous.some(({ steps }) => steps.some((step) => step.type === 'order' && step.order.id === order.id))
            ? previous
            : previous.map((entry) => entry.id === turn.id ? { ...entry, steps: [...entry.steps, { type: 'order', order }] } : entry))
        }
        if (message.event === 'text') reply += message.data.delta
        if (message.event === 'error') setProblem(message.data.message)
        if (message.event === 'done') {
          finished = true
          if (message.data.repeated) await synchronize()
        }
        change((entry) => applyEvent(entry, message))
      }
      if (!finished) throw new Error('The stream ended early.')
      setAnnouncement(reply)
    } catch (error) {
      if (!mounted.current) return
      const stopped = controller.signal.aborted
      change((entry) => ({ ...entry, status: stopped ? 'stopped' : 'failed' }))
      if (!stopped) setProblem(error instanceof RequestError ? error.message : 'The connection dropped before Genie finished.')
      setAnnouncement(stopped ? 'Genie stopped.' : '')
      // A rejected message was never stored, so keep it on screen instead of reloading.
      if (!(error instanceof RequestError)) await synchronize()
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  return {
    turns, cart, profile, pending, phase, busy, problem, announcement,
    updateOrder: (order: Order) => setTurns((previous) => previous.map((turn) => ({
      ...turn,
      steps: turn.steps.map((step) => step.type === 'order' && step.order.id === order.id
        ? { ...step, order: newerOrder(step.order, order) } : step),
    }))),
    reload: () => { setProblem(''); setPhase('loading'); void synchronize() },
    say: (message: string) => run({ id: crypto.randomUUID(), message, status: 'running', steps: [] }),
    answer: (message: string) => run(
      { id: crypto.randomUUID(), message, status: 'running', steps: [] },
      pending ? { id: pending.confirmation_id, stage: pending.stage } : undefined,
    ),
    retry: (turn: Turn) => run(withoutUnfinishedText(turn)),
    closeCheckout: () => setPending(null),
    stop: () => stream.current?.abort(),
    async startOver() {
      setBusy(true)
      setProblem('')
      try {
        const conversation = await request<Conversation>('/api/genie/conversation', { method: 'DELETE' })
        setTurns(conversation.turns)
        setPending(null)
        setAnnouncement('')
      } catch (error) {
        setProblem(problemText(error))
      } finally {
        setBusy(false)
      }
    },
  }
}

function useNarrow() {
  const query = '(max-width: 900px)'
  return useSyncExternalStore((notify) => {
    const media = matchMedia(query)
    media.addEventListener('change', notify)
    return () => media.removeEventListener('change', notify)
  }, () => matchMedia(query).matches)
}

function CartContents({ refresh, cart, busy, saving, problem, onChange, onCheckout }: {
  refresh: () => void
  cart: Cart
  busy: boolean
  saving: boolean
  problem: string
  onChange: ChangeCart
  onCheckout: () => void
}) {
  return (
    <>
      <div className="cart-scroll" tabIndex={0} role="region" aria-label="Cart items">
        <GroupLink refresh={refresh} />
        <CartLines cart={cart} busy={busy || saving} onChange={onChange} />
      </div>
      <div className="cart-summary">
        {problem && <p className="cart-problem" role="alert">{problem}</p>}
        <CartTotal cart={cart} />
        {cart.order_budget !== undefined && <p className="cart-cap">Order cap {rupees.format(cart.order_budget)}</p>}
        {cart.over_profile_budget && <p className="cart-cap">Above the {rupees.format(cart.profile_budget!)} budget in your profile</p>}
        <button className="primary-button is-key" type="button" disabled={busy || saving} onClick={onCheckout}>Check out</button>
      </div>
    </>
  )
}

function CartSheet({ cart, children }: { cart: Cart; children: ReactNode }) {
  const sheet = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="cart-bar" type="button" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { sheet.current?.showModal(); setOpen(true) }}>
        <span>{cartSummary(cart)}</span>
        <strong>View cart</strong>
      </button>
      <dialog className="cart-sheet" ref={sheet} aria-labelledby="sheet-heading" onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close() }}>
        <div className="cart-body">
          <div className="sheet-head">
            <h2 id="sheet-heading" tabIndex={-1}>Your cart</h2>
            <span className="cart-count">{countText(cart)}</span>
            <button className="text-button" type="button" onClick={() => sheet.current?.close()}>Close</button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  )
}

function followed({ city, diet, allergens: avoided }: Profile) {
  return [city, diets[diet] ?? diet, ...(avoided.length ? [`no ${allergenNames(avoided)}`] : [])].join(' · ')
}

export function Genie({ opening, onOpened }: { opening?: Opening; onOpened: () => void }) {
  const genie = useGenie()
  const { turns, cart, profile, pending, phase, busy, problem } = genie
  const [draft, setDraft] = useState(opening && !opening.send ? opening.message : '')
  // Any edit makes the server refuse the shown confirmation, so its card closes with it.
  const { saving, problem: cartProblem, notice, clash, change, keepCart, startNewCart } = useCartChange(genie.closeCheckout)
  const narrow = useNarrow()
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const pinned = useRef(true)
  const scrolled = useRef(0)
  const opened = useRef(false)
  const last = turns.at(-1)
  const canRetry = !busy && last && last.status !== 'completed'
  const ordered = last?.steps.flatMap((step) => step.type === 'order' ? [step.order] : []).at(-1)
  const filled = Boolean(cart?.items.length)
  const sealed = Boolean(ordered && ordered.status !== 'CANCELLED' && !filled)
  const empty = phase === 'ready' && turns.length === 0
  const panel = filled || sealed ? 'cart' : empty ? 'stage' : 'away'
  // Before the first dish the thali shows what the city cooks. After that it holds one covered katori for each dish in the cart.
  const cuisines = useCuisines(profile?.city).map(({ cuisine }) => cuisine)
  const lids = sealed ? ordered!.items.length : filled ? cart!.items.length : 0
  const thali = <Thali city={profile?.city} cuisines={lids ? [] : cuisines} lids={lids} closed={sealed} busy={busy} />

  useEffect(() => {
    if (!opening || phase !== 'ready' || opened.current) return
    opened.current = true
    onOpened()
    input.current?.focus()
    if (opening.send) void genie.say(opening.message)
  }, [opening, onOpened, phase])

  useEffect(() => {
    if (pinned.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns, problem, busy, pending, phase])

  function begin(action: () => void) {
    pinned.current = true
    document.querySelector<HTMLDialogElement>('.cart-sheet[open]')?.close()
    action()
    input.current?.focus()
  }

  async function changeCart(next: Parameters<ChangeCart>[0]) {
    const cartLine = document.activeElement?.closest('.cart-lines')
    if (!await change(next) || next.to > 0 || !cartLine) return
    // The pressed button left with its row.
    requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('#cart-heading, #sheet-heading')
      ;(cartData.current()?.items.length && heading ? heading : input.current)?.focus()
    })
  }

  function submit(event?: FormEvent) {
    event?.preventDefault()
    const message = draft.trim()
    if (!message || busy || phase !== 'ready') return
    setDraft('')
    begin(() => void genie.say(message))
  }

  function submitOnEnter(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  const contents = cart && filled && (
    <CartContents refresh={async () => {
      if (busy || saving) return
      const previous = cartData.current()
      await cartData.load()
      if (JSON.stringify(previous) !== JSON.stringify(cartData.current())) genie.closeCheckout()
    }} cart={cart} busy={busy || phase !== 'ready'} saving={saving} problem={cartProblem} onChange={(next) => void changeCart(next)}
      onCheckout={() => begin(() => void genie.say('Check out'))} />
  )

  return (
    <main className={`genie has-${panel}${empty ? ' is-empty' : ''}`}>
      <section className="chat" aria-labelledby="chat-heading">
        <div className="chat-toolbar">
          <PageHeading id="chat-heading" title="Genie">Genie</PageHeading>
          {profile
            ? <Link className="follows" to="/profile" title="Change what Genie follows">{followed(profile)}</Link>
            : <span className="follows" />}
          {turns.length > 0 && (
            <button className="text-button" type="button" disabled={busy} onClick={() => void genie.startOver()}>New chat</button>
          )}
        </div>
        <div className="chat-log" ref={log} tabIndex={empty ? undefined : 0} role="region" aria-label="Conversation" onScroll={({ currentTarget }) => {
          // Only scrolling up lets go of the newest message. New content alone can also leave a gap below.
          const { scrollTop, scrollHeight, clientHeight } = currentTarget
          if (scrollHeight - scrollTop - clientHeight < 60) pinned.current = true
          else if (scrollTop < scrolled.current) pinned.current = false
          scrolled.current = scrollTop
        }}>
          {phase === 'loading' && <p className="card-note" role="status">Loading your conversation…</p>}
          {phase === 'unavailable' && (
            <p className="chat-problem" role="status">
              <span>Genie chat is not set up on this server. You can still <Link to="/restaurants">look through the restaurants</Link>.</span>
            </p>
          )}
          {empty && (
            <div className="chat-empty">
              {narrow && !filled && <div className="chat-thali">{thali}</div>}
              <h2>What would you like to eat?</h2>
              <p>Genie searches open restaurants in your city and follows your diet and allergies. Nothing is ordered until you say yes.</p>
            </div>
          )}
          {turns.map((turn) => (
            <article className="turn" key={turn.id}>
              <p className="message"><span className="sr-only">You said: </span>{turn.message}</p>
              {grouped(turn.steps).map(({ index, step, tools }) => tools
                ? <div className="tools" key={index}>{tools.map((tool, position) => <ToolTrace key={position} step={tool} />)}</div>
                : step.type !== 'tool' && (
                  <StepView key={index} step={step} onAnswer={(message) => begin(() => void genie.answer(message))}
                    onOrderChange={genie.updateOrder}
                    active={!busy && Boolean(pending) && turn === last && index === turn.steps.length - 1} />
                ))}
              {turn.status === 'completed' && <TurnPicks turn={turn} busy={saving}
                onChange={turn === last && !busy ? (next) => void changeCart(next) : undefined} />}
              {busy && turn === last && <p className="thinking" aria-hidden="true"><span /><span /><span /></p>}
              {canRetry && turn === last && turn.status === 'stopped' && <p className="card-note">You stopped this reply.</p>}
            </article>
          ))}
          {(problem || canRetry || (cartProblem && !filled)) && (
            <div className="chat-problem">
              {(problem || cartProblem) && <p role="alert">{problem || cartProblem}</p>}
              {phase === 'failed' && <button className="action-button" type="button" onClick={genie.reload}>Reload</button>}
              {phase === 'ready' && canRetry && (
                <button className="action-button" type="button" onClick={() => begin(() => void genie.retry(last))}>
                  {last.status === 'stopped' ? 'Continue' : 'Retry'}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="chat-foot">
          {narrow && contents && <CartSheet cart={cart}>{contents}</CartSheet>}
          <div className="voice-options">
            <Voice reply={genie.announcement} disabled={busy || phase !== 'ready'}
              dictate={text => {
                setDraft(previous => [previous.trimEnd(), text].filter(Boolean).join(' ').slice(0, 1000))
                input.current?.focus()
              }} />
          </div>
          <form className="composer" onSubmit={submit}>
            <label className="sr-only" htmlFor="genie-message">Message Genie</label>
            <textarea id="genie-message" ref={input} rows={1} maxLength={1000} placeholder="Ask Genie for a dish"
              value={draft} disabled={phase !== 'ready'} onChange={(event) => setDraft(event.target.value)} onKeyDown={submitOnEnter} />
            {busy
              ? <button key="stop" className="action-button" type="button" onClick={genie.stop}>Stop</button>
              : <button key="send" className="primary-button" type="submit" disabled={!draft.trim() || phase !== 'ready'}>Send</button>}
          </form>
        </div>
        {empty && (
          <div className="suggestions">
            {suggestions().map((text) => (
              <button key={text} className="action-button" type="button" onClick={() => begin(() => void genie.say(text))}>{text}</button>
            ))}
          </div>
        )}
        <p className="sr-only" role="status">{genie.announcement}</p>
        <p className="sr-only" role="status">{notice}</p>
        <NewCartDialog clash={clash} onKeep={keepCart} onReplace={() => void startNewCart()} />
      </section>
      {!narrow && (
        <aside className="cart-side" aria-labelledby={panel === 'cart' ? 'cart-heading' : undefined} aria-hidden={panel === 'cart' ? undefined : true}>
          <div className="cart-panel">
            <div className="cart-stage">{thali}</div>
            {panel === 'cart' && (
              <div className="cart-body">
                <div className="sheet-head">
                  <h2 id="cart-heading" tabIndex={-1}>{sealed ? 'Order placed' : 'Your cart'}</h2>
                  {contents && <span className="cart-count">{countText(cart)}</span>}
                </div>
                {contents || <p className="card-note">Your order is in the chat.</p>}
              </div>
            )}
          </div>
        </aside>
      )}
    </main>
  )
}
