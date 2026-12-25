import type { Cart } from '../cart'
import type { Profile } from '../profiles'
import type { ToolStep } from './conversation'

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
  const unseen = addedDishes(name, args).find((id) => typeof id === 'string' && !seen.includes(id))
  if (unseen) return { code: 'dish_not_seen', message: `${unseen} is not in any recent result. Search first and use an ID from the result.` }
  return budgetProblem(args, message, cart, profile)
}
