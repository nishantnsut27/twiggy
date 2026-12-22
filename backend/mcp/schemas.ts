import { z } from 'zod'
import { maxInteger } from '../http'

export const integer = z.number().int().min(0).max(maxInteger)
export const vegType = z.enum(['veg', 'egg', 'nonveg'])
export const emptyInput = z.strictObject({})
export const cartItems = z.array(z.object({
  dish_id: z.string(),
  dish_name: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  quantity: z.number().int().positive(),
  unit_price: z.number().int().nonnegative(),
  subtotal: z.number().int().nonnegative(),
}))
export const cart = z.object({
  items: cartItems,
  total: z.number().int().nonnegative(),
  order_budget: integer.optional(),
})
