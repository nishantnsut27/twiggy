import { Router } from 'express'
import { requireUser } from './auth'
import { addCartItem, getCart, removeCartItem, setOrderBudget, setCartQuantity } from './cart'
import { pool } from './db'
import { getMenu } from './menu'
import { getProfile } from './profiles'
import { matchesDiet, conflictsWithAllergens } from './diet'
import { ApiError, uuid, record } from './http'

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

cartRoutes.post('/cart/group', requireUser, async (_req, res) => {
  const { rows: [group] } = await pool.query(
    `INSERT INTO group_links (owner, restaurant_id)
     SELECT c.user_id, d.restaurant_id FROM cart_items c JOIN dishes d ON d.id=c.dish_id
     JOIN restaurants r ON r.id=d.restaurant_id WHERE c.user_id=$1 AND r.is_open LIMIT 1
     ON CONFLICT (owner) DO UPDATE SET invite=excluded.invite,
       restaurant_id=excluded.restaurant_id, expires_at=excluded.expires_at
     RETURNING invite, expires_at`, [res.locals.userId])
  if (!group) throw new ApiError(409, 'no_group', 'Add a dish from an open restaurant first.')
  res.json(group)
})

cartRoutes.delete('/cart/group', requireUser, async (_req, res) => {
  await pool.query('DELETE FROM group_links WHERE owner=$1', [res.locals.userId])
  res.sendStatus(204)
})

async function findGroup(id: unknown) {
  const { rows: [group] } = await pool.query(
    `SELECT g.owner, g.restaurant_id, r.name FROM group_links g JOIN restaurants r ON r.id=g.restaurant_id
     WHERE invite=$1 AND expires_at>clock_timestamp() AND r.is_open AND EXISTS (
       SELECT 1 FROM cart_items c JOIN dishes d ON d.id=c.dish_id
       WHERE c.user_id=g.owner AND d.restaurant_id=g.restaurant_id)`, [uuid(id, 'Invite')])
  if (!group) throw new ApiError(404, 'invite_closed', 'This group is closed or the link expired.')
  return group
}

cartRoutes.get('/groups/:invite', async (req, res) => {
  const group = await findGroup(req.params.invite)
  const profile = await getProfile(group.owner)
  const dishes = (await getMenu(group.restaurant_id)).filter(d =>
    matchesDiet(d, profile.diet) && !conflictsWithAllergens(d, profile.allergens))
  res.json({ restaurant: group.name, dishes })
})

cartRoutes.post('/groups/:invite', async (req, res) => {
  const { dish_id } = record(req.body, ['dish_id'])
  const group = await findGroup(req.params.invite)
  await addCartItem(group.owner, dish_id, 1, { invite: req.params.invite })
  res.sendStatus(204)
})

cartRoutes.get('/cart/group', requireUser, async (_req, res) => {
  const { rows } = await pool.query(
    'SELECT invite, expires_at FROM group_links WHERE owner=$1 AND expires_at>clock_timestamp()', [res.locals.userId])
  res.json(rows[0] ?? {})
})
