import pg from 'pg'

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in .env before starting.')
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
