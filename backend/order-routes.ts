import { setTimeout as delay } from 'node:timers/promises'
import { Router } from 'express'
import { requireUser } from './auth'
import { cancelOrder, trackOrder } from './orders'

export const orderRoutes = Router()

orderRoutes.get('/orders/:id', requireUser, async (req, res) => {
  res.json(await trackOrder(res.locals.userId, req.params.id))
})

orderRoutes.post('/orders/:id/cancel', requireUser, async (req, res) => {
  res.json(await cancelOrder(res.locals.userId, req.params.id))
})

orderRoutes.get('/orders/:id/events', requireUser, async (req, res) => {
  const read = () => trackOrder(res.locals.userId, req.params.id)
  let order = await read()
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
  let previous = ''
  while (!res.destroyed) {
    if (previous !== order.status) res.write('data: ' + JSON.stringify(order) + '\n\n')
    previous = order.status
    if (previous === 'DELIVERED' || previous === 'CANCELLED') break
    await delay(750)
    if (res.destroyed) return
    order = await read()
  }
  res.end()
})
