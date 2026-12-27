import { raw, Router } from 'express'
import { requireUser } from '../auth'
import { ApiError, badInput, record, uuid } from '../http'
import { createLimiter, customerMessages, networkMessages } from '../limits'
import { runTurn, type Confirmation } from './agent'
import { readConversation, resetConversation, startTurn } from './conversation'
import { createGroqModel, groqConfig } from './groq'
import { transcribe } from './transcribe'

const maxMessageLength = 1000
const heartbeat = 15_000

const config = groqConfig(process.env)
const model = config && createGroqModel(config)

export const genieRoutes = Router()

const userAudio = createLimiter(10, 60_000, 'Too many recordings.')
const networkAudio = createLimiter(120, 60 * 60_000, 'Too many recordings from this network.')
const readAudio = raw({ type: 'audio/*', limit: '2mb', inflate: false })

genieRoutes.post('/genie/transcribe', requireUser, (req, res, next) => {
  userAudio.take(res.locals.userId)
  networkAudio.take(req.ip!)
  readAudio(req, res, error => {
    if (error?.status === 413) return next(new ApiError(413, 'invalid_audio', 'Use a shorter recording, up to 2 MB.'))
    if (error) return next(new ApiError(400, 'invalid_audio', 'Could not read this recording. Please try again.'))
    next()
  })
}, async (req, res) => {
  if (!config) throw new ApiError(503, 'genie_unavailable', 'Voice transcription is unavailable.')
  const controller = new AbortController()
  res.once('close', () => { if (!res.writableFinished) controller.abort() })
  const type = req.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)])
  const text = await transcribe(config, req.body, type, req.query.lang, signal)
  res.json({ text })
})

genieRoutes.get('/genie/conversation', requireUser, async (_req, res) => {
  res.json({ available: Boolean(model), ...await readConversation(res.locals.userId) })
})

genieRoutes.delete('/genie/conversation', requireUser, async (_req, res) => {
  await resetConversation(res.locals.userId)
  res.json({ available: Boolean(model), ...await readConversation(res.locals.userId) })
})

function parseMessage(value: unknown) {
  const input = record(value, ['message', 'message_id', 'confirmation'])
  if (typeof input.message !== 'string' || !input.message.trim() || input.message.length > maxMessageLength || input.message.includes('\0')) {
    badInput(`Message must be 1 to ${maxMessageLength} characters.`)
  }
  let confirmation: Confirmation | undefined
  if (input.confirmation !== undefined) {
    const { id, stage } = record(input.confirmation, ['id', 'stage'])
    if (stage !== 'first' && stage !== 'second') badInput('Confirmation stage must be first or second.')
    confirmation = { id: uuid(id, 'Confirmation ID'), stage }
  }
  return { message: input.message.trim(), id: uuid(input.message_id, 'Message ID').toLowerCase(), confirmation }
}

genieRoutes.post('/genie/messages', requireUser, async (req, res) => {
  const { message, id, confirmation } = parseMessage(req.body)
  if (!model) throw new ApiError(503, 'genie_unavailable', 'Genie chat is not configured on this server.')
  const { userId } = res.locals
  customerMessages.take(userId)
  networkMessages.take(req.ip!)
  const disconnected = new AbortController()
  res.once('close', () => { if (!res.writableFinished) disconnected.abort() })
  const started = await startTurn(userId, id, message)

  res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' })
  res.flushHeaders()
  const emit = (event: string, data: unknown) => {
    if (!res.destroyed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  const keepAlive = setInterval(() => { if (!res.destroyed) res.write(': waiting\n\n') }, heartbeat)
  try {
    if (!started) {
      emit('done', { status: 'completed', repeated: true })
    } else {
      await runTurn({
        userId, model, started, confirmation, emit,
        port: req.socket.localPort!,
        authorization: req.get('authorization')!,
        disconnected: disconnected.signal,
      })
    }
  } catch (error) {
    console.error('Genie turn could not be saved:', error instanceof Error ? error.message : 'unknown error')
    emit('error', { code: 'genie_failed', message: 'Something went wrong. Reload the conversation and retry.' })
  } finally {
    clearInterval(keepAlive)
    res.end()
  }
})
