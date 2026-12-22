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
