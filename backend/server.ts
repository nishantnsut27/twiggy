import express from 'express'
import { resolve } from 'node:path'
import { pool } from './db'
import { commerceApi } from './commerce-api'
import { getMenu } from './menu'
import { ApiError } from './http'
import { mcp } from './mcp/transport'

const app = express()
app.get('/api/restaurants', async (req, res) => {
  const city = req.query.city
  if (city !== undefined && typeof city !== 'string') {
    res.status(400).json({ error: 'Expected one city.' })
    return
  }
  const result = await pool.query(
    'SELECT * FROM restaurants WHERE ($1::text IS NULL OR lower(city) = lower($1)) ORDER BY id',
    [city ?? null])
  res.json(result.rows)
})
app.get('/api/restaurants/:id/menu', async (req, res) => {
  const diet = req.query.veg_type
  if (diet !== undefined && (typeof diet !== 'string' || !['veg','egg','nonveg'].includes(diet))) {
    res.status(400).json({ error: 'Expected veg, egg or nonveg.' })
    return
  }
  try {
    res.json(await getMenu(req.params.id, diet))
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    res.status(error.status).json({ error: error.message })
  }
})
app.use('/api', commerceApi)
app.use('/api', (_req, res) => {
  res.status(404).json({ code: 'not_found', error: 'Not found.' })
})
app.use('/mcp', mcp)
app.use(express.static(resolve('dist')))
// Page addresses belong to the React app. Anything that names a file, or sits under /mcp, stays a 404.
app.get('/{*page}', (req, res, next) => {
  if (/^\/(?:mcp|assets)(?:\/|$)/i.test(req.path) || /\.[^/]*$/.test(req.path)) return next()
  res.sendFile(resolve('dist/index.html'), { cacheControl: false, headers: { 'Cache-Control': 'no-cache' } })
})
app.use(((error, _req, res, _next) => {
  console.error(error.message)
  res.status(500).json({ error: 'Catalogue temporarily unavailable.' })
}) as express.ErrorRequestHandler)
const port = Number(process.env.PORT || 3000)
const server = app.listen(port, () => {
  const address = server.address()
  console.log('Twiggy catalogue on port', typeof address === 'object' && address ? address.port : port)
})
