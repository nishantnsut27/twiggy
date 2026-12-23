import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent, KeyboardEvent, ReactNode } from 'react'
import { allergens, diets } from './account'
import { DietMark, orderMessage, rupees } from './catalogue'
import {
  streamMessage, type Cart, type Checkout, type Conversation, type GenieEvent, type Order, type PendingCheckout,
  type Step, type ToolStep, type Turn,
} from './genie-stream'
import { problemText, request, RequestError, type Profile } from './session'
import { Tiffin } from './tiffin'
import './genie.css'

const suggestions = ['Something spicy under ₹300', 'Biryani for two', 'Kuch halka khana, jaldi chahiye']
const toolLabels: Record<string, string> = {
  search_restaurants: 'Search dishes',
  get_menu: 'Read menu',
  add_to_cart: 'Add to cart',
  update_cart: 'Update cart',
  view_cart: 'Check cart',
  preview_order: 'Prepare checkout',
  place_order: 'Place order',
  track_order: 'Track order',
  cancel_order: 'Cancel order',
  restrict_profile: 'Save restriction',
}
const orderStages = { PLACED: 'Placed', ACCEPTED: 'Accepted', PREPARING: 'Preparing', OUT_FOR_DELIVERY: 'On the way', DELIVERED: 'Delivered' }
const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))
const units = (cart: Cart) => cart.items.reduce((sum, { quantity }) => sum + quantity, 0)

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
  const status = { running: 'Running', done: 'Done', error: 'Not done' }[step.status]
  return (
    <details className={`tool tool-${step.status}`}>
      <summary>
        <span className="tool-mark" aria-hidden="true" />
        <span className="tool-label">{toolLabels[step.name] ?? step.name}</span>
        <span className="tool-status">{status}{step.duration_ms !== undefined && ` · ${step.duration_ms} ms`}</span>
      </summary>
      <div className="tool-detail" tabIndex={0} role="region" aria-label={`${toolLabels[step.name] ?? step.name} details`}>
        <p className="tool-heading">{step.name}</p>
        <pre>{JSON.stringify(step.args, null, 2)}</pre>
        {step.result && <><p className="tool-heading">Result</p><pre>{step.result}</pre></>}
      </div>
    </details>
  )
}

type DishPick = { id: string; name: string; restaurant: string; price: number; spice: string; rating: string; minutes?: string; diet: string }
const searchLine = /^(\S+) (.+) \| \S+ (.+) \| ₹(\d+) \| spice (\d) \| rated ([\d.]+)(?: \| (\d+) min)? \| (veg|egg|nonveg) \| allergens: /

// Cards show only dishes that Genie names, and take every fact from the search result rather than from the reply.
function picksFrom(turn: Turn): DishPick[] {
  if (turn.steps.some((step) => step.type === 'checkout' || step.type === 'order' ||
    (step.type === 'tool' && (step.name === 'add_to_cart' || step.name === 'update_cart') && step.status === 'done'))) return []
  const reply = turn.steps.map((step) => step.type === 'text' ? step.text : '').join(' ').toLowerCase()
  const picks = new Map<string, DishPick>()
  for (const step of turn.steps) {
    if (step.type !== 'tool' || step.name !== 'search_restaurants' || !step.result) continue
    for (const line of step.result.split('\n')) {
      const [, id, name, restaurant, price, spice, rating, minutes, diet] = searchLine.exec(line) ?? []
      if (id && reply.includes(name.toLowerCase()) && reply.includes(restaurant.toLowerCase())) {
        picks.set(id, { id, name, restaurant, price: Number(price), spice, rating, minutes, diet })
      }
    }
  }
  return [...picks.values()].slice(0, 4)
}

function TurnPicks({ turn, onAdd }: { turn: Turn; onAdd?: (message: string) => void }) {
  const picks = picksFrom(turn)
  if (!picks.length) return null
  return (
    <ul className="picks" aria-label="Dishes Genie found">
      {picks.map((pick) => (
        <li className="pick" key={pick.id}>
          <DietMark type={pick.diet} />
          <strong>{pick.name}</strong>
          <p>{pick.restaurant}</p>
          <p>{pick.minutes && `${pick.minutes} min · `}Spice {pick.spice}/5 · Rated {pick.rating}</p>
          <div className="pick-order">
            <span>{rupees.format(pick.price)}</span>
            {onAdd && (
              <button className="action-button" type="button" aria-label={`Add ${pick.name}, ${rupees.format(pick.price)}`}
                onClick={() => onAdd(orderMessage(pick, pick.restaurant))}>Add</button>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

function CartLines({ cart, withTotal = true }: { cart: Cart; withTotal?: boolean }) {
  return (
    <>
      <ul className="cart-lines">
        {cart.items.map((item) => (
          <li key={item.dish_id}>
            <div>
              <strong>{item.dish_name}</strong>
              <small>{item.restaurant_name}</small>
              <small>{item.quantity} × {rupees.format(item.unit_price)}</small>
            </div>
            <span>{rupees.format(item.subtotal)}</span>
          </li>
        ))}
      </ul>
      {withTotal && <CartTotal cart={cart} />}
    </>
  )
}

function CartTotal({ cart }: { cart: Cart }) {
  return <p className="cart-total"><span>Total</span><span>{rupees.format(cart.total)}</span></p>
}

function CheckoutCard({ checkout, active, onAnswer }: {
  checkout: Checkout
  active: boolean
  onAnswer: (message: string) => void
}) {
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
      <p className="checkout-question">{checkout.question}</p>
      <div className="card-actions">
        <button className="primary-button" type="button" onClick={() => onAnswer('Yes')}>Yes</button>
        <button className="action-button" type="button" onClick={() => onAnswer('Not yet')}>Not yet</button>
      </div>
      <p className="card-note">This price is held until {expiry}.</p>
    </section>
  )
}

function OrderCard({ order, onChange }: { order: Order; onChange: (order: Order) => void }) {
  const [problem, setProblem] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const finished = order.status === 'DELIVERED' || order.status === 'CANCELLED'
  const path = `/api/orders/${order.id}`
  const report = useRef(onChange)
  report.current = onChange

  useEffect(() => {
    if (finished) return
    const controller = new AbortController()
    async function follow() {
      while (!controller.signal.aborted) {
        try {
          report.current(await request<Order>(path, { signal: controller.signal }))
        } catch {
          // The next poll retries, so one missed update needs no message.
        }
        await wait(1500)
      }
    }
    void follow()
    return () => controller.abort()
  }, [path, finished])

  async function cancel() {
    setCancelling(true)
    setProblem('')
    try {
      onChange(await request<Order>(path + '/cancel', { method: 'POST' }))
    } catch (error) {
      setProblem(problemText(error))
    } finally {
      setCancelling(false)
    }
  }

  const stages = Object.keys(orderStages)
  const reached = stages.indexOf(order.status)
  const label = order.status === 'CANCELLED' ? 'Cancelled' : orderStages[order.status as keyof typeof orderStages] ?? order.status
  return (
    <section className="chat-card" aria-label="Order">
      <p className="order-status" role="status">Order {label.toLowerCase()}</p>
      {order.status !== 'CANCELLED' && (
        <ol className="order-stages" aria-hidden="true">
          {Object.values(orderStages).map((name, index) => <li key={name} className={index <= reached ? 'is-reached' : ''}>{name}</li>)}
        </ol>
      )}
      <CartLines cart={order} />
      {['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status) && (
        <button className="action-button" type="button" disabled={cancelling} onClick={() => void cancel()}>
          {cancelling ? 'Cancelling…' : 'Cancel order'}
        </button>
      )}
      {problem && <p className="form-problem" role="alert">{problem}</p>}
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
  const [cart, setCart] = useState<Cart>()
  const [profile, setProfile] = useState<Profile>()
  const [pending, setPending] = useState<PendingCheckout | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unavailable' | 'failed'>('loading')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const stream = useRef<AbortController>(undefined)
  const mounted = useRef(true)

  const loadProfile = useCallback(async () => {
    try {
      const current = await request<Profile>('/api/profile')
      if (mounted.current) setProfile(current)
    } catch {
      // The server applies the profile either way. Only its summary is missing.
    }
  }, [])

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
      setTurns(conversation.turns)
      setPending(conversation.pending_checkout)
      setCart(current)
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
    void loadProfile()
    return () => {
      mounted.current = false
      stream.current?.abort()
    }
  }, [synchronize, loadProfile])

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
        if (message.event === 'cart') setCart(message.data)
        if (message.event === 'tool' && message.data.name === 'restrict_profile' && message.data.status === 'done') void loadProfile()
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
      // A poll that was already on its way must not undo a cancellation.
      steps: turn.steps.map((step) => step.type === 'order' && step.order.id === order.id && step.order.status !== 'CANCELLED'
        ? { ...step, order } : step),
    }))),
    reload: () => { setProblem(''); setPhase('loading'); void synchronize() },
    say: (message: string) => run({ id: crypto.randomUUID(), message, status: 'running', steps: [] }),
    answer: (message: string) => run(
      { id: crypto.randomUUID(), message, status: 'running', steps: [] },
      pending ? { id: pending.confirmation_id, stage: pending.stage } : undefined,
    ),
    retry: (turn: Turn) => run(withoutUnfinishedText(turn)),
    stop: () => stream.current?.abort(),
    async startOver() {
      setProblem('')
      try {
        const conversation = await request<Conversation>('/api/genie/conversation', { method: 'DELETE' })
        setTurns(conversation.turns)
        setPending(null)
      } catch (error) {
        setProblem(problemText(error))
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

function CartPanel({ cart, sealed, open, busy, tiffin, onCheckout }: {
  cart?: Cart
  sealed: boolean
  open: boolean
  busy: boolean
  tiffin?: ReactNode
  onCheckout: () => void
}) {
  return (
    <aside id="genie-cart" className={open ? 'cart-panel is-open' : 'cart-panel'} aria-labelledby="cart-heading">
      <div className="cart-stage">{tiffin}</div>
      <div className="cart-body">
        <h2 id="cart-heading">Your cart</h2>
        {!cart && <p className="card-note">Loading your cart…</p>}
        {cart && !cart.items.length && <p className="card-note">{sealed ? 'Packed and ordered. Follow it in the chat.' : 'Your cart is empty.'}</p>}
        {cart && cart.items.length > 0 && (
          <div className="cart-scroll" tabIndex={0} role="region" aria-label="Cart items"><CartLines cart={cart} withTotal={false} /></div>
        )}
        <div className="cart-summary">
          {cart && cart.items.length > 0 && <CartTotal cart={cart} />}
          {cart?.order_budget !== undefined && <p className="cart-cap">Order cap {rupees.format(cart.order_budget)}</p>}
          {cart && cart.items.length > 0 && (
            <button className="primary-button" type="button" disabled={busy} onClick={onCheckout}>Check out</button>
          )}
        </div>
      </div>
    </aside>
  )
}

function followed({ city, diet, allergens: avoided }: Profile) {
  const names = avoided.map((name) => (allergens[name] ?? name).toLowerCase())
  return [city, diets[diet] ?? diet, ...(names.length ? [`no ${names.join(', ')}`] : [])].join(' · ')
}

export function Genie({ opening, onOpened }: { opening: string; onOpened: () => void }) {
  const genie = useGenie()
  const { turns, cart, profile, pending, phase, busy, problem } = genie
  const [draft, setDraft] = useState(opening)
  const [cartOpen, setCartOpen] = useState(false)
  const narrow = useNarrow()
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const pinned = useRef(true)
  const scrolled = useRef(0)
  const last = turns.at(-1)
  const canRetry = !busy && last && last.status !== 'completed'
  const ordered = last?.steps.flatMap((step) => step.type === 'order' ? [step.order] : []).at(-1)
  const sealed = Boolean(ordered && ordered.status !== 'CANCELLED' && !cart?.items.length)
  const tiffin = <Tiffin tiers={(sealed ? ordered : cart)?.items.length ?? 0} sealed={sealed} busy={busy} />

  useEffect(() => {
    if (!opening || phase !== 'ready') return
    onOpened()
    input.current?.focus()
  }, [opening, onOpened, phase])

  useEffect(() => {
    if (pinned.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns, problem, busy, pending, phase])

  function begin(action: () => void) {
    pinned.current = true
    setCartOpen(false)
    action()
    input.current?.focus()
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

  return (
    <main className="genie">
      <section className="chat" aria-labelledby="chat-heading">
        <div className="chat-toolbar">
          <h2 id="chat-heading">Genie</h2>
          {profile
            ? <a className="follows" href="#profile" title="Change what Genie follows">{followed(profile)}</a>
            : <span className="follows" />}
          <button className="action-button cart-toggle" type="button" aria-expanded={cartOpen} aria-controls="genie-cart"
            onClick={() => setCartOpen(!cartOpen)}>
            Cart{cart && cart.items.length > 0 && ` · ${units(cart)} · ${rupees.format(cart.total)}`}
          </button>
          {turns.length > 0 && (
            <button className="text-button" type="button" disabled={busy} onClick={() => void genie.startOver()}>New chat</button>
          )}
        </div>
        <div className="chat-log" ref={log} tabIndex={0} role="region" aria-label="Conversation" onScroll={({ currentTarget }) => {
          // Only scrolling up lets go of the newest message. New content alone can also leave a gap below.
          const { scrollTop, scrollHeight, clientHeight } = currentTarget
          if (scrollHeight - scrollTop - clientHeight < 60) pinned.current = true
          else if (scrollTop < scrolled.current) pinned.current = false
          scrolled.current = scrollTop
        }}>
          {phase === 'loading' && <p className="card-note" role="status">Loading your conversation…</p>}
          {phase === 'unavailable' && (
            <p className="chat-problem" role="status">Genie chat is not set up on this server. You can still browse the catalogue.</p>
          )}
          {phase === 'ready' && turns.length === 0 && (
            <div className="chat-empty">
              {narrow && <div className="chat-tiffin">{tiffin}</div>}
              <h3>What would you like to eat?</h3>
              <p>Genie searches open restaurants in your city and follows your diet and allergies. Nothing is ordered until you say yes.</p>
              <div className="suggestions">
                {suggestions.map((text) => (
                  <button key={text} className="action-button" type="button" onClick={() => begin(() => void genie.say(text))}>{text}</button>
                ))}
              </div>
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
              {turn.status === 'completed' && <TurnPicks turn={turn}
                onAdd={turn === last && !busy ? (message) => begin(() => void genie.say(message)) : undefined} />}
              {busy && turn === last && <p className="thinking" aria-hidden="true"><span /><span /><span /></p>}
              {canRetry && turn === last && turn.status === 'stopped' && <p className="card-note">You stopped this reply.</p>}
            </article>
          ))}
          {(problem || canRetry) && (
            <div className="chat-problem">
              {problem && <p role="alert">{problem}</p>}
              {phase === 'failed' && <button className="action-button" type="button" onClick={genie.reload}>Reload</button>}
              {phase === 'ready' && canRetry && (
                <button className="action-button" type="button" onClick={() => begin(() => void genie.retry(last))}>
                  {last.status === 'stopped' ? 'Continue' : 'Retry'}
                </button>
              )}
            </div>
          )}
        </div>
        <form className="composer" onSubmit={submit}>
          <label className="sr-only" htmlFor="genie-message">Message Genie</label>
          <textarea id="genie-message" ref={input} rows={1} maxLength={1000} placeholder="Ask Genie for a dish"
            value={draft} disabled={phase !== 'ready'} onChange={(event) => setDraft(event.target.value)} onKeyDown={submitOnEnter} />
          {busy
            ? <button key="stop" className="action-button" type="button" onClick={genie.stop}>Stop</button>
            : <button key="send" className="primary-button" type="submit" disabled={!draft.trim() || phase !== 'ready'}>Send</button>}
        </form>
        <p className="sr-only" role="status">{genie.announcement}</p>
      </section>
      <CartPanel cart={cart} sealed={sealed} open={cartOpen} busy={busy || phase !== 'ready'} tiffin={!narrow && tiffin}
        onCheckout={() => begin(() => void genie.say('Check out'))} />
    </main>
  )
}
