import type { PoolClient } from 'pg'
import { logLostConnection, pool } from './db'

export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let discard = false
  // The pool only listens to idle connections, so a borrowed one needs its own listener.
  client.on('error', logLostConnection)
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      discard = true
    }
    throw error
  } finally {
    client.off('error', logLostConnection)
    client.release(discard)
  }
}
