import type { Cart } from '../cart'
import type { Profile } from '../profiles'
import type { ToolStep, Turn } from './conversation'
import { excludedWish } from './request'

type Args = Record<string, unknown>
type Problem = { code: string; message: string }

const generalWords = new Set([
  'food', 'dish', 'dishes', 'meal', 'meals', 'breakfast', 'lunch', 'dinner', 'snack', 'snacks', 'khana', 'nashta', 'something', 'anything',
  'light', 'halka', 'nice', 'good', 'healthy', 'spicy', 'mild', 'jain', 'veg', 'vegetarian', 'nonveg', 'eggetarian', 'gluten', 'free',
])

// The search compares its query with names, so "lunch" or "jain food" would find nothing. The profile and the other filters cover those words.
export function dropGeneralQuery(args: Args): Args {
  const words = typeof args.query === 'string' ? args.query.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [] : []
  if (!words.length || !words.every((word) => generalWords.has(word))) return args
  const { query: _query, ...rest } = args
  return rest
}

function statedAmounts(message: string) {
  return [...message.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k\b|thousand\b|ha[jz]a+r\b)?/gi)]
    .map(([, digits, thousands]) => Number(digits.replaceAll(',', '')) * (thousands ? 1000 : 1))
}

function asksToClearCap(message: string) {
  return /\b(no|remove|clear|drop|without|any|ignore|forget|hata\w*)\b/i.test(message) && /\b(budget|limit|cap|price)\b/i.test(message)
}

// The limit in "something under 300", taken from the latest search when the customer said that number, unless it was lifted or already used for an order.
function statedCap(turns: Turn[]) {
  for (const { message, steps } of [...turns].reverse()) {
    if (asksToClearCap(message) || steps.some(({ type }) => type === 'order')) return undefined
    const search = [...steps].reverse().find((step) => step.type === 'tool' && step.name === 'search_restaurants')
    if (search?.type !== 'tool') continue
    const limit = Number(search.args.max_price)
    return limit > 0 && statedAmounts(message).includes(limit) && !/\b(each|per|apiece)\b/i.test(message) ? limit : undefined
  }
  return undefined
}

// The model often forgets to send the cap it searched with, and sometimes clears one that was never set.
export function settleCap(name: string, args: Args, cart: Cart, turns: Turn[]): Args {
  if ((name !== 'add_to_cart' && name !== 'update_cart') || cart.order_budget !== undefined) return args
  const { order_budget: sent, ...rest } = args
  if (sent !== undefined && sent !== null) return args
  const cap = addedDishes(name, args).length ? statedCap(turns) : undefined
  return cap === undefined ? rest : { ...rest, order_budget: cap }
}

function budgetProblem(args: Args, message: string, cart: Cart, profile: Profile): Problem | undefined {
  const budget = args.order_budget
  if (budget === undefined || budget === cart.order_budget) return undefined
  if (budget === null) {
    if (cart.order_budget === undefined || asksToClearCap(message)) return undefined
    return { code: 'cap_not_changed', message: 'The customer did not ask to remove the cap. Leave order_budget out.' }
  }
  const stated = statedAmounts(message).includes(Number(budget))
  if (cart.order_budget !== undefined && Number(budget) > cart.order_budget && !stated) {
    return { code: 'cap_not_changed', message: 'The customer did not state this higher cap. Leave order_budget out.' }
  }
  if (budget === profile.budget && !stated) {
    return { code: 'cap_not_changed', message: 'This is the per-dish search budget, not a whole-order cap. Leave order_budget out.' }
  }
  return undefined
}

function addedDishes(name: string, args: Args): unknown[] {
  if (name === 'add_to_cart') return [args.dish_id]
  if (name !== 'update_cart' || !Array.isArray(args.items)) return []
  return args.items.filter((item) => item?.quantity !== 0).map((item) => item?.dish_id)
}

export function toolProblem(input: {
  name: string
  args: Args
  message: string
  cart: Cart
  profile: Profile
  seen: string
  interrupted: ToolStep[]
}): Problem | undefined {
  const { name, args, message, cart, profile, seen, interrupted } = input
  if (name !== 'add_to_cart' && name !== 'update_cart') return undefined
  // Adding is the one cart tool that is unsafe to repeat when an interrupted turn resumes.
  if (name === 'add_to_cart' && interrupted.some((step) =>
    step.name === name && step.status === 'done' && step.args.dish_id === args.dish_id)) {
    return { code: 'already_added', message: 'This dish was already added for this message. Use update_cart if the quantity is wrong.' }
  }
  const excluded = addedDishes(name, args).length ? excludedWish(message, profile) : undefined
  if (excluded) {
    return { code: 'ask_first', message: `The customer asked for ${excluded}, which their allergies exclude. Say so and ask before you add something else.` }
  }
  const unseen = addedDishes(name, args).find((id) => typeof id === 'string' && !seen.includes(id))
  if (unseen) return { code: 'dish_not_seen', message: `${unseen} is not in any recent result. Search first and use an ID from the result.` }
  return budgetProblem(args, message, cart, profile)
}
