import type { PoolClient } from 'pg'
import { pool } from './db'
import { conflictsWithAllergens, matchesDiet, type DietaryDish } from './diet'
import { ApiError, badInput, integer } from './http'
import { loadProfile, type Profile } from './profiles'
import { transaction } from './transaction'

type CartLine = DietaryDish & {
  dish_id: string
  dish_name: string
  restaurant_id: string
  restaurant_name: string
  city: string
  is_open: boolean
  quantity: number
  unit_price: number
}

export type CartItem = Pick<CartLine, 'dish_id' | 'dish_name' | 'restaurant_id' | 'restaurant_name' | 'quantity' | 'unit_price'> & {
  subtotal: number
}
export type Cart = { items: CartItem[]; total: number; order_budget?: number }

function dishId(value: unknown): string {
  if (typeof value !== 'string' || !/^D[0-9]{4}$/.test(value)) badInput('Dish ID must have the form D0001.')
  return value
}

export async function readCart(client: PoolClient | typeof pool, userId: string, lockCatalogue = false) {
  const { rows } = await client.query<CartLine>(
    `SELECT d.id AS dish_id, d.name AS dish_name, r.id AS restaurant_id, r.name AS restaurant_name,
       r.city, r.is_open, d.veg_type, d.jain_friendly, d.allergens, c.quantity, d.price AS unit_price
     FROM cart_items c JOIN dishes d ON d.id = c.dish_id JOIN restaurants r ON r.id = d.restaurant_id
     WHERE c.user_id = $1 ORDER BY d.id ${lockCatalogue ? 'FOR SHARE OF d, r' : ''}`,
    [userId],
  )
  return rows
}

export function summarizeCart(lines: CartLine[], budget: number | null): Cart {
  let total = 0
  const items = lines.map((line) => {
    const { dish_id, dish_name, restaurant_id, restaurant_name, quantity, unit_price } = line
    const subtotal = unit_price * quantity
    total += subtotal
    if (unit_price < 0 || !Number.isSafeInteger(total)) {
      throw new ApiError(409, 'invalid_cart_total', 'The cart total cannot be calculated.')
    }
    return { dish_id, dish_name, restaurant_id, restaurant_name, quantity, unit_price, subtotal }
  })
  return budget === null ? { items, total } : { items, total, order_budget: budget }
}

export function enforceOrderBudget(cart: Cart): Cart {
  if (cart.order_budget !== undefined && cart.total > cart.order_budget) {
    throw new ApiError(409, 'order_budget_exceeded', 'Cart total exceeds the explicit order budget.')
  }
  return cart
}

export function validateCart(lines: CartLine[], profile: Profile, requireOpen = false) {
  for (const line of lines) {
    if (line.city !== profile.city) {
      throw new ApiError(409, 'wrong_city', 'All dishes must be in the profile city.')
    }
    if (!matchesDiet(line, profile.diet)) {
      throw new ApiError(409, 'diet_conflict', `Dish ${line.dish_id} conflicts with the profile diet.`)
    }
    if (conflictsWithAllergens(line, profile.allergens)) {
      throw new ApiError(409, 'allergen_conflict', `Dish ${line.dish_id} conflicts with a profile allergen.`)
    }
    if (requireOpen && !line.is_open) {
      throw new ApiError(409, 'restaurant_closed', `Restaurant ${line.restaurant_id} is closed.`)
    }
  }
}

export async function advanceCartVersion(client: PoolClient, userId: string) {
  await client.query('UPDATE profiles SET cart_version = cart_version + 1 WHERE user_id = $1', [userId])
}

export async function getCart(userId: string) {
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    return summarizeCart(await readCart(client, userId), profile.order_budget)
  })
}

async function saveOrderBudget(client: PoolClient, userId: string, budget: number | null) {
  await client.query('UPDATE profiles SET order_budget = $1, cart_version = cart_version + 1 WHERE user_id = $2', [budget, userId])
}

export async function setOrderBudget(userId: string, value: unknown) {
  const budget = value === null ? null : integer(value, 'Order budget')
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    const cart = enforceOrderBudget(summarizeCart(await readCart(client, userId, true), budget))
    if (profile.order_budget !== budget) {
      await saveOrderBudget(client, userId, budget)
    }
    return cart
  })
}

async function writeCartItem(userId: string, rawDishId: unknown, rawQuantity: unknown, add: boolean, rawBudget?: unknown) {
  const id = dishId(rawDishId)
  const quantity = integer(rawQuantity, 'Quantity', 1)
  const budget = rawBudget === undefined ? undefined : integer(rawBudget, 'Order budget')
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    const { rows: [existing] } = await client.query<{ quantity: number }>(
      'SELECT quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2',
      [userId, id],
    )
    if (!add && !existing) throw new ApiError(404, 'cart_item_not_found', 'Cart item not found.')

    const desired = add ? integer((existing?.quantity ?? 0) + quantity, 'Quantity', 1) : quantity
    if (desired !== existing?.quantity) {
      const result = await client.query(
        `INSERT INTO cart_items (user_id, dish_id, quantity)
         SELECT $1, id, $3 FROM dishes WHERE id = $2
         ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [userId, id, desired],
      )
      if (!result.rowCount) throw new ApiError(404, 'dish_not_found', 'Dish not found.')
      await advanceCartVersion(client, userId)
    }

    const lines = await readCart(client, userId, true)
    validateCart(lines, profile)
    const cart = enforceOrderBudget(summarizeCart(lines, budget ?? profile.order_budget))
    if (budget !== undefined && budget !== profile.order_budget) {
      await saveOrderBudget(client, userId, budget)
    }
    return cart
  })
}

export function addCartItem(userId: string, id: unknown, quantity: unknown, budget?: unknown) {
  return writeCartItem(userId, id, quantity, true, budget)
}

export function setCartQuantity(userId: string, id: unknown, quantity: unknown) {
  return writeCartItem(userId, id, quantity, false)
}

export async function removeCartItem(userId: string, rawDishId: unknown) {
  const id = dishId(rawDishId)
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    const { rowCount } = await client.query('DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2', [userId, id])
    if (rowCount) await advanceCartVersion(client, userId)
    return summarizeCart(await readCart(client, userId), profile.order_budget)
  })
}
