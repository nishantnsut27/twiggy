import { Router } from 'express'
import { createAccount } from './auth'
import { parseProfile } from './profiles'

export const evalRoutes = Router()

evalRoutes.post('/eval/token', async (req, res) => {
  res.json(await createAccount(parseProfile(req.body)))
})
