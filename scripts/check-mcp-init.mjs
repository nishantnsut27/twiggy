import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const base = process.argv[2] ?? 'http://127.0.0.1:3000'
const response = await fetch(new URL('/api/eval/token', base), {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ city: 'Pune', diet: 'veg', allergens: [] }),
})
assert.equal(response.status, 200)
const { token } = await response.json()
const url = new URL('/mcp', base)
assert.equal((await fetch(url, { method: 'POST' })).status, 401)
const client = new Client({ name: 'twiggy-initialization-check', version: '1.0.0' })
try {
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: 'Bearer ' + token } } }))
  assert.equal(client.getServerVersion()?.name, 'twiggy-genie')
  await client.ping()
  console.log('Authenticated MCP initialize and ping passed. Unauthenticated POST returned 401.')
} finally {
  await client.close()
}
