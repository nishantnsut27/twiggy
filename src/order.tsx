import { useEffect, useRef, useState } from 'react'
import { CartLines, CartTotal } from './cart'
import { ListMessage } from './catalogue'
import type { Order } from './genie-stream'
import { NotFound } from './not-found'
import { Link, PageHeading } from './router'
import { problemText, send, request, RequestError, wait } from './session'
import { Thali } from './thali'

const orderStages = { PLACED: 'Placed', ACCEPTED: 'Accepted', PREPARING: 'Preparing', OUT_FOR_DELIVERY: 'On the way', DELIVERED: 'Delivered' }

// A status update that was already on its way must not undo a cancellation.
export const newerOrder = (current: Order, next: Order) => current.status === 'CANCELLED' ? current : next

export function OrderCard({ order, linked = true, onChange }: { order: Order; linked?: boolean; onChange: (order: Order) => void }) {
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
      try {
        const stream = await send(path + '/events', { signal: controller.signal })
        const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader()
        let buffer = ''
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read()
          if (done) break
          const frames = (buffer + value).split('\n\n')
          buffer = frames.pop()!
          for (const frame of frames) {
            const next = JSON.parse(frame.slice(6)) as Order
            report.current(next)
            if (['CANCELLED', 'DELIVERED'].includes(next.status)) return
          }
        }
      } catch {
        // Fall back to individual reads if the proxy drops the event stream.
      }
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

  const reached = Object.keys(orderStages).indexOf(order.status)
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
      <CartTotal cart={order} />
      <div className="card-actions">
        {['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status) && (
          <button className="action-button" type="button" disabled={cancelling} onClick={() => void cancel()}>
            {cancelling ? 'Cancelling…' : 'Cancel order'}
          </button>
        )}
        {linked && <Link className="text-link" to={`/orders/${order.id}`}>Open order page</Link>}
      </div>
      {problem && <p className="form-problem" role="alert">{problem}</p>}
    </section>
  )
}

export function OrderPage({ id }: { id: string }) {
  const [order, setOrder] = useState<Order>()
  const [problem, setProblem] = useState<unknown>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setProblem(undefined)
    request<Order>(`/api/orders/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(setOrder)
      .catch((error) => { if (!controller.signal.aborted) setProblem(error) })
    return () => controller.abort()
  }, [id, attempt])

  if (problem instanceof RequestError && [400, 404].includes(problem.status)) return <NotFound what="order" />
  if (!order) {
    return (
      <main className="order">
        <ListMessage text={problem ? problemText(problem) : 'Loading your order…'} action={problem ? 'Retry' : undefined}
          onAction={() => setAttempt(attempt + 1)} />
      </main>
    )
  }
  const placed = order.placed_at && new Date(order.placed_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  return (
    <main className="order">
      <div className="order-stage"><Thali lids={order.items.length} closed={order.status !== 'CANCELLED'} /></div>
      <div className="order-details">
        <PageHeading title="Your order">Your order</PageHeading>
        <p className="order-facts">
          {placed && `Placed ${placed}`}{order.city && ` · ${order.city}`}
          {order.address && <span>Delivering to {order.address}</span>}
        </p>
        <OrderCard order={order} linked={false} onChange={(next) => setOrder((current) => current ? newerOrder(current, next) : next)} />
        <Link className="text-link" to="/genie">Back to Genie</Link>
      </div>
    </main>
  )
}
