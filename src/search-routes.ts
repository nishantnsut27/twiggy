import { Router } from 'express'
import { requireUser } from './auth'
import { searchFilters, searchRestaurants } from './search'

export const searchRoutes = Router()

searchRoutes.get('/search', requireUser, async (req, res) => {
  res.json(await searchRestaurants(res.locals.userId, searchFilters(req.query)))
})
