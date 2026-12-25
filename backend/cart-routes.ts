import { Router } from 'express'
import { requireUser } from './auth'
import { addCartItem, getCart, removeCartItem, setOrderBudget, setCartQuantity } from './cart'
import { record } from './http'

export const cartRoutes = Router()

cartRoutes.get('/cart', requireUser, async (_req, res) => {
  res.json(await getCart(res.locals.userId))
})

cartRoutes.put('/cart/budget', requireUser, async (req, res) => {
  const { order_budget } = record(req.body, ['order_budget'])
  res.json(await setOrderBudget(res.locals.userId, order_budget))
})

cartRoutes.post('/cart/items', requireUser, async (req, res) => {
  const { dish_id, quantity, replace } = record(req.body, ['dish_id', 'quantity', 'replace'])
  res.json(await addCartItem(res.locals.userId, dish_id, quantity, { replace }))
})

cartRoutes.put('/cart/items/:dishId', requireUser, async (req, res) => {
  const { quantity } = record(req.body, ['quantity'])
  res.json(await setCartQuantity(res.locals.userId, req.params.dishId, quantity))
})

cartRoutes.delete('/cart/items/:dishId', requireUser, async (req, res) => {
  res.json(await removeCartItem(res.locals.userId, req.params.dishId))
})
