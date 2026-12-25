import pg from 'pg'

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in .env before starting.')
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

export function logLostConnection(error: Error & { code?: string }) {
  console.error('Database connection lost:', error.code ?? error.name)
}
// Without a listener, one dropped idle connection would stop the whole server. The pool replaces it on the next query.
pool.on('error', logLostConnection)
