import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { withCommerceTestServer } from './commerce-test-server.mjs'

let base
let db
let stopServer

const password = 'twiggy-integration-password-29'
const vegProfile = { city: 'Pune', diet: 'veg', allergens: [], budget: 500 }
const emptyCart = { items: [], total: 0, profile_budget: 500, over_profile_budget: false }
async function request(method, path, { token, body, status = 200, code } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  })
  const json = await response.json()
  assert.equal(response.status, status, `${method} ${path}: ${json.code ?? json.error ?? 'unexpected response'}`)
  if (code) assert.equal(json.code, code, `${method} ${path}`)
  return json
}

const evalUser = async (profile = vegProfile) => {
  const result = await request('POST', '/api/eval/token', { body: profile })
  assert.deepEqual(Object.keys(result), ['token'])
  assert.match(result.token, /^[\w-]{43}$/)
  return result.token
}
const cart = (token) => request('GET', '/api/cart', { token })
const add = (token, dish, quantity = 1, options = {}) =>
  request('POST', '/api/cart/items', { token, body: { dish_id: dish.id, quantity }, ...options })
const setQuantity = (token, dish, quantity, options = {}) =>
  request('PUT', '/api/cart/items/' + dish.id, { token, body: { quantity }, ...options })
const remove = (token, dish) => request('DELETE', '/api/cart/items/' + dish.id, { token })
const preview = (token, status = 201, code) => request('POST', '/api/checkout/preview', { token, status, code })
const place = (token, confirmation_id, status = 201, code) =>
  request('POST', '/api/orders', { token, body: { confirmation_id }, status, code })
const approve = (token, id, approve, status = 200, code) =>
  request('POST', `/api/checkout/confirmations/${id}/approve-high-total`, { token, body: { approve }, status, code })
const track = (token, id, status = 200, code) => request('GET', '/api/orders/' + id, { token, status, code })
const cancel = (token, id, status = 200, code) => request('POST', '/api/orders/' + id + '/cancel', { token, status, code })
const setPrice = (dish, price) => db.query('UPDATE dishes SET price = $1 WHERE id = $2', [price, dish.id])

async function verifyGroupAndStream({ veg, elsewhere, regularVeg }, other) {
  const token = await evalUser({ ...vegProfile, diet: 'jain' })
  await add(token, veg)
  const share = () => request('POST', '/api/cart/group', { token })
  const expired = await share()
  await db.query("UPDATE group_links SET expires_at=now() - interval '1 second' WHERE invite=$1", [expired.invite])
  await request('GET', '/api/groups/' + expired.invite, { status: 404 })
  const path = '/api/groups/' + (await share()).invite
  const menu = await request('GET', path)
  assert(menu.dishes.every(d => d.jain_friendly && d.veg_type === 'veg'))
  const before = await preview(token)
  await request('POST', path, { body: { dish_id: elsewhere.id }, status: 409 })
  await request('POST', path, { body: { dish_id: regularVeg.id }, status: 409, code: 'diet_conflict' })
  const added = await fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dish_id: veg.id }),
  })
  assert.equal(added.status, 204)
  assert.equal((await cart(token)).items[0].quantity, 2)
  await place(token, before.confirmation_id, 409, 'confirmation_stale')
  const order = await place(token, (await preview(token)).confirmation_id)
  await request('GET', path, { status: 404 })
  const events = '/api/orders/' + order.id + '/events'
  await request('GET', events, { token: other, status: 404 })
  const stream = await fetch(base + events, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(20000) })
  assert.match(stream.headers.get('content-type'), /text\/event-stream/)
  const stages = (await stream.text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)).status)
  assert.deepEqual(stages, ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'])
  console.log('Group expiry, kitchen, diet, preview invalidation, checkout closure and private SSE lifecycle passed.')
}

async function verifyPages(page) {
  const load = (path, options) => fetch(base + path, { signal: AbortSignal.timeout(10_000), ...options })
  for (const path of ['/restaurants?city=Pune&cuisine=Chinese', '/restaurants/R001', '/genie', '/orders/' + randomUUID(), '/login?next=%2Fgenie', '/unknown']) {
    const refreshed = await load(path)
    assert.equal(refreshed.status, 200, path)
    assert.equal(await refreshed.text(), page, path)
  }
  const asset = /src="(\/assets\/[^"]+\.js)"/.exec(page)[1]
  assert.equal((await load(asset)).status, 200)
  for (const path of ['/assets/missing.js', '/assets/missing', '/favicon.ico', '/mcp/unknown']) {
    assert.equal((await load(path)).status, 404, path)
  }
  assert.equal((await load('/genie', { method: 'POST' })).status, 404)
  assert.equal((await load('/mcp')).status, 401)
  await request('GET', '/api/unknown', { status: 404, code: 'not_found' })
  await request('POST', '/api/restaurants/R001/unknown', { status: 404, code: 'not_found' })
  console.log('Page addresses refresh, and unknown API paths, files and MCP paths stay 404.')
}

async function verifyCatalogue() {
  const { rows: [counts] } = await db.query(
    `SELECT (SELECT count(*)::int FROM restaurants) AS restaurants,
       (SELECT count(*)::int FROM dishes) AS dishes,
       (SELECT count(*)::int FROM schema_migrations) AS migrations`,
  )
  assert.deepEqual(counts, { restaurants: 120, dishes: 3000, migrations: 5 })
  assert.equal((await request('GET', '/api/restaurants')).length, 120)
  const pune = await request('GET', '/api/restaurants?city=pune')
  assert.equal(pune.length, 20)
  assert(pune.every((row) => row.city === 'Pune'))
  assert.deepEqual(await request('GET', '/api/restaurants?city=Elsewhere'), [])
  assert.equal((await request('GET', '/api/restaurants/R001/menu')).length, 25)
  for (const [vegType, count] of [['veg', 22], ['nonveg', 3], ['egg', 0]]) {
    const menu = await request('GET', '/api/restaurants/R001/menu?veg_type=' + vegType)
    assert.equal(menu.length, count)
    assert(menu.every((dish) => dish.veg_type === vegType))
  }
  await request('GET', '/api/restaurants/R001/menu?veg_type=invalid', { status: 400 })
  await request('GET', '/api/restaurants/R999/menu', { status: 404 })
  const entry = await fetch(base, { signal: AbortSignal.timeout(10_000) })
  assert.equal(entry.status, 200)
  const page = await entry.text()
  assert.match(page, /<title>Twiggy · Order food with Genie<\/title>/)
  await verifyPages(page)
  console.log('Seed, repeatable migrations and Phase 1 catalogue regressions passed.')
}

async function verifyAccounts() {
  await request('GET', '/api/cart', { status: 401, code: 'invalid_token' })
  const email = 'Customer@example.test'
  const profile = { ...vegProfile, address: '101 Test Lane', location: { lat: 18.52, lng: 73.86 } }
  const account = await request('POST', '/api/auth/signup', { body: { email, password, profile }, status: 201 })
  await request('POST', '/api/auth/signup', { body: { email, password, profile }, status: 409, code: 'account_exists' })
  await request('POST', '/api/auth/login', { body: { email, password: password + '?wrong' }, status: 401, code: 'invalid_credentials' })
  const signedIn = await request('POST', '/api/auth/login', { body: { email: email.toLowerCase(), password } })
  assert.notEqual(account.token, signedIn.token)
  assert.deepEqual(await request('GET', '/api/profile', { token: signedIn.token }), profile)
  const updated = await request('PATCH', '/api/profile', { token: account.token, body: { budget: 420, allergens: [' Dairy ', 'dairy'] } })
  assert.deepEqual(updated, { ...profile, budget: 420, allergens: ['dairy'] })
  const moved = await request('PATCH', '/api/profile', { token: account.token, body: { city: 'mumbai' } })
  assert.equal(moved.city, 'Mumbai')
  assert.equal(moved.location, null)
  await request('PATCH', '/api/profile', { token: account.token, body: { user_id: randomUUID() }, status: 400, code: 'invalid_input' })
  await request('POST', '/api/eval/token', { body: { ...vegProfile, diet: 'egg' }, status: 400, code: 'invalid_input' })
  await db.query(
    "UPDATE bearer_credentials SET expires_at = clock_timestamp() - interval '1 second' WHERE token_digest = $1",
    [createHash('sha256').update(signedIn.token).digest()],
  )
  await request('GET', '/api/profile', { token: signedIn.token, status: 401, code: 'invalid_token' })
  console.log('Signup, login, profile changes, bearer expiry, and invalid input passed.')
}

async function fixtures() {
  const { rows } = await db.query(
    `SELECT d.*, r.lat, r.lng, r.cuisine, r.is_open FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = 'Pune' ORDER BY d.id`,
  )
  const dish = (predicate) => {
    const result = rows.find((row) => row.is_open && predicate(row))
    assert(result, 'Expected an open restaurant fixture in Pune')
    return result
  }
  // Dishes that share a cart come from one restaurant.
  const plain = (row) => row.veg_type === 'veg' && row.jain_friendly && !row.allergens.length
  const regular = (row) => row.veg_type === 'veg' && !row.jain_friendly
  const veg = dish((row) => plain(row) && rows.some((other) => regular(other) && other.restaurant_id === row.restaurant_id))
  const egg = dish((row) => row.veg_type === 'egg')
  return {
    veg,
    regularVeg: dish((row) => regular(row) && row.restaurant_id === veg.restaurant_id),
    egg,
    eggSide: dish((row) => row.veg_type === 'veg' && row.restaurant_id === egg.restaurant_id),
    meat: dish((row) => row.veg_type === 'nonveg'),
    allergen: dish((row) => row.allergens.includes('peanut')),
    elsewhere: dish((row) => row.veg_type === 'veg' && row.jain_friendly && row.restaurant_id !== veg.restaurant_id),
  }
}

async function verifySearch(user, fixture) {
  const result = await request('GET', '/api/search', { token: user })
  assert(result.length)
  assert(result.every((restaurant) => restaurant.city === 'Pune' && restaurant.dishes.every((dish) => dish.price <= 500)))

  const profile = {
    ...vegProfile, budget: 0, allergens: ['peanut'],
    location: { lat: fixture.lat, lng: fixture.lng },
  }
  const token = await evalUser(profile)
  assert.deepEqual(await request('GET', '/api/search', { token }), [])
  const query = new URLSearchParams({
    cuisine: fixture.cuisine.toLowerCase(), diet: 'jain', max_price: String(fixture.price),
    min_rating: String(fixture.rating), max_eta: String(fixture.prep_minutes),
  })
  const matched = await request('GET', '/api/search?' + query, { token })
  assert(matched.some((restaurant) => restaurant.dishes.some((dish) =>
    dish.id === fixture.id && dish.eta_minutes === dish.prep_minutes)))
  for (const restaurant of matched) {
    assert.equal(restaurant.cuisine, fixture.cuisine)
    assert(restaurant.dishes.length)
    for (const dish of restaurant.dishes) {
      assert.equal(dish.veg_type, 'veg')
      assert(dish.jain_friendly && !dish.allergens.includes('peanut'))
      assert(dish.price <= fixture.price && dish.rating >= fixture.rating && dish.eta_minutes <= fixture.prep_minutes)
    }
  }
  const regional = result.flatMap((restaurant) => restaurant.dishes)
  assert(regional.some((dish) => dish.eta_minutes > dish.prep_minutes))
  assert.deepEqual(await request('GET', '/api/search?max_eta=0', { token }), [])
  await request('GET', '/api/search?max_price=5&max_price=9', { token, status: 400, code: 'invalid_input' })
  console.log('Combined same-dish search, budget default, explicit coordinates and city ETA passed.')
}

async function verifyOrderBudget(f) {
  const token = await evalUser()
  const budget = (value, options = {}) =>
    request('PUT', '/api/cart/budget', { token, body: { order_budget: value }, ...options })
  const rejected = { status: 409, code: 'order_budget_exceeded' }
  try {
    await setPrice(f.veg, 180)
    await setPrice(f.regularVeg, 121)
    await budget(300)
    await add(token, f.veg)
    await setQuantity(token, f.veg, 2, rejected)
    await add(token, f.regularVeg, 1, rejected)
    assert.equal((await cart(token)).total, 180)
    await budget(179, rejected)
    assert.equal((await cart(token)).order_budget, 300)
    const old = await preview(token)
    await budget(180)
    await place(token, old.confirmation_id, 409, 'confirmation_stale')
    const exact = await preview(token)
    await setPrice(f.veg, 181)
    await preview(token, 409, 'order_budget_exceeded')
    await place(token, exact.confirmation_id, 409, 'order_budget_exceeded')
    await setPrice(f.veg, 180)
    await place(token, exact.confirmation_id)
    assert.deepEqual(await cart(token), emptyCart)
    await budget(0)
    await add(token, f.veg, 1, rejected)
    await budget(null)
    await add(token, f.veg)
  } finally {
    await setPrice(f.veg, f.veg.price)
    await setPrice(f.regularVeg, f.regularVeg.price)
  }
  console.log('Whole-order budget, rollback, stale previews, repricing and reset passed.')
}

async function verifyCart(user, other, f) {
  assert.deepEqual(await cart(other), emptyCart)
  await Promise.all([add(user, f.veg), add(user, f.veg)])
  const before = await cart(user)
  assert.equal(before.items[0].quantity, 2)
  assert.equal(before.total, f.veg.price * 2)
  assert.deepEqual(await cart(other), emptyCart)
  await setQuantity(other, f.veg, 2, { status: 404, code: 'cart_item_not_found' })
  for (const dish of [f.egg, f.meat]) {
    await add(user, dish, 1, { status: 409, code: 'diet_conflict' })
  }
  await add(user, { id: 'R001' }, 1, { status: 400, code: 'invalid_input' })
  await add(user, { id: 'D9999' }, 1, { status: 404, code: 'dish_not_found' })
  await add(user, f.veg, 0, { status: 400, code: 'invalid_input' })
  await setQuantity(user, f.veg, 2.5, { status: 400, code: 'invalid_input' })
  assert.deepEqual(await cart(user), before)

  const egg = await evalUser({ ...vegProfile, diet: 'eggetarian' })
  await add(egg, f.eggSide)
  await add(egg, f.egg)
  await add(egg, f.meat, 1, { status: 409, code: 'diet_conflict' })
  assert.equal((await cart(egg)).items.length, 2)

  const jain = await evalUser({ ...vegProfile, diet: 'jain' })
  await add(jain, f.veg)
  await add(jain, f.regularVeg, 1, { status: 409, code: 'diet_conflict' })
  await add(jain, f.egg, 1, { status: 409, code: 'diet_conflict' })
  assert.equal((await cart(jain)).items.length, 1)

  const nonveg = await evalUser({ ...vegProfile, diet: 'nonveg', allergens: ['peanut', 'egg'] })
  await add(nonveg, f.veg)
  await add(nonveg, f.egg, 1, { status: 409, code: 'allergen_conflict' })
  await add(nonveg, f.allergen, 1, { status: 409, code: 'allergen_conflict' })
  assert.equal((await cart(nonveg)).items.length, 1)
  const unrestricted = await evalUser({ ...vegProfile, diet: 'nonveg' })
  await add(unrestricted, f.meat)

  assert.equal((await setQuantity(user, f.veg, 1)).items[0].quantity, 1)
  assert.deepEqual(await remove(other, f.veg), emptyCart)
  assert.equal((await cart(user)).items[0].quantity, 1)
  console.log('Isolated carts, concurrent adds, all four diets, allergen conflicts, quantities and rollback passed.')
}

async function verifyOneRestaurant(f) {
  const token = await evalUser({ ...vegProfile, budget: undefined })
  const start = await add(token, f.veg, 2)
  await add(token, f.elsewhere, 1, { status: 409, code: 'different_restaurant' })
  assert.deepEqual(await cart(token), start)

  const swap = (dish, options) => request('POST', '/api/cart/items', { token, body: { dish_id: dish.id, quantity: 1, replace: true }, ...options })
  await swap(f.meat, { status: 409, code: 'diet_conflict' })
  assert.deepEqual(await cart(token), start)
  assert.deepEqual((await swap(f.elsewhere)).items.map(({ dish_id, quantity }) => [dish_id, quantity]), [[f.elsewhere.id, 1]])
  assert.equal((await swap(f.elsewhere)).items[0].quantity, 2)

  // A cart from before this rule can be read and repaired, but not ordered.
  await db.query('INSERT INTO cart_items (user_id, dish_id, quantity) SELECT user_id, $1, 1 FROM cart_items WHERE dish_id = $2', [f.veg.id, f.elsewhere.id])
  assert.equal((await cart(token)).items.length, 2)
  await preview(token, 409, 'different_restaurant')
  await remove(token, f.veg)
  await preview(token)
  console.log('One cart holds one restaurant, and starting a new cart is all or nothing.')
}

async function verifyConfirmations(user, other, f) {
  await preview(other, 409, 'cart_empty')
  await place(user, undefined, 400, 'invalid_input')
  await place(user, randomUUID(), 404, 'confirmation_not_found')
  const stale = await preview(user)
  await place(other, stale.confirmation_id, 404, 'confirmation_not_found')
  await setQuantity(user, f.veg, 2)
  await setQuantity(user, f.veg, 1)
  await place(user, stale.confirmation_id, 409, 'confirmation_stale')

  const expired = await preview(user)
  await db.query(
    "UPDATE checkout_previews SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1",
    [expired.confirmation_id],
  )
  await place(user, expired.confirmation_id, 409, 'confirmation_expired')

  const changedPrice = await preview(user)
  await setPrice(f.veg, f.veg.price + 1)
  await place(user, changedPrice.confirmation_id, 409, 'confirmation_stale')
  await setPrice(f.veg, f.veg.price)

  const closed = await preview(user)
  await db.query('UPDATE restaurants SET is_open = false WHERE id = $1', [f.veg.restaurant_id])
  await place(user, closed.confirmation_id, 409, 'restaurant_closed')
  await preview(user, 409, 'restaurant_closed')
  await db.query('UPDATE restaurants SET is_open = true WHERE id = $1', [f.veg.restaurant_id])

  const changedProfile = await preview(user)
  await request('PATCH', '/api/profile', { token: user, body: { budget: 900 } })
  await place(user, changedProfile.confirmation_id, 409, 'confirmation_stale')
  const rechecked = await preview(user)
  await db.query(
    `UPDATE profiles SET diet = 'jain' WHERE user_id = (
       SELECT user_id FROM checkout_previews WHERE id = $1
     )`,
    [rechecked.confirmation_id],
  )
  await db.query('UPDATE dishes SET jain_friendly = false WHERE id = $1', [f.veg.id])
  await place(user, rechecked.confirmation_id, 409, 'diet_conflict')
  await db.query('UPDATE dishes SET jain_friendly = true WHERE id = $1', [f.veg.id])
  assert.equal((await cart(user)).items[0].quantity, 1)
  console.log('Missing, cross-user, stale and expired confirmations, repricing, profile rechecks and closure passed.')
}

async function verifyOrderFlow(user, other, f) {
  await setPrice(f.veg, 2001)
  const high = await preview(user)
  assert.equal(high.total, 2001)
  assert.equal(high.requires_additional_approval, true)
  await place(user, high.confirmation_id, 409, 'additional_approval_required')
  await approve(user, high.confirmation_id, false, 400, 'approval_required')
  await approve(other, high.confirmation_id, true, 404, 'confirmation_not_found')
  const competing = await preview(user)
  for (const quote of [high, competing]) await approve(user, quote.confirmation_id, true)

  await db.query('ALTER TABLE order_items ADD CONSTRAINT phase2_reject_items CHECK (false) NOT VALID')
  await place(user, high.confirmation_id, 500, 'commerce_unavailable')
  const { rows: [rollback] } = await db.query(
    'SELECT consumed_at, (SELECT count(*)::int FROM orders WHERE confirmation_id = $1) AS orders FROM checkout_previews WHERE id = $1',
    [high.confirmation_id],
  )
  assert.deepEqual(rollback, { consumed_at: null, orders: 0 })
  assert.equal((await cart(user)).total, 2001)
  await db.query('ALTER TABLE order_items DROP CONSTRAINT phase2_reject_items')

  const attempts = [high, high, competing].map(async ({ confirmation_id }) => {
    const response = await fetch(base + '/api/orders', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + user, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation_id }),
      signal: AbortSignal.timeout(10_000),
    })
    return { status: response.status, body: await response.json() }
  })
  const results = await Promise.all(attempts)
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 409, 409])
  assert(results.filter((result) => result.status === 409)
    .every((result) => ['confirmation_used', 'confirmation_stale'].includes(result.body.code)))
  const highOrder = results.find((result) => result.status === 201).body
  const { rows: [{ count }] } = await db.query(
    'SELECT count(*)::int AS count FROM orders WHERE confirmation_id IN ($1, $2)',
    [high.confirmation_id, competing.confirmation_id],
  )
  assert.equal(count, 1)
  assert.deepEqual(await cart(user), { ...emptyCart, profile_budget: 900 })
  assert.deepEqual(await cart(other), emptyCart)
  const used = (await db.query('SELECT confirmation_id FROM orders WHERE id = $1', [highOrder.id])).rows[0]
  await place(user, used.confirmation_id, 409, 'confirmation_used')
  await track(other, highOrder.id, 404, 'order_not_found')
  await cancel(other, highOrder.id, 404, 'order_not_found')
  const cancelled = await cancel(user, highOrder.id)
  assert.equal(cancelled.status, 'CANCELLED')
  assert(cancelled.cancelled_at)
  assert.deepEqual(await cancel(user, highOrder.id), cancelled)

  await setPrice(f.veg, 2000)
  await add(other, f.veg)
  const low = await preview(other)
  assert.equal(low.total, 2000)
  assert.equal(low.requires_additional_approval, false)
  await approve(other, low.confirmation_id, true, 409, 'approval_not_required')
  const order = await place(other, low.confirmation_id)
  assert.equal(order.status, 'PLACED')
  assert.equal(order.total, 2000)
  await setPrice(f.veg, f.veg.price)
  const states = ['PLACED']
  const limit = Date.now() + 16_000
  while (Date.now() < limit && states.at(-1) !== 'DELIVERED') {
    await delay(200)
    const current = await track(other, order.id)
    assert.deepEqual(current.items, order.items)
    assert.equal(current.total, 2000)
    if (current.status !== states.at(-1)) {
      states.push(current.status)
      if (current.status === 'OUT_FOR_DELIVERY') await cancel(other, order.id, 409, 'cancellation_closed')
    }
  }
  assert.deepEqual(states, ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'])
  assert.deepEqual(await track(user, highOrder.id), cancelled)
  console.log('Both approval thresholds, checkout rollback, single-order concurrency, snapshots, owner isolation, delivery and cancellation passed.')
}

// The server shares this name with the test's own connection, which stays open.
const serverConnections = "application_name = current_setting('application_name') AND pid <> pg_backend_pid()"
const waitUntil = async (condition) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await condition()) return
    await delay(50)
  }
  assert.fail('Timed out waiting for the server.')
}
const blocked = `${serverConnections} AND wait_event_type = 'Lock'`
const terminate = async (which) =>
  (await db.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE ${which}`)).rowCount

// Holds a lock so that one cart request stays inside its transaction until the test decides what happens.
async function blockedCart(token) {
  await db.query('BEGIN')
  await db.query('SELECT 1 FROM profiles FOR UPDATE')
  const response = fetch(base + '/api/cart', { headers: { Authorization: 'Bearer ' + token } })
  await waitUntil(async () => (await db.query(`SELECT 1 FROM pg_stat_activity WHERE ${blocked}`)).rowCount)
  return { response }
}

async function verifyLostConnections(token) {
  assert.deepEqual(await request('GET', '/healthz'), { ok: true })
  const before = await cart(token)
  assert(await terminate(serverConnections) > 0)
  await delay(300)
  assert.deepEqual(await cart(token), before)

  const { response } = await blockedCart(token)
  assert.equal(await terminate(blocked), 1)
  assert.equal((await response).status, 500)
  await db.query('ROLLBACK')
  assert.deepEqual(await cart(token), before)
  console.log('The server survived dropped idle connections and one lost inside a transaction.')
}

// The test server trusts one proxy, so the last forwarded address is the visitor.
async function verifyLimits() {
  const from = async (address, path, body) => {
    const response = await fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address }, body: JSON.stringify(body),
    })
    return { status: response.status, wait: Number(response.headers.get('retry-after')), ...await response.json() }
  }
  const statuses = (results) => results.map(({ status }) => status).sort()
  const times = (count, run) => Promise.all(Array.from({ length: count }, (_, index) => run(index)))
  const email = 'limited@example.test'
  const signup = (address, index) => from(address, '/api/auth/signup', { email: `${index}${email}`, password, profile: vegProfile })
  const login = (address, name, secret = 'wrong') => from(address, '/api/auth/login', { email: name, password: secret })

  assert.deepEqual(statuses(await times(11, (index) => signup('10.0.0.1', index))), [...Array(10).fill(201), 429])
  assert.equal((await signup('10.0.0.2', 'other')).status, 201)

  const other = 'other' + email
  // A different first address is what a visitor can forge. It must not give them a new allowance.
  const guesses = await times(12, (index) => login(`192.0.2.${index}, 10.0.0.1`, other))
  assert.deepEqual(statuses(guesses), [...Array(10).fill(401), 429, 429])
  const blocked = await login('10.0.0.1', other, password)
  assert.equal(blocked.status, 429)
  assert.equal(blocked.code, 'too_many_requests')
  assert(blocked.wait > 800 && blocked.wait <= 900)
  assert.match(blocked.error, /^Too many failed logins\. Try again in 15 minutes\.$/)
  assert.equal((await login('10.0.0.2', other, password)).status, 200)
  for (let round = 0; round < 2; round++) {
    await times(9, () => login('10.0.0.3', other))
    assert.equal((await login('10.0.0.3', other, password)).status, 200)
  }

  const tokens = await times(61, () => from('10.0.0.1', '/api/eval/token', vegProfile))
  assert.deepEqual(statuses(tokens), [...Array(60).fill(200), 429])
  await evalUser()
  console.log('Signups, failed logins and evaluation tokens are limited per visitor, and forged addresses do not help.')
}

async function verifyShutdown(token) {
  // Windows ends the process at once instead of delivering SIGTERM.
  if (process.platform === 'win32') return console.log('Clean shutdown was not checked on Windows.')
  const { response } = await blockedCart(token)
  const exit = stopServer()
  await waitUntil(async () => (await fetch(base + '/healthz')).status === 503)
  await db.query('ROLLBACK')
  assert.equal((await response).status, 200)
  assert.deepEqual(await exit, [0, null])
  console.log('SIGTERM refused new requests, finished the open one and exited cleanly.')
}

await withCommerceTestServer(async (fixture) => {
  base = fixture.base
  db = fixture.db
  stopServer = fixture.stop
  await verifyCatalogue()
  await verifyAccounts()

  const first = await evalUser()
  const second = await evalUser()
  assert.notEqual(first, second)
  assert.deepEqual(await request('GET', '/api/profile', { token: first }), await request('GET', '/api/profile', { token: second }))
  const f = await fixtures()
  await verifyGroupAndStream(f, second)
  await verifyOrderBudget(f)
  await verifySearch(first, f.veg)
  await verifyCart(first, second, f)
  await verifyOneRestaurant(f)
  await verifyConfirmations(first, second, f)
  await verifyOrderFlow(first, second, f)
  await verifyLostConnections(first)
  await verifyLimits()
  await verifyShutdown(first)
}, { TRUST_PROXY_HOPS: '1' })
