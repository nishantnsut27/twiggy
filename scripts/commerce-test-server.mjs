import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import pg from 'pg'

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

  const childOptions = { env, encoding: 'utf8', timeout: 30_000 }
  let server
  let serverExit
  let serverOutput = ''
  let serverLog = ''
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
    server.stderr.on('data', (chunk) => { serverOutput += chunk; serverLog += chunk })
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Server startup timed out. ' + serverOutput)), 15_000)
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
    script('backend/seed.ts')
    script('backend/seed.ts')
    assert.match(script('backend/migrate.ts'), /Applied migrations:/)
    assert.match(script('backend/migrate.ts'), /up to date/)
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
