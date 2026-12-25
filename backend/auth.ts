import { createHash, randomBytes } from 'node:crypto'
import { argon2id, hash, verify } from 'argon2'
import type { RequestHandler } from 'express'
import type { PoolClient } from 'pg'
import { pool } from './db'
import { ApiError, badInput, record } from './http'
import { failedLogins, signups } from './limits'
import { insertProfile, parseProfile, type Profile } from './profiles'
import { transaction } from './transaction'

const passwordOptions = { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const
let dummyHash: Promise<string> | undefined

function parseEmail(value: unknown): string {
  if (typeof value !== 'string') badInput('Provide a valid email address.')
  const email = value.trim().toLowerCase()
  if (email.length > 254 || !/^[^\s@\x00-\x1f]+@[^\s@\x00-\x1f]+\.[^\s@\x00-\x1f]+$/.test(email)) {
    badInput('Provide a valid email address.')
  }
  return email
}

function parsePassword(value: unknown, min: number): string {
  if (typeof value !== 'string' || value.length < min || value.length > 128) {
    badInput(`Password must be between ${min} and 128 characters.`)
  }
  return value
}

function digestToken(token: string): Buffer {
  return createHash('sha256').update(token).digest()
}

async function issueToken(client: PoolClient, userId: string): Promise<{ token: string }> {
  const token = randomBytes(32).toString('base64url')
  await client.query('INSERT INTO bearer_credentials (token_digest, user_id) VALUES ($1, $2)', [digestToken(token), userId])
  return { token }
}

export async function createAccount(profile: Profile, login?: { email: string; passwordHash: string }) {
  return transaction(async (client) => {
    const { rows: [user] } = await client.query<{ id: string }>(
      `INSERT INTO accounts (email, password_hash) VALUES ($1, $2)
       ON CONFLICT (email) DO NOTHING RETURNING id`,
      [login?.email ?? null, login?.passwordHash ?? null],
    )
    if (!user) throw new ApiError(409, 'account_exists', 'An account already exists for this email address.')
    await insertProfile(client, user.id, profile)
    return issueToken(client, user.id)
  })
}

export async function signup(value: unknown, ip: string) {
  const input = record(value, ['email', 'password', 'profile'])
  const email = parseEmail(input.email)
  const password = parsePassword(input.password, 15)
  const profile = parseProfile(input.profile)
  signups.take(ip)
  return createAccount(profile, { email, passwordHash: await hash(password, passwordOptions) })
}

export async function login(value: unknown, ip: string) {
  const input = record(value, ['email', 'password'])
  const email = parseEmail(input.email)
  const password = parsePassword(input.password, 1)
  const { rows: [user] } = await pool.query<{ id: string; password_hash: string }>(
    'SELECT id, password_hash FROM accounts WHERE email = $1',
    [email],
  )
  // Counted before the slow password check, so parallel guesses cannot slip past the limit.
  const attempt = `${ip} ${email}`
  failedLogins.take(attempt)
  const passwordHash = user?.password_hash ?? await (dummyHash ??= hash(randomBytes(32), passwordOptions))
  const valid = await verify(passwordHash, password)
  if (!user || !valid) throw new ApiError(401, 'invalid_credentials', 'Email or password is incorrect.')
  failedLogins.clear(attempt)
  return transaction((client) => issueToken(client, user.id))
}

export async function authenticateBearer(header: string | undefined): Promise<string> {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header ?? '')?.[1]
  if (token) {
    const { rows: [credential] } = await pool.query<{ user_id: string }>(
      'SELECT user_id FROM bearer_credentials WHERE token_digest = $1 AND expires_at > clock_timestamp()',
      [digestToken(token)],
    )
    if (credential) return credential.user_id
  }
  throw new ApiError(401, 'invalid_token', 'A valid bearer token is required.')
}

export const requireUser: RequestHandler = async (req, res, next) => {
  res.locals.userId = await authenticateBearer(req.get('authorization'))
  next()
}
