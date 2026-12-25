import express, { type ErrorRequestHandler } from 'express'
import { accountRoutes } from './account-routes'
import { cartRoutes } from './cart-routes'
import { checkoutRoutes } from './checkout-routes'
import { evalRoutes } from './eval-routes'
import { genieRoutes } from './genie/routes'
import { ApiError } from './http'
import { orderRoutes } from './order-routes'
import { searchRoutes } from './search-routes'

export const commerceApi = express.Router()

commerceApi.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
commerceApi.use(express.json({ limit: '16kb' }))
commerceApi.use(accountRoutes, evalRoutes, searchRoutes, cartRoutes, checkoutRoutes, orderRoutes, genieRoutes)

const handleError: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof ApiError) {
    if (error.code === 'invalid_token') res.set('WWW-Authenticate', 'Bearer')
    if (error.retryAfter !== undefined) {
      res.set('Retry-After', String(error.retryAfter))
      // The number of forwarded addresses shows whether TRUST_PROXY_HOPS matches the host.
      const forwarded = req.get('x-forwarded-for')?.split(',').length ?? 0
      console.warn(`Limit reached on ${req.method} ${req.path}. Forwarded addresses: ${forwarded}.`)
    }
    res.status(error.status).json({ code: error.code, error: error.message })
    return
  }
  if ([400, 413, 415].includes(error?.status)) {
    res.status(error.status).json({ code: 'invalid_body', error: 'Could not read the JSON body.' })
    return
  }
  console.error('Commerce request failed:', error?.code ?? error?.name ?? 'unknown error')
  res.status(500).json({ code: 'commerce_unavailable', error: 'Commerce temporarily unavailable.' })
}
commerceApi.use(handleError)
