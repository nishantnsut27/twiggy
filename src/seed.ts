import { readFile } from 'node:fs/promises'
import { loadCatalogue } from './catalogue-data.mjs'
import { pool } from './db'

const catalogue = await loadCatalogue()
const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
const client = await pool.connect()

try {
  await client.query('BEGIN')
  await client.query("SELECT pg_advisory_xact_lock(hashtext('twiggy.catalogue.seed'))")
  await client.query(schema)

  for (const table of ['restaurants', 'dishes'] as const) {
    await client.query(
      `INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(catalogue[table])],
    )
  }

  await client.query('COMMIT')
  console.log(`Catalogue seeded: ${catalogue.restaurants.length} restaurants and ${catalogue.dishes.length} dishes in the source.`)
} catch (error) {
  await client.query('ROLLBACK')
  throw error
} finally {
  client.release()
  await pool.end()
}
