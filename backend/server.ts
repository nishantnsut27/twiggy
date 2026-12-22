import express from 'express'
import { resolve } from 'node:path'
import { pool } from './db'
import { commerceApi } from './commerce-api'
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
  const id = req.params.id
  if (!(await pool.query('SELECT 1 FROM restaurants WHERE id = $1', [id])).rowCount) {
    res.status(404).json({ error: 'Restaurant not found.' })
    return
  }
  const menu = await pool.query(
    'SELECT * FROM dishes WHERE restaurant_id = $1 AND ($2::text IS NULL OR veg_type = $2) ORDER BY id',
    [id, diet ?? null])
  res.json(menu.rows)
})
app.use('/api', commerceApi)
app.use('/mcp', mcp)
app.use(express.static(resolve('dist')))
app.use(((error, _req, res, _next) => {
  console.error(error.message)
  res.status(500).json({ error: 'Catalogue temporarily unavailable.' })
}) as express.ErrorRequestHandler)
const port = Number(process.env.PORT || 3000)
const server = app.listen(port, () => {
  const address = server.address()
  console.log('Twiggy catalogue on port', typeof address === 'object' && address ? address.port : port)
})
