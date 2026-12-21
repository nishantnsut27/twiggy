import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

async function loadRecords(name, expectedCount) {
  const file = new URL(`../data/${name}.json`, import.meta.url)
  const records = JSON.parse(await readFile(file, 'utf8'))

  assert(Array.isArray(records), `${name} must be a JSON array`)
  assert.equal(records.length, expectedCount, `Unexpected ${name} count`)
  assert(
    records.every((record) => record?.id !== undefined && record.id !== null && record.id !== ''),
    `${name} contains a record without an ID`,
  )
  assert.equal(new Set(records.map((record) => record.id)).size, records.length, `Duplicate ${name} ID`)

  return records
}

const [restaurants, dishes, intents] = await Promise.all([
  loadRecords('restaurants', 120),
  loadRecords('dishes', 3000),
  loadRecords('intents', 40),
])

const restaurantIds = new Set(restaurants.map((restaurant) => restaurant.id))
for (const dish of dishes) {
  assert(restaurantIds.has(dish.restaurant_id), `Dish ${dish.id} references an unknown restaurant`)
}

console.log(`Dataset valid: ${restaurants.length} restaurants, ${dishes.length} dishes, ${intents.length} intents.`)
