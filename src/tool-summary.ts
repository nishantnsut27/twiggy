import { rupees } from './catalogue'
import type { ToolStep } from './genie-stream'

// While it runs, when it worked, and when it did not.
const phrases: Record<string, [string, string, string]> = {
  search_restaurants: ['Searching dishes', 'Searched dishes', 'Could not search dishes'],
  get_menu: ['Reading a menu', 'Read a menu', 'Could not read the menu'],
  add_to_cart: ['Adding to your cart', 'Added to your cart', 'Did not add to your cart'],
  update_cart: ['Changing your cart', 'Changed your cart', 'Did not change your cart'],
  view_cart: ['Checking your cart', 'Checked your cart', 'Could not check your cart'],
  preview_order: ['Preparing checkout', 'Prepared checkout', 'Could not prepare checkout'],
  place_order: ['Placing your order', 'Sent your approval', 'Did not place the order'],
  track_order: ['Checking your order', 'Checked your order', 'Could not check your order'],
  cancel_order: ['Cancelling your order', 'Cancelled your order', 'Could not cancel your order'],
  restrict_profile: ['Saving to your profile', 'Saved to your profile', 'Could not save to your profile'],
}

const money = (value: unknown) => rupees.format(Number(value))

function searchTerms({ query, cuisine, diet, min_spice, max_spice, max_price, max_eta, min_rating }: Record<string, unknown>) {
  return [
    query && `“${query}”`,
    cuisine,
    diet,
    min_spice !== undefined && max_spice !== undefined ? `spice ${min_spice} to ${max_spice}`
      : min_spice !== undefined ? `spice ${min_spice}+` : max_spice !== undefined && `spice up to ${max_spice}`,
    max_price !== undefined && `under ${money(max_price)}`,
    max_eta !== undefined && `within ${max_eta} min`,
    min_rating !== undefined && `rated ${min_rating}+`,
  ]
}

function details({ name, args, result = '', status }: ToolStep) {
  const budget = args.order_budget === null ? 'cap removed' : args.order_budget !== undefined && `cap ${money(args.order_budget)}`
  switch (name) {
    case 'search_restaurants': return searchTerms(args)
    case 'get_menu': return [/^R\d+ (.+?) is /.exec(result)?.[1]]
    case 'add_to_cart': return [status === 'done' && result.split('\n').find((line) => line.startsWith(`${args.dish_id} `))?.split(' | ')[0].replace(/^\S+ /, ''), budget]
    case 'update_cart': return [budget]
    case 'restrict_profile': return [args.diet, Array.isArray(args.allergens) && args.allergens.length > 0 && `no ${args.allergens.join(', ').replaceAll('_', ' ')}`]
    default: return []
  }
}

export function describeTool(step: ToolStep) {
  const phrase = phrases[step.name]?.[['running', 'done', 'error'].indexOf(step.status)] ?? step.name
  return [phrase, ...details(step).filter(Boolean)].join(' · ')
}
