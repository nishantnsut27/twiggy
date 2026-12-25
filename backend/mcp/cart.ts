import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { addCartItem, getCart, updateCart } from '../cart'
import { toolResult } from './result'
import { budgetAdvice, cart, emptyInput, integer } from './schemas'

export function registerCartTools(server: McpServer, userId: string) {
  server.registerTool('add_to_cart', {
    description: `Add units on top of any quantity already in the customer’s cart. Use update_cart to set a final quantity. A cart holds dishes from one restaurant. Supply order_budget in rupees only when the customer explicitly sets a whole-order cap. ${budgetAdvice}`,
    inputSchema: z.strictObject({
      dish_id: z.string().regex(/^D[0-9]{4}$/),
      quantity: integer.min(1),
      order_budget: integer.optional(),
    }),
    outputSchema: cart,
  }, ({ dish_id, quantity, order_budget }) => toolResult(() => addCartItem(userId, dish_id, quantity, { budget: order_budget })))

  server.registerTool('update_cart', {
    description: `Set the final quantity of one or more cart lines in a single all-or-nothing change. Quantity 0 removes the line. To swap a dish, set the old one to 0 and the new one to its quantity in the same call. Use add_to_cart to add units. Supply order_budget in rupees only when the customer asks to change the whole-order cap, or null to clear it. Send an empty items array to change only the cap. ${budgetAdvice}`,
    inputSchema: z.strictObject({
      items: z.array(z.strictObject({ dish_id: z.string().regex(/^D[0-9]{4}$/), quantity: integer })).max(50),
      order_budget: integer.nullable().optional(),
    }),
    outputSchema: cart,
  }, ({ items, order_budget }) => toolResult(() => updateCart(userId, items, order_budget)))

  server.registerTool('view_cart', {
    description: `Read the customer’s current cart, total and active whole-order cap in rupees. ${budgetAdvice}`,
    inputSchema: emptyInput,
    outputSchema: cart,
  }, () => toolResult(() => getCart(userId)))
}
