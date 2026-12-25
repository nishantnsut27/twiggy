import type { Cart } from '../cart'
import type { CheckoutStep, PendingCheckout } from './conversation'

const approvals = new Set([
  'yes', 'yes please', 'yep', 'yeah', 'yup', 'sure', 'confirm', 'confirmed', 'yes confirm', 'go ahead', 'yes go ahead',
  'place it', 'place order', 'place the order', 'yes place it', 'yes place the order', 'order it', 'yes order it',
  'haan', 'haan ji', 'haanji', 'ji haan', 'han', 'ha', 'haan kar do', 'kar do', 'order kar do', 'haan order kar do',
  'theek hai', 'thik hai', 'theek hai kar do', 'हाँ', 'हां', 'जी हाँ', 'जी हां',
])
const refusals = new Set([
  'no', 'no thanks', 'nope', 'not yet', 'not now', 'nahi', 'nahin', 'nahi ji', 'mat karo', 'abhi nahi', 'cancel', 'cancel it', 'stop',
  'wait', 'ruko', 'नहीं',
])
const cancellations = new Set([
  'cancel', 'cancel it', 'cancel that', 'cancel order', 'cancel the order', 'cancel my order', 'cancel karo', 'cancel kar do',
  'order cancel karo', 'order cancel kar do',
])

// A question mark is kept on purpose: "yes?" is not consent.
function plain(message: string) {
  return message.normalize('NFC').toLowerCase().replace(/[.!,।]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export function readConsent(message: string): 'yes' | 'no' | 'other' {
  const reply = plain(message)
  if (approvals.has(reply)) return 'yes'
  return refusals.has(reply) ? 'no' : 'other'
}

export const isCancellation = (message: string) => cancellations.has(plain(message))

const rupees = (value: number) => '₹' + value.toLocaleString('en-IN')

export function firstApproval(preview: Record<string, unknown>): PendingCheckout {
  const { items, total, order_budget, profile_budget, over_profile_budget, expires_at, confirmation_id } =
    preview as unknown as PendingCheckout & Cart
  return {
    type: 'checkout', stage: 'first', items, total, order_budget, expires_at, confirmation_id,
    question: (over_profile_budget ? `This is above the ${rupees(profile_budget!)} budget in your profile. ` : '') +
      `Place this order for ${rupees(total)}?`,
  }
}

export function secondApproval(first: PendingCheckout, reply: Record<string, unknown>): PendingCheckout {
  const { total, expires_at, challenge } = reply as { total: number; expires_at: string; challenge: string }
  return {
    ...first, stage: 'second', total, expires_at, challenge,
    question: `This order is above ₹2,000. Its total is ${rupees(total)}. Do you still want to place it?`,
  }
}

export function checkoutStep({ confirmation_id: _id, challenge: _challenge, ...step }: PendingCheckout): CheckoutStep {
  return step
}

const problems: Record<string, string> = {
  confirmation_expired: 'That confirmation expired after five minutes.',
  confirmation_used: 'That confirmation was already used, so I did not place another order.',
  confirmation_stale: 'Your cart, profile or a price changed after that preview.',
  restaurant_closed: 'A restaurant in your cart has closed since the preview.',
  order_budget_exceeded: 'A price changed and the cart is now above your cap.',
  allergen_conflict: 'A dish in your cart now conflicts with your allergies.',
  diet_conflict: 'A dish in your cart now conflicts with your diet.',
  different_restaurant: 'Your cart has dishes from more than one restaurant.',
  cart_empty: 'Your cart is empty.',
}

export function placementProblem(code: string) {
  const reason = problems[code] ?? 'The order could not be placed.'
  const advice = code === 'confirmation_used' ? '' : ' Nothing was ordered. Ask me to check out again when you are ready.'
  return reason + advice
}
