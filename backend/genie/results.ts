import type { Cart } from '../cart'
import { pool } from '../db'
import { conflictsWithAllergens, matchesDiet } from '../diet'
import type { MenuDish } from '../menu'
import type { Diet, Profile } from '../profiles'
import { nameMatches, searchRestaurants } from '../search'

const listed = 8

type FoundDish = Omit<MenuDish, 'restaurant_id'> & { eta_minutes?: number; restaurant?: string }
type FoundRestaurant = { id: string; name: string; is_open: boolean; dishes: FoundDish[] }
type ListedDish = FoundDish & { restaurant: string }
type SearchArgs = {
  query?: string
  cuisine?: string
  diet?: Diet
  max_price?: number
  min_rating?: number
  max_eta?: number
  min_spice?: number
  max_spice?: number
}

// Catalogue strings are untrusted. One short line each keeps them from imitating the layout around them.
export function clean(value: string) {
  return value.replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, 80)
}

function dishLine(dish: FoundDish) {
  return [
    `${dish.id} ${clean(dish.name)}`,
    dish.restaurant,
    `₹${dish.price}`,
    `spice ${dish.spice_level}`,
    `rated ${dish.rating}`,
    dish.eta_minutes === undefined ? undefined : `${dish.eta_minutes} min`,
    dish.veg_type,
    `allergens: ${dish.allergens.map(clean).join(', ') || 'none'}`,
  ].filter(Boolean).join(' | ')
}

function dishList(dishes: FoundDish[], query = '') {
  const plainName = (dish: FoundDish) => dish.name.toLowerCase() === query.toLowerCase() ? 1 : 0
  const ranked = [...dishes].sort((a, b) => plainName(b) - plainName(a) || b.rating - a.rating || a.price - b.price)
  const omitted = ranked.length - listed
  return [...ranked.slice(0, listed).map(dishLine), ...(omitted > 0 ? [`${omitted} more matches omitted.`] : [])].join('\n')
}

async function explainNoMatch(args: Record<string, unknown>, profile: Profile) {
  const { rows } = await pool.query<MenuDish & { restaurant_name: string; cuisine: string }>(
    `SELECT d.*, r.name AS restaurant_name, r.cuisine FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = $1`,
    [profile.city],
  )
  const query = typeof args.query === 'string' ? args.query : undefined
  const cuisine = typeof args.cuisine === 'string' ? args.cuisine.toLowerCase() : undefined
  const matches = rows.filter((dish) => (!cuisine || dish.cuisine.toLowerCase() === cuisine) &&
    (!query || nameMatches(dish.name, query) || nameMatches(dish.restaurant_name, query)))
  if (!matches.length) return `No matches. Nothing in ${profile.city} has that name or cuisine.`
  const allergy = matches.filter((dish) => conflictsWithAllergens(dish, profile.allergens)).length
  const diet = matches.filter((dish) => !matchesDiet(dish, profile.diet)).length
  return `No matches. ${profile.city} has ${matches.length} by that name or cuisine: ${allergy} conflict with the customer's allergies, ` +
    `${diet} conflict with their diet, and any others fail the price, spice, rating or time filters.`
}

function openDishes(restaurants: FoundRestaurant[]): ListedDish[] {
  return restaurants.filter(({ is_open }) => is_open).flatMap((restaurant) => restaurant.dishes.map((dish) =>
    ({ ...dish, restaurant: `${restaurant.id} ${clean(restaurant.name)}` })))
}

// The model often guesses a cuisine or a time limit that nothing meets. Showing what one looser filter finds saves it another search.
async function nearMatches(userId: string, args: Record<string, unknown>, message: string) {
  const { query, cuisine, diet, max_price, min_rating, max_eta, min_spice, max_spice } = args as SearchArgs
  const filters = {
    query, cuisine: cuisine?.toLowerCase(), diet, maxPrice: max_price, minRating: min_rating, maxEta: max_eta, minSpice: min_spice, maxSpice: max_spice,
  }
  const others = Object.entries(filters).some(([name, value]) => name !== 'cuisine' && name !== 'diet' && value !== undefined)
  const said = message.toLowerCase()
  if (query && !query.toLowerCase().split(/\s+/).some((word) => said.includes(word))) {
    const dishes = openDishes(await searchRestaurants(userId, { ...filters, query: undefined }))
    if (dishes.length) return `The customer did not mention "${clean(query)}". Without it, these meet every other filter:\n${dishList(dishes)}`
  }
  if (cuisine && others) {
    const dishes = openDishes(await searchRestaurants(userId, { ...filters, cuisine: undefined }))
    if (dishes.length) return `The customer needs to know that no ${clean(cuisine)} dish fits. These from other cuisines meet every other filter:\n${dishList(dishes, query)}`
  }
  if (max_eta !== undefined) {
    const dishes = openDishes(await searchRestaurants(userId, { ...filters, maxEta: undefined }))
    const quickest = dishes.sort((a, b) => a.eta_minutes! - b.eta_minutes!).slice(0, 5)
    if (dishes.length) return `Nothing arrives within ${max_eta} minutes. The quickest that meet every other filter:\n${quickest.map(dishLine).join('\n')}`
  }
}

export async function summarizeSearch(userId: string, data: Record<string, unknown>, args: Record<string, unknown>, profile: Profile, message: string) {
  const restaurants = data.restaurants as FoundRestaurant[]
  if (!restaurants.length) return [await explainNoMatch(args, profile), await nearMatches(userId, args, message)].filter(Boolean).join('\n')
  const dishes = openDishes(restaurants)
  const query = typeof args.query === 'string' ? args.query : undefined
  const closed = restaurants.filter(({ is_open, name }) => !is_open && query && nameMatches(name, query))
  return [
    dishes.length ? dishList(dishes, query) : 'No open restaurant has a match. Matching restaurants are closed right now.',
    ...closed.slice(0, 3).map(({ id, name }) => `${id} ${clean(name)} is closed right now.`),
  ].join('\n')
}

export async function summarizeMenu(data: Record<string, unknown>, args: Record<string, unknown>, profile: Profile) {
  const { rows: [restaurant] } = await pool.query<{ id: string; name: string; city: string; is_open: boolean }>(
    'SELECT id, name, city, is_open FROM restaurants WHERE id = $1',
    [args.restaurant_id],
  )
  const label = `${restaurant.id} ${clean(restaurant.name)}`
  if (restaurant.city !== profile.city) return `${label} is in ${restaurant.city}, outside the customer's city.`
  if (!restaurant.is_open) return `${label} is closed right now and cannot take orders.`
  const dishes = data.dishes as FoundDish[]
  const suitable = dishes.filter((dish) => matchesDiet(dish, profile.diet) && !conflictsWithAllergens(dish, profile.allergens))
  return [
    `${label} is open. ${dishes.length - suitable.length} dishes hidden for the customer's diet or allergies.`,
    dishList(suitable),
  ].join('\n')
}

export async function summarizeCart(cart: Cart) {
  const cap = cart.order_budget === undefined ? 'no whole-order cap' : `whole-order cap ₹${cart.order_budget}`
  if (!cart.items.length) return `Cart is empty; ${cap}.`
  const { rows } = await pool.query<{ id: string; spice_level: number }>(
    'SELECT id, spice_level FROM dishes WHERE id = ANY($1)',
    [cart.items.map(({ dish_id }) => dish_id)],
  )
  const spice = new Map(rows.map((row) => [row.id, row.spice_level]))
  return [
    ...cart.items.map((item) => `${item.dish_id} ${clean(item.dish_name)} × ${item.quantity} | ${item.restaurant_id} ` +
      `${clean(item.restaurant_name)} | ₹${item.unit_price} each | spice ${spice.get(item.dish_id)}`),
    `Cart total ₹${cart.total}; ${cap}.` + (cart.over_profile_budget ? ` This is above the customer's ₹${cart.profile_budget} profile budget, which is a warning and not a cap.` : ''),
  ].join('\n')
}

export function summarizeOrder(order: Record<string, unknown>) {
  const items = order.items as Cart['items']
  return `Order ${order.id} is ${order.status}. ${items.map((item) => `${clean(item.dish_name)} × ${item.quantity}`).join(', ')}. Total ₹${order.total}.`
}
