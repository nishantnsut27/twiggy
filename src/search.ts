import { pool } from './db'
import { conflictsWithAllergens, matchesDiet, type DietaryDish } from './diet'
import { badInput, integer, record } from './http'
import { loadProfile, parseDiet, type Diet, type Location } from './profiles'

type SearchFilters = {
  cuisine?: string
  diet?: Diet
  maxPrice?: number
  minRating?: number
  maxEta?: number
}

export function searchFilters(value: unknown): SearchFilters {
  const input = record(value, ['cuisine', 'diet', 'max_price', 'min_rating', 'max_eta'])
  const cuisine = input.cuisine
  if (cuisine !== undefined && (typeof cuisine !== 'string' || !cuisine.trim() || cuisine.length > 100)) {
    badInput('Cuisine must be a single nonempty value.')
  }

  function numeric(value: unknown, label: string): number | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) badInput(`Invalid ${label}.`)
    return Number(value)
  }

  const maxPrice = numeric(input.max_price, 'max_price')
  const minRating = numeric(input.min_rating, 'min_rating')
  const maxEta = numeric(input.max_eta, 'max_eta')
  if (minRating !== undefined && minRating > 5) badInput('min_rating must be between 0 and 5.')

  return {
    cuisine: cuisine?.trim().toLowerCase(),
    diet: input.diet === undefined ? undefined : parseDiet(input.diet),
    maxPrice: maxPrice === undefined ? undefined : integer(maxPrice, 'max_price'),
    minRating,
    maxEta: maxEta === undefined ? undefined : integer(maxEta, 'max_eta'),
  }
}

type SearchDish = DietaryDish & {
  id: string
  name: string
  price: number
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
        dish.price > maxPrice || dish.rating < (filters.minRating ?? 0)) continue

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
