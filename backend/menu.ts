import { pool } from './db'
import { ApiError } from './http'
import type { DietaryDish } from './diet'

export type MenuDish = DietaryDish & {
  id: string
  restaurant_id: string
  name: string
  spice_level: number
  price: number
  prep_minutes: number
  rating: number
}

export async function getMenu(restaurantId: string, vegType?: string) {
  if (!(await pool.query('SELECT 1 FROM restaurants WHERE id = $1', [restaurantId])).rowCount) {
    throw new ApiError(404, 'restaurant_not_found', 'Restaurant not found.')
  }
  const { rows } = await pool.query<MenuDish>(
    'SELECT * FROM dishes WHERE restaurant_id = $1 AND ($2::text IS NULL OR veg_type = $2) ORDER BY id',
    [restaurantId, vegType ?? null],
  )
  return rows
}
