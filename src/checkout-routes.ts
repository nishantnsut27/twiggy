import { Router } from 'express'
import { requireUser } from './auth'
import { approveHighTotal, placeOrder, previewCart } from './checkout'
import { record } from './http'

export const checkoutRoutes = Router()

checkoutRoutes.post('/checkout/preview', requireUser, async (_req, res) => {
  res.status(201).json(await previewCart(res.locals.userId))
})

checkoutRoutes.post('/checkout/confirmations/:id/approve-high-total', requireUser, async (req, res) => {
  const { approve } = record(req.body, ['approve'])
  res.json(await approveHighTotal(res.locals.userId, req.params.id, approve))
})

checkoutRoutes.post('/orders', requireUser, async (req, res) => {
  const { confirmation_id } = record(req.body, ['confirmation_id'])
  res.status(201).json(await placeOrder(res.locals.userId, confirmation_id))
})
