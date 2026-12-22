import { readdir, readFile } from 'node:fs/promises'
import { pool } from './db'
import { transaction } from './transaction'

try {
  const directory = new URL('./migrations/', import.meta.url)
  const migrations = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort()
  const applied = await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('twiggy.commerce.migrations'))")
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`)
    const { rows } = await client.query<{ name: string }>('SELECT name FROM schema_migrations')
    const existing = new Set(rows.map(({ name }) => name))
    const pending = migrations.filter((name) => !existing.has(name))

    for (const name of pending) {
      await client.query(await readFile(new URL(name, directory), 'utf8'))
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
    }
    return pending
  })

  console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'Schema migrations are up to date.')
} finally {
  await pool.end()
}
