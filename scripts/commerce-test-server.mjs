import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { promisify } from 'node:util'
import pg from 'pg'

const execute = promisify(execFile)

export async function withCommerceTestServer(run, extraEnv = {}) {
  const config = process.env.COMMERCE_TEST_DATABASE_URL
  assert(config, 'Set COMMERCE_TEST_DATABASE_URL to the PostgreSQL database used for verification.')
  const schema = 'twiggy_check_' + randomBytes(8).toString('hex')
  const connection = new URL(config)
  connection.searchParams.set('options', '-c search_path=' + schema)
  connection.searchParams.set('application_name', schema)
  const connectionString = connection.toString()
  const env = { ...process.env, ...extraEnv, DATABASE_URL: connectionString, PORT: '0' }
  const root = new pg.Client({ connectionString: config })
  const db = new pg.Client({ connectionString })

  const childOptions = { env, timeout: 60_000 }
  let server
  let serverExit
  let serverOutput = ''
  let serverLog = ''
  let schemaCreated = false
  let dbConnected = false

  // Two of these can run at once, so a slow script must not block the other server's start.
  async function script(path) {
    return (await execute(process.execPath, ['--import', 'tsx', path], childOptions)).stdout
  }

  async function startServer() {
    server = spawn(process.execPath, ['--import', 'tsx', 'backend/server.ts'], { env })
    serverExit = once(server, 'exit')
    server.stderr.on('data', (chunk) => { serverOutput += chunk; serverLog += chunk })
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Server startup timed out. ' + serverOutput)), 45_000)
      let output = ''
      server.stdout.on('data', (chunk) => {
        output += chunk
        serverLog += chunk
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

  await root.connect()
  try {
    await root.query('CREATE SCHEMA ' + schema)
    schemaCreated = true
    await db.connect()
    dbConnected = true
    await script('backend/seed.ts')
    await script('backend/seed.ts')
    assert.match(await script('backend/migrate.ts'), /Applied migrations:/)
    assert.match(await script('backend/migrate.ts'), /up to date/)
    const base = await startServer()
    await run({ base, db, log: () => serverLog, stop: () => { server.kill('SIGTERM'); return serverExit } })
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
}
