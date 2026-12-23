import { pool } from './db'
import { conflictsWithAllergens, matchesDiet, type DietaryDish } from './diet'
import { badInput, integer, record } from './http'
import { loadProfile, parseDiet, type Diet, type Location } from './profiles'

type SearchFilters = {
  query?: string
  cuisine?: string
  diet?: Diet
  maxPrice?: number
  minRating?: number
  maxEta?: number
  minSpice?: number
  maxSpice?: number
}

export function searchFilters(value: unknown): SearchFilters {
  const input = record(value, [
    'query', 'cuisine', 'diet', 'max_price', 'min_rating', 'max_eta', 'min_spice', 'max_spice',
  ])
  const cuisine = input.cuisine
  if (cuisine !== undefined && (typeof cuisine !== 'string' || !cuisine.trim() || cuisine.length > 100)) {
    badInput('Cuisine must be a single nonempty value.')
  }

  const query = input.query
  if (query !== undefined && (typeof query !== 'string' || !query.trim() || query.length > 100)) {
    badInput('Query must be a single nonempty value.')
  }

  function numeric(value: unknown, label: string): number | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) badInput(`Invalid ${label}.`)
    return Number(value)
  }

  const maxPrice = numeric(input.max_price, 'max_price')
  const minRating = numeric(input.min_rating, 'min_rating')
  const maxEta = numeric(input.max_eta, 'max_eta')
  const minSpice = numeric(input.min_spice, 'min_spice')
  const maxSpice = numeric(input.max_spice, 'max_spice')
  if (minRating !== undefined && minRating > 5) badInput('min_rating must be between 0 and 5.')

  return {
    query: query?.trim(),
    cuisine: cuisine?.trim().toLowerCase(),
    diet: input.diet === undefined ? undefined : parseDiet(input.diet),
    maxPrice: maxPrice === undefined ? undefined : integer(maxPrice, 'max_price'),
    minRating,
    maxEta: maxEta === undefined ? undefined : integer(maxEta, 'max_eta'),
    minSpice: minSpice === undefined ? undefined : integer(minSpice, 'min_spice'),
    maxSpice: maxSpice === undefined ? undefined : integer(maxSpice, 'max_spice'),
  }
}

type SearchDish = DietaryDish & {
  id: string
  name: string
  price: number
  spice_level: number
  prep_minutes: number
  rating: number
}

type SearchRow = SearchDish & {
  restaurant_id: string
  restaurant_name: string
  restaurant_rating: number
  city: string
  cuisine: string
  is_open: boolean
  lat: number
  lng: number
}

type SearchRestaurant = {
  id: string
  name: string
  rating: number
  city: string
  cuisine: string
  is_open: boolean
  dishes: (SearchDish & { eta_minutes: number })[]
}

export function travelMinutes(customer: Location, restaurant: Location): number {
  const radians = (degrees: number) => degrees * (Math.PI / 180)
  const latDelta = radians(restaurant.lat - customer.lat)
  const lngDelta = radians(restaurant.lng - customer.lng)
  const value = Math.sin(latDelta / 2) ** 2 +
    Math.cos(radians(customer.lat)) * Math.cos(radians(restaurant.lat)) * Math.sin(lngDelta / 2) ** 2
  const distance = 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, value)))
  return Math.ceil(distance * (60 / 20))
}

// Numbers must match a whole word, so "Cafe 7" does not find "Cafe 72".
export function nameMatches(name: string, query: string): boolean {
  const target = name.toLowerCase()
  const words = target.split(/[^\p{L}\p{N}]+/u)
  return query.toLowerCase().split(/\s+/).filter(Boolean)
    .every((part) => /^\d+$/.test(part) ? words.includes(part) : target.includes(part))
}

export async function searchRestaurants(userId: string, filters: SearchFilters): Promise<SearchRestaurant[]> {
  const profile = await loadProfile(pool, userId)
  const location = profile.location ?? (await pool.query<Location>(
    'SELECT avg(lat) AS lat, avg(lng) AS lng FROM restaurants WHERE city = $1',
    [profile.city],
  )).rows[0]
  const maxPrice = filters.maxPrice ?? profile.budget ?? Infinity
  const { rows } = await pool.query<SearchRow>(
    `SELECT d.*, r.name AS restaurant_name, r.rating AS restaurant_rating, r.city, r.cuisine, r.is_open, r.lat, r.lng
     FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.city = $1 AND ($2::text IS NULL OR lower(r.cuisine) = $2)
     ORDER BY r.id, d.id`,
    [profile.city, filters.cuisine ?? null],
  )

  const restaurants = new Map<string, SearchRestaurant>()
  const travelByRestaurant = new Map<string, number>()
  for (const row of rows) {
    const { restaurant_id, restaurant_name, restaurant_rating, city, cuisine, is_open, lat, lng, ...dish } = row
    if (!matchesDiet(dish, profile.diet) || conflictsWithAllergens(dish, profile.allergens) ||
        (filters.diet && !matchesDiet(dish, filters.diet)) ||
        dish.price > maxPrice || dish.rating < (filters.minRating ?? 0) ||
        dish.spice_level < (filters.minSpice ?? 0) || dish.spice_level > (filters.maxSpice ?? Infinity) ||
        (filters.query && !nameMatches(dish.name, filters.query) && !nameMatches(restaurant_name, filters.query))) continue

    let travel = travelByRestaurant.get(restaurant_id)
    if (travel === undefined) {
      travel = travelMinutes(location, { lat, lng })
      travelByRestaurant.set(restaurant_id, travel)
    }
    const eta = dish.prep_minutes + travel
    if (eta > (filters.maxEta ?? Infinity)) continue

    let restaurant = restaurants.get(restaurant_id)
    if (!restaurant) {
      restaurant = { id: restaurant_id, name: restaurant_name, rating: restaurant_rating, city, cuisine, is_open, dishes: [] }
      restaurants.set(restaurant_id, restaurant)
    }
    restaurant.dishes.push({ ...dish, eta_minutes: eta })
  }

  return [...restaurants.values()]
}
