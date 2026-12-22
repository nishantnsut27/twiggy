import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { addCartItem, getCart } from '../cart'
import { toolResult } from './result'
import { cart, emptyInput, integer } from './schemas'

export function registerCartTools(server: McpServer, userId: string) {
  server.registerTool('add_to_cart', {
    description: 'Add units to the customer’s cart. Supply order_budget in rupees only when the customer explicitly sets a whole-order cap.',
    inputSchema: z.strictObject({
      dish_id: z.string().regex(/^D[0-9]{4}$/),
      quantity: integer.min(1),
      order_budget: integer.optional(),
    }),
    outputSchema: cart,
  }, ({ dish_id, quantity, order_budget }) => toolResult(() => addCartItem(userId, dish_id, quantity, order_budget)))

  server.registerTool('view_cart', {
    description: 'Read the customer’s current cart, total and active whole-order cap in rupees.',
    inputSchema: emptyInput,
    outputSchema: cart,
  }, () => toolResult(() => getCart(userId)))
}
