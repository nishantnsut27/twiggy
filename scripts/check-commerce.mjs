import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import pg from 'pg'

const config = process.env.COMMERCE_TEST_DATABASE_URL
assert(config, 'Set COMMERCE_TEST_DATABASE_URL to the PostgreSQL database used for verification.')
const schema = 'twiggy_check_' + randomBytes(8).toString('hex')
const connection = new URL(config)
connection.searchParams.set('options', '-c search_path=' + schema)
const connectionString = connection.toString()
const env = { ...process.env, DATABASE_URL: connectionString, PORT: '0' }
const root = new pg.Client({ connectionString: config })
const db = new pg.Client({ connectionString })

const password = 'twiggy-integration-password-29'
const vegProfile = { city: 'Pune', diet: 'veg', allergens: [], budget: 500 }
const childOptions = { env, encoding: 'utf8', timeout: 30_000 }
let base
let server
let serverExit
let serverOutput = ''
let schemaCreated = false
let dbConnected = false

function script(path) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', path], childOptions)
  assert.equal(result.status, 0, result.error?.message ?? result.stderr)
  return result.stdout
}

async function startServer() {
  server = spawn(process.execPath, ['--import', 'tsx', 'backend/server.ts'], { env })
  serverExit = once(server, 'exit')
  server.stderr.on('data', (chunk) => { serverOutput += chunk })
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server startup timed out. ' + serverOutput)), 15_000)
    let output = ''
    server.stdout.on('data', (chunk) => {
      output += chunk
      const port = /on port (\d+)/.exec(output)?.[1]
      if (port) {
        clearTimeout(timeout)
        resolve('http://127.0.0.1:' + port)
      }
    })
    server.once('exit', (code) => {
      clearTimeout(timeout)
      reject(new Error(`Server exited (${code}). ${serverOutput}`))
    })
    server.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
  })
}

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

async function verifyCatalogue() {
  const { rows: [counts] } = await db.query(
    `SELECT (SELECT count(*)::int FROM restaurants) AS restaurants,
       (SELECT count(*)::int FROM dishes) AS dishes,
       (SELECT count(*)::int FROM schema_migrations) AS migrations`,
  )
  assert.deepEqual(counts, { restaurants: 120, dishes: 3000, migrations: 3 })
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
  assert.match(await entry.text(), /Twiggy · Catalogue/)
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
  return {
    veg: dish((row) => row.veg_type === 'veg' && row.jain_friendly && !row.allergens.length),
    regularVeg: dish((row) => row.veg_type === 'veg' && !row.jain_friendly),
    egg: dish((row) => row.veg_type === 'egg'),
    meat: dish((row) => row.veg_type === 'nonveg'),
    allergen: dish((row) => row.allergens.includes('peanut')),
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
    assert.deepEqual(await cart(token), { items: [], total: 0 })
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
  const empty = { items: [], total: 0 }
  assert.deepEqual(await cart(other), empty)
  await Promise.all([add(user, f.veg), add(user, f.veg)])
  const before = await cart(user)
  assert.equal(before.items[0].quantity, 2)
  assert.equal(before.total, f.veg.price * 2)
  assert.deepEqual(await cart(other), empty)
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
  await add(egg, f.veg)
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
  assert.deepEqual(await remove(other, f.veg), empty)
  assert.equal((await cart(user)).items[0].quantity, 1)
  console.log('Isolated carts, concurrent adds, all four diets, allergen conflicts, quantities and rollback passed.')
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
  assert.deepEqual(await cart(user), { items: [], total: 0 })
  assert.deepEqual(await cart(other), { items: [], total: 0 })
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

await root.connect()
try {
  await root.query('CREATE SCHEMA ' + schema)
  schemaCreated = true
  await db.connect()
  dbConnected = true
  script('backend/seed.ts')
  script('backend/seed.ts')
  assert.match(script('backend/migrate.ts'), /Applied migrations:/)
  assert.match(script('backend/migrate.ts'), /up to date/)
  base = await startServer()
  await verifyCatalogue()
  await verifyAccounts()

  const first = await evalUser()
  const second = await evalUser()
  assert.notEqual(first, second)
  assert.deepEqual(await request('GET', '/api/profile', { token: first }), await request('GET', '/api/profile', { token: second }))
  const f = await fixtures()
  await verifyOrderBudget(f)
  await verifySearch(first, f.veg)
  await verifyCart(first, second, f)
  await verifyConfirmations(first, second, f)
  await verifyOrderFlow(first, second, f)
} catch (error) {
  if (serverOutput) console.error(serverOutput.trim())
  throw error
} finally {
  if (server && server.exitCode === null && server.signalCode === null) {
    server.kill()
    await serverExit
  }
  if (dbConnected) await db.end()
  if (schemaCreated) await root.query('DROP SCHEMA ' + schema + ' CASCADE')
  await root.end()
}
