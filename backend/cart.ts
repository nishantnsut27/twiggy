import type { PoolClient } from 'pg'
import { pool } from './db'
import { conflictsWithAllergens, matchesDiet, type DietaryDish } from './diet'
import { ApiError, uuid, badInput, integer, record } from './http'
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
export type Cart = {
  items: CartItem[]
  total: number
  order_budget?: number
  profile_budget?: number
  over_profile_budget?: boolean
}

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

// order_budget is a cap that blocks. The profile budget only warns.
export function summarizeCart(lines: CartLine[], { order_budget, budget }: { order_budget: number | null; budget: number | null }): Cart {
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
  return {
    items,
    total,
    ...(order_budget !== null && { order_budget }),
    ...(budget !== null && { profile_budget: budget, over_profile_budget: total > budget }),
  }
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
  // One order has one kitchen, one rider and one status, so it comes from one restaurant.
  const restaurants = [...new Set(lines.map((line) => line.restaurant_id))]
  if (restaurants.length > 1) {
    throw new ApiError(409, 'different_restaurant', `One order comes from one restaurant, and this cart would mix ${restaurants.join(' and ')}. ` +
      'Ask the customer which one to keep, then set the other dishes to 0.')
  }
}

async function advanceCartVersion(client: PoolClient, userId: string) {
  await client.query(`DELETE FROM group_links g WHERE owner=$1 AND NOT EXISTS (
    SELECT 1 FROM cart_items c JOIN dishes d ON d.id=c.dish_id
    WHERE c.user_id=$1 AND d.restaurant_id=g.restaurant_id)`, [userId])
  await client.query('UPDATE profiles SET cart_version = cart_version + 1 WHERE user_id = $1', [userId])
}

export async function getCart(userId: string) {
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    return summarizeCart(await readCart(client, userId), profile)
  })
}

async function saveOrderBudget(client: PoolClient, userId: string, budget: number | null) {
  await client.query('UPDATE profiles SET order_budget = $1, cart_version = cart_version + 1 WHERE user_id = $2', [budget, userId])
}

export async function setOrderBudget(userId: string, value: unknown) {
  const budget = value === null ? null : integer(value, 'Order budget')
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    const cart = enforceOrderBudget(summarizeCart(await readCart(client, userId, true), { ...profile, order_budget: budget }))
    if (profile.order_budget !== budget) {
      await saveOrderBudget(client, userId, budget)
    }
    return cart
  })
}

type AddOptions = { invite?: string; budget?: unknown; replace?: unknown }

async function writeCartItem(userId: string, rawDishId: unknown, rawQuantity: unknown, add: boolean, { budget: rawBudget, replace, invite }: AddOptions = {}) {
  const id = dishId(rawDishId)
  const quantity = integer(rawQuantity, 'Quantity', 1)
  const budget = rawBudget === undefined ? undefined : integer(rawBudget, 'Order budget')
  if (replace !== undefined && typeof replace !== 'boolean') badInput('Replace must be true or false.')
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    if (invite) {
      const result = await client.query(
        `SELECT 1 FROM group_links g JOIN dishes d ON d.restaurant_id = g.restaurant_id
         JOIN restaurants r ON r.id = g.restaurant_id
         WHERE g.owner=$1 AND g.invite=$2 AND d.id=$3 AND g.expires_at > clock_timestamp()
           AND r.is_open AND EXISTS (SELECT 1 FROM cart_items WHERE user_id=$1)
         FOR UPDATE OF g`, [userId, uuid(invite, 'Invite'), id])
      if (!result.rowCount) throw new ApiError(409, 'invite_closed', 'This group or dish is unavailable.')
    }
    if (replace) {
      await client.query(
        `DELETE FROM cart_items c USING dishes d WHERE c.user_id = $1 AND d.id = c.dish_id
           AND d.restaurant_id <> (SELECT restaurant_id FROM dishes WHERE id = $2)`,
        [userId, id],
      )
    }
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
    validateCart(lines, profile, Boolean(invite))
    const cart = enforceOrderBudget(summarizeCart(lines, { ...profile, order_budget: budget ?? profile.order_budget }))
    if (budget !== undefined && budget !== profile.order_budget) {
      await saveOrderBudget(client, userId, budget)
    }
    return cart
  })
}

// `replace` starts a new cart: dishes from any other restaurant leave in the same change, and stay if the new dish is refused.
export function addCartItem(userId: string, id: unknown, quantity: unknown, options?: AddOptions) {
  return writeCartItem(userId, id, quantity, true, options)
}

export function setCartQuantity(userId: string, id: unknown, quantity: unknown) {
  return writeCartItem(userId, id, quantity, false)
}

function cartUpdates(value: unknown) {
  if (!Array.isArray(value) || value.length > 50) badInput('Items must be an array of at most 50 cart lines.')
  const updates = new Map<string, number>()
  for (const entry of value) {
    const { dish_id, quantity } = record(entry, ['dish_id', 'quantity'])
    const id = dishId(dish_id)
    if (updates.has(id)) badInput('List each dish once.')
    updates.set(id, integer(quantity, 'Quantity'))
  }
  return updates
}

export async function updateCart(userId: string, rawItems: unknown, rawBudget?: unknown) {
  const updates = cartUpdates(rawItems)
  const requestedBudget = rawBudget === undefined || rawBudget === null ? rawBudget : integer(rawBudget, 'Order budget')
  if (!updates.size && requestedBudget === undefined) badInput('Provide at least one item or an order budget.')
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    const { rows } = await client.query<{ dish_id: string; quantity: number }>(
      'SELECT dish_id, quantity FROM cart_items WHERE user_id = $1',
      [userId],
    )
    const current = new Map(rows.map((row) => [row.dish_id, row.quantity]))
    let changed = false
    let increased = false
    for (const [id, quantity] of updates) {
      const existing = current.get(id) ?? 0
      if (quantity === existing) continue
      changed = true
      if (quantity > existing) increased = true
      if (quantity === 0) {
        await client.query('DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2', [userId, id])
        continue
      }
      const result = await client.query(
        `INSERT INTO cart_items (user_id, dish_id, quantity)
         SELECT $1, id, $3 FROM dishes WHERE id = $2
         ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [userId, id, quantity],
      )
      if (!result.rowCount) throw new ApiError(404, 'dish_not_found', 'Dish not found.')
    }
    if (changed) await advanceCartVersion(client, userId)

    const budget = requestedBudget === undefined ? profile.order_budget : requestedBudget
    const budgetChanged = budget !== profile.order_budget
    const lines = await readCart(client, userId, true)
    const cart = summarizeCart(lines, { ...profile, order_budget: budget })
    // Removals and reductions skip these checks so a cart can always be repaired after a profile or price change.
    if (increased) validateCart(lines, profile)
    if (increased || budgetChanged) enforceOrderBudget(cart)
    if (budgetChanged) await saveOrderBudget(client, userId, budget)
    return cart
  })
}

export async function removeCartItem(userId: string, rawDishId: unknown) {
  const id = dishId(rawDishId)
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    const { rowCount } = await client.query('DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2', [userId, id])
    if (rowCount) await advanceCartVersion(client, userId)
    return summarizeCart(await readCart(client, userId), profile)
  })
}
