import express from 'express'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { authenticateBearer } from '../auth'
import { ApiError } from '../http'
import { createMcpServer } from './server'

export const mcp = express.Router()

mcp.all('/', async (req, res, next) => {
  try {
    const userId = await authenticateBearer(req.get('authorization'))
    // Browser origins are outside this bearer-authenticated, server-to-server endpoint.
    if (req.get('origin')) {
      res.status(403).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Origin not allowed.' }, id: null })
      return
    }
    if (req.method !== 'POST') {
      res.set('Allow', 'POST').status(405).json({
        jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null,
      })
      return
    }
    res.locals.userId = userId
    next()
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      res.set('WWW-Authenticate', 'Bearer').status(401).json({
        jsonrpc: '2.0', error: { code: -32000, message: error.message }, id: null,
      })
      return
    }
    next(error)
  }
})

mcp.post('/', express.json(), async (req, res) => {
  const server = createMcpServer(res.locals.userId)
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.once('close', () => { void server.close().catch(console.error) })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
})

mcp.use(((error, _req, res, next) => {
  if (res.headersSent) return next(error)
  const status = error.status === 413 ? 413 : error.status === 400 ? 400 : 500
  if (status === 500) console.error(error)
  const message = status === 413 ? 'Request body too large.' : status === 400 ? 'Invalid JSON.' : 'Internal server error.'
  res.status(status).json({ jsonrpc: '2.0', error: { code: status === 400 ? -32700 : -32603, message }, id: null })
}) as express.ErrorRequestHandler)
