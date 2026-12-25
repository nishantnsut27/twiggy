import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { withCommerceTestServer } from './commerce-test-server.mjs'

const toolNames = [
  'search_restaurants', 'get_menu', 'add_to_cart', 'update_cart', 'view_cart',
  'preview_order', 'place_order', 'track_order', 'cancel_order',
]

function connect(url, token) {
  const client = new Client({ name: 'twiggy-mcp-integration', version: '1.0.0' })
  const headers = token ? { Authorization: 'Bearer ' + token } : {}
  return client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }))
    .then(() => client, async (error) => {
      await client.close()
      throw error
    })
}

function invoke(client, name, args = {}) {
  return client.callTool({ name, arguments: args }, undefined, { timeout: 10_000 })
}

async function call(client, name, args) {
  const reply = await invoke(client, name, args)
  assert(!reply.isError, name + ': ' + reply.content[0]?.text)
  assert(reply.structuredContent, name + ' must return structured output')
  assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent)
  return reply.structuredContent
}

function errorCode(reply) {
  assert.equal(reply.isError, true)
  return JSON.parse(reply.content[0].text).code
}

async function expectCode(client, name, args, code) {
  assert.equal(errorCode(await invoke(client, name, args)), code)
}

const add = (dish, quantity = 1, order_budget) => ({ dish_id: dish.id, quantity, order_budget })
const firstYes = (preview) => ({ confirmation_id: preview.confirmation_id })
const secondYes = (pending) => ({ ...firstYes(pending), challenge: pending.challenge, approve: true })
const orderId = ({ order }) => ({ order_id: order.id })

async function mintToken(base, allergens, budget) {
  const response = await fetch(base + '/api/eval/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ city: 'Pune', diet: 'veg', allergens, budget }),
  })
  assert.equal(response.status, 200)
  return (await response.json()).token
}

async function verifyDiscovery(client, dish) {
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(({ name }) => name).sort(), [...toolNames].sort())
  for (const tool of tools) {
    assert(tool.description)
    assert.equal(tool.inputSchema.type, 'object')
    assert.equal(tool.outputSchema.type, 'object')
    assert.equal(tool.inputSchema.additionalProperties, false)
  }
  const byName = Object.fromEntries(tools.map(tool => [tool.name, tool]))
  assert.equal(byName.search_restaurants.inputSchema.properties.max_price.type, 'integer')
  assert.equal(byName.search_restaurants.inputSchema.properties.min_rating.type, 'number')
  assert.deepEqual(byName.add_to_cart.inputSchema.required, ['dish_id', 'quantity'])
  assert.deepEqual(byName.place_order.inputSchema.required, ['confirmation_id'])
  assert.equal(byName.place_order.inputSchema.properties.approve.type, 'boolean')
  assert.equal((await invoke(client, 'search_restaurants', { max_price: '500' })).isError, true)
  assert.equal((await invoke(client, 'add_to_cart', { dish_id: dish.id, quantity: 1, user_id: randomUUID() })).isError, true)
  console.log('tools/list → nine tools with typed inputs and outputs; invalid input rejected.')
}

async function verifyCatalogueAndCart(first, second, db, dish, allergenDish) {
  const { restaurants } = await call(first, 'search_restaurants', { diet: 'veg', max_price: 500, min_rating: 0, max_eta: 200 })
  assert(restaurants.some(({ dishes }) => dishes.some(({ id }) => id === dish.id)))
  assert(restaurants.every(({ dishes }) => dishes.every(({ allergens, eta_minutes, price }) =>
    !allergens.includes('dairy') && eta_minutes <= 200 && price <= 500)))
  const { dishes } = await call(first, 'get_menu', { restaurant_id: dish.restaurant_id, veg_type: 'veg' })
  assert(dishes.some(({ id }) => id === dish.id))
  assert(dishes.every(({ veg_type, allergens }) => veg_type === 'veg' && Array.isArray(allergens)))
  await expectCode(first, 'get_menu', { restaurant_id: 'R999' }, 'restaurant_not_found')
  assert.deepEqual(await call(first, 'get_menu', { restaurant_id: 'R001', veg_type: 'egg' }), { dishes: [] })

  await expectCode(first, 'add_to_cart', add(allergenDish, 1, 300), 'allergen_conflict')
  assert.deepEqual(await call(first, 'view_cart'), { items: [], total: 0 })
  const cart = await call(first, 'add_to_cart', add(dish, 2, 250))
  assert.equal(cart.total, 200)
  assert.equal(cart.order_budget, 250)
  assert.equal(cart.items[0].quantity, 2)
  await expectCode(first, 'add_to_cart', add(dish), 'order_budget_exceeded')
  await expectCode(first, 'add_to_cart', add(dish, 3, 450), 'order_budget_exceeded')
  assert.deepEqual(await call(first, 'view_cart'), cart)
  assert.deepEqual(await call(second, 'view_cart'), { items: [], total: 0 })

  const setOpen = (open) => db.query('UPDATE restaurants SET is_open = $1 WHERE id = $2', [open, dish.restaurant_id])
  await setOpen(false)
  await expectCode(first, 'preview_order', {}, 'restaurant_closed')
  await setOpen(true)
  console.log('search, menu, allergens, closed restaurant, isolated carts and atomic budget checks passed.')
}

async function verifyCartUpdates(client, db, dish, allergenDish, other, elsewhere) {
  const set = (...lines) => ({ items: lines.map(([{ id }, quantity]) => ({ dish_id: id, quantity })) })
  const initial = await call(client, 'add_to_cart', add(dish, 2))
  assert.deepEqual(await call(client, 'update_cart', set([dish, 2])), initial)
  assert.equal((await call(client, 'update_cart', set([dish, 3]))).items[0].quantity, 3)

  const before = await call(client, 'view_cart')
  await expectCode(client, 'update_cart', set([dish, 0], [allergenDish, 1]), 'allergen_conflict')
  await expectCode(client, 'update_cart', set([dish, 0], [{ id: 'D9999' }, 1]), 'dish_not_found')
  await expectCode(client, 'update_cart', { ...set([dish, 0], [other, 4]), order_budget: 1 }, 'order_budget_exceeded')
  await expectCode(client, 'update_cart', set([dish, 1], [dish, 2]), 'invalid_input')
  await expectCode(client, 'update_cart', { items: [] }, 'invalid_input')
  assert.deepEqual(await call(client, 'view_cart'), before)

  await expectCode(client, 'add_to_cart', add(elsewhere), 'different_restaurant')
  await expectCode(client, 'update_cart', set([dish, 1], [elsewhere, 1]), 'different_restaurant')
  assert.equal((await call(client, 'update_cart', set([dish, 0], [elsewhere, 1]))).items[0].dish_id, elsewhere.id)
  await call(client, 'update_cart', set([elsewhere, 0], [dish, 3]))
  const swapped = await call(client, 'update_cart', set([dish, 0], [other, 1]))
  assert.deepEqual(swapped.items.map(({ dish_id, quantity }) => [dish_id, quantity]), [[other.id, 1]])
  const capped = await call(client, 'update_cart', { items: [], order_budget: swapped.total })
  assert.equal(capped.order_budget, swapped.total)
  await expectCode(client, 'update_cart', set([other, 2]), 'order_budget_exceeded')
  assert.equal((await call(client, 'update_cart', { ...set([other, 3]), order_budget: null })).order_budget, undefined)

  await db.query('UPDATE dishes SET allergens = allergens || $1 WHERE id = $2', [['dairy'], other.id])
  assert.equal((await call(client, 'update_cart', set([other, 1]))).items[0].quantity, 1)
  await expectCode(client, 'update_cart', set([other, 2]), 'allergen_conflict')
  assert.deepEqual(await call(client, 'update_cart', set([other, 0])), { items: [], total: 0 })
  await db.query('UPDATE dishes SET allergens = $1 WHERE id = $2', [other.allergens, other.id])
  console.log('update_cart → absolute quantities, atomic swaps and caps; reductions always succeed.')
}

async function verifySearchFilters(client, dish) {
  const search = async (args) => (await call(client, 'search_restaurants', args)).restaurants
  const word = dish.name.split(' ')[0].toUpperCase()
  const named = await search({ query: word, max_price: 10_000 })
  assert(named.some(({ dishes }) => dishes.some(({ id }) => id === dish.id)))
  assert(named.every(({ name, dishes }) => name.toUpperCase().includes(word) ||
    dishes.every((match) => match.name.toUpperCase().includes(word))))
  const [{ id, name }] = named
  const byRestaurant = await search({ query: name.toLowerCase(), max_price: 10_000 })
  assert(byRestaurant.some((restaurant) => restaurant.id === id))
  assert.deepEqual(await search({ query: 'no such dish anywhere' }), [])
  const mild = await search({ min_spice: 1, max_spice: 2 })
  assert(mild.length && mild.every(({ dishes }) => dishes.every(({ spice_level }) => spice_level >= 1 && spice_level <= 2)))
  assert.equal((await invoke(client, 'search_restaurants', { max_spice: 6 })).isError, true)
  console.log('search_restaurants → dish name, restaurant name and spice filters passed.')
}

async function verifyProfileBudget(client, db, dish) {
  await db.query('UPDATE dishes SET price = 100 WHERE id = $1', [dish.id])
  const { tools } = await client.listTools()
  for (const name of ['add_to_cart', 'update_cart', 'view_cart', 'preview_order']) {
    const tool = tools.find((candidate) => candidate.name === name)
    assert.match(tool.description, /tell the customer that the total is above their profile_budget/)
    assert.equal(tool.outputSchema.properties.over_profile_budget.type, 'boolean')
    assert(!tool.outputSchema.required.includes('profile_budget'))
  }
  assert.deepEqual(await call(client, 'view_cart'), { items: [], total: 0, profile_budget: 300, over_profile_budget: false })
  assert.equal((await call(client, 'add_to_cart', add(dish, 3))).over_profile_budget, false)
  const over = await call(client, 'add_to_cart', add(dish, 1, 1000))
  assert.deepEqual([over.total, over.profile_budget, over.over_profile_budget, over.order_budget], [400, 300, true, 1000])
  const quote = await call(client, 'preview_order')
  assert.deepEqual([quote.profile_budget, quote.over_profile_budget], [300, true])
  // The SDK client rejects any field missing from the output schema, so a capped order must return none.
  const placed = await call(client, 'place_order', firstYes(quote))
  assert.equal(placed.order.total, 400)
  assert.deepEqual(Object.keys(placed.order).sort(), ['address', 'cancelled_at', 'city', 'id', 'items', 'placed_at', 'status', 'total'])
  console.log('A total above the profile budget is flagged in the cart and preview, and the order still goes through.')
}

async function verifyOrders(first, second, db, dish) {
  const setPrice = (price) => db.query('UPDATE dishes SET price = $1 WHERE id = $2', [price, dish.id])
  const orderCount = async () => (await db.query('SELECT count(*)::int AS count FROM orders')).rows[0].count
  await setPrice(2000)
  await call(second, 'add_to_cart', add(dish))
  const exact = await call(second, 'preview_order')
  assert.equal(exact.total, 2000)
  assert.equal(exact.requires_additional_approval, false)
  const exactOrder = await call(second, 'place_order', firstYes(exact))
  assert.equal(exactOrder.status, 'placed')
  assert.equal(exactOrder.order.total, 2000)
  console.log('₹2,000 preview → first yes → placed.')

  await setPrice(2001)
  // Explicitly replace the cap while adding. The cart currently contains two units.
  await call(first, 'add_to_cart', add(dish, 1, 10_000))
  const oldPreview = await call(first, 'preview_order')
  const oldPending = await call(first, 'place_order', firstYes(oldPreview))
  await call(first, 'add_to_cart', add(dish))
  await expectCode(first, 'place_order', secondYes(oldPending), 'confirmation_stale')

  await call(second, 'add_to_cart', add(dish))
  const quote = await call(second, 'preview_order')
  assert.equal(quote.total, 2001)
  assert.equal(quote.requires_additional_approval, true)
  await expectCode(second, 'place_order', { ...firstYes(quote), approve: true }, 'invalid_approval_challenge')
  await expectCode(second, 'place_order', { ...firstYes(quote), approve: true, challenge: randomUUID() }, 'invalid_approval_challenge')
  assert.equal(await orderCount(), 1)

  const requests = await Promise.all([1, 2, 3].map(() => call(second, 'place_order', firstYes(quote))))
  const pending = requests[0]
  assert.deepEqual(requests, [pending, pending, pending])
  assert.equal(pending.status, 'additional_approval_required')
  assert.equal(pending.total, 2001)
  assert.equal(pending.expires_at, quote.expires_at)
  assert.equal(await orderCount(), 1)
  console.log('₹2,001 preview → first yes → additional_approval_required, challenge=[redacted], no order created.')

  await expectCode(first, 'place_order', secondYes(pending), 'confirmation_not_found')
  await expectCode(second, 'place_order', { ...secondYes(pending), approve: false }, 'invalid_approval_challenge')
  const otherPreview = await call(second, 'preview_order')
  await expectCode(second, 'place_order', { ...secondYes(pending), ...firstYes(otherPreview) }, 'invalid_approval_challenge')
  const expiring = await call(second, 'place_order', firstYes(otherPreview))
  await db.query("UPDATE checkout_previews SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", [expiring.confirmation_id])
  await expectCode(second, 'place_order', secondYes(expiring), 'confirmation_expired')

  await db.query('ALTER TABLE order_items ADD CONSTRAINT reject_items CHECK (false) NOT VALID')
  await expectCode(second, 'place_order', secondYes(pending), 'internal_error')
  await db.query('ALTER TABLE order_items DROP CONSTRAINT reject_items')
  const { rows: [state] } = await db.query(
    'SELECT mcp_approval_challenge, high_total_approved_at, consumed_at FROM checkout_previews WHERE id = $1',
    [pending.confirmation_id],
  )
  assert.deepEqual(state, { mcp_approval_challenge: pending.challenge, high_total_approved_at: null, consumed_at: null })
  assert.equal(await orderCount(), 1)
  assert.equal((await call(second, 'view_cart')).total, 2001)

  const attempts = await Promise.all([1, 2, 3].map(() => invoke(second, 'place_order', secondYes(pending))))
  const successful = attempts.filter(result => !result.isError)
  assert.equal(successful.length, 1)
  assert.deepEqual(attempts.filter(result => result.isError).map(errorCode), ['confirmation_used', 'confirmation_used'])
  const placed = successful[0].structuredContent
  assert.equal(placed.status, 'placed')
  assert.equal(placed.total, 2001)
  assert.equal(await orderCount(), 2)
  await expectCode(second, 'place_order', secondYes(pending), 'confirmation_used')
  const tracked = await call(second, 'track_order', orderId(placed))
  assert.equal(tracked.id, placed.order.id)
  assert.equal(tracked.status, 'PLACED')
  assert.deepEqual(tracked.items, quote.items)
  console.log('₹2,001 second yes → placed exactly once → track_order returned PLACED and the quoted items.')

  await expectCode(first, 'track_order', orderId(placed), 'order_not_found')
  await expectCode(first, 'cancel_order', orderId(placed), 'order_not_found')
  const cancelled = await call(second, 'cancel_order', orderId(placed))
  assert.equal(cancelled.status, 'CANCELLED')
  assert.deepEqual(await call(second, 'cancel_order', orderId(placed)), cancelled)
  await db.query("UPDATE orders SET placed_at = clock_timestamp() - interval '10 seconds' WHERE id = $1", [exactOrder.order.id])
  await expectCode(second, 'cancel_order', orderId(exactOrder), 'cancellation_closed')
  console.log('Direct, declined, replayed, stale, expired and cross-user approvals rejected; failed placement rolled back; cancellation rules passed.')
}

await withCommerceTestServer(async ({ base, db }) => {
  const url = new URL('/mcp', base)
  const token = await mintToken(base, ['dairy'])
  await assert.rejects(connect(url), { code: 401 })
  await assert.rejects(connect(url, 'A'.repeat(43)), { code: 401 })
  const headers = { Authorization: 'Bearer ' + token }
  for (const method of ['GET', 'DELETE']) {
    const response = await fetch(url, { method, headers })
    assert.equal(response.status, 405)
    assert.equal(response.headers.get('allow'), 'POST')
  }
  const malformed = await fetch(url, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{',
  })
  assert.equal(malformed.status, 400)
  assert.equal((await malformed.json()).error.code, -32700)
  const { rows } = await db.query(
    "SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = 'Pune' AND r.is_open AND d.veg_type = 'veg' ORDER BY d.id",
  )
  const dish = rows.find(({ allergens }) => !allergens.includes('dairy'))
  const allergenDish = rows.find(({ allergens }) => allergens.includes('dairy'))
  const other = rows.find(({ id, allergens, restaurant_id }) => id !== dish?.id && restaurant_id === dish?.restaurant_id && !allergens.includes('dairy'))
  const elsewhere = rows.find(({ allergens, restaurant_id }) => restaurant_id !== dish?.restaurant_id && !allergens.includes('dairy'))
  assert(dish && allergenDish && other && elsewhere)
  await db.query('UPDATE dishes SET price = 100 WHERE id = $1', [dish.id])
  const first = await connect(url, token)
  try {
    const second = await connect(url, await mintToken(base, []))
    try {
      await verifyDiscovery(first, dish)
      await verifyCatalogueAndCart(first, second, db, dish, allergenDish)
      await verifySearchFilters(first, dish)
      const capped = await connect(url, await mintToken(base, ['dairy']))
      try {
        await verifyCartUpdates(capped, db, dish, allergenDish, other, elsewhere)
      } finally {
        await capped.close()
      }
      await verifyOrders(first, second, db, dish)
      const budgeted = await connect(url, await mintToken(base, [], 300))
      try {
        await verifyProfileBudget(budgeted, db, dish)
      } finally {
        await budgeted.close()
      }
    } finally {
      await second.close()
    }
  } finally {
    await first.close()
  }
})
