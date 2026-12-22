import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const text = (value) => typeof value === 'string' && value.trim().length > 0
const boolean = (value) => typeof value === 'boolean'
const numberBetween = (min, max) =>
  (value) => Number.isFinite(value) && value >= min && value <= max
const integerBetween = (min, max) =>
  (value) => Number.isInteger(value) && value >= min && value <= max

const restaurantFields = {
  id: (value) => typeof value === 'string' && /^R\d{3}$/.test(value),
  name: text,
  city: text,
  cuisine: text,
  description: text,
  lat: numberBetween(-90, 90),
  lng: numberBetween(-180, 180),
  rating: numberBetween(0, 5),
  open_hours: text,
  is_open: boolean,
  price_band: integerBetween(1, 4),
}

const dishFields = {
  id: (value) => typeof value === 'string' && /^D\d{4}$/.test(value),
  restaurant_id: restaurantFields.id,
  name: text,
  veg_type: (value) => ['veg', 'egg', 'nonveg'].includes(value),
  jain_friendly: boolean,
  spice_level: integerBetween(0, 5),
  allergens: (value) => Array.isArray(value) && value.every(text),
  price: integerBetween(0, 2147483647),
  prep_minutes: integerBetween(0, 2147483647),
  rating: numberBetween(0, 5),
}

export async function loadRecords(name, expectedCount, fields = { id: Number.isSafeInteger }) {
  const file = new URL(`../data/${name}.json`, import.meta.url)
  const records = JSON.parse(await readFile(file, 'utf8'))

  assert(Array.isArray(records), `${name} must be a JSON array`)
  assert.equal(records.length, expectedCount, `Unexpected ${name} count`)

  const ids = new Set()
  for (const [index, record] of records.entries()) {
    const label = `${name} record ${index + 1}`
    assert(record && typeof record === 'object' && !Array.isArray(record), `${label} must be an object`)
    for (const [field, isValid] of Object.entries(fields)) {
      assert(Object.hasOwn(record, field) && isValid(record[field]), `${label} has invalid ${field}`)
    }
    assert(!ids.has(record.id), `Duplicate ${name} ID ${record.id}`)
    ids.add(record.id)
  }

  return records
}

export async function loadCatalogue() {
  const [restaurants, dishes] = await Promise.all([
    loadRecords('restaurants', 120, restaurantFields),
    loadRecords('dishes', 3000, dishFields),
  ])

  for (const [name, records, fields] of [
    ['restaurants', restaurants, restaurantFields],
    ['dishes', dishes, dishFields],
  ]) {
    for (const record of records) {
      const unexpectedField = Object.keys(record).find((field) => !Object.hasOwn(fields, field))
      assert.equal(unexpectedField, undefined, `${name} ${record.id} has unexpected field ${unexpectedField}`)
    }
  }

  const restaurantIds = new Set(restaurants.map((restaurant) => restaurant.id))
  for (const dish of dishes) {
    assert(restaurantIds.has(dish.restaurant_id), `Dish ${dish.id} references an unknown restaurant`)
  }

  return { restaurants, dishes }
}
