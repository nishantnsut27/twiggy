import { Router } from 'express'
import { login, requireUser, signup } from './auth'
import { getProfile, updateProfile } from './profiles'

export const accountRoutes = Router()

accountRoutes.post('/auth/signup', async (req, res) => {
  res.status(201).json(await signup(req.body, req.ip!))
})

accountRoutes.post('/auth/login', async (req, res) => {
  res.json(await login(req.body, req.ip!))
})

accountRoutes.get('/profile', requireUser, async (_req, res) => {
  res.json(await getProfile(res.locals.userId))
})

accountRoutes.patch('/profile', requireUser, async (req, res) => {
  res.json(await updateProfile(res.locals.userId, req.body))
})
