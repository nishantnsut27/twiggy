import { Router } from 'express'
import { createAccount } from './auth'
import { evalTokens } from './limits'
import { parseProfile } from './profiles'

export const evalRoutes = Router()

evalRoutes.post('/eval/token', async (req, res) => {
  const profile = parseProfile(req.body)
  evalTokens.take(req.ip!)
  res.json(await createAccount(profile))
})
