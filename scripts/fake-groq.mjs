import { once } from 'node:events'
import { createServer } from 'node:http'

// Speaks Groq's streaming chat format so the checks exercise the real provider module without a key.
export async function startFakeGroq() {
  const script = []
  const requests = []
  const keyFailures = new Map()

  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const key = req.headers.authorization.replace('Bearer ', '')
    const transcription = req.url === '/audio/transcriptions'
    const request = transcription
      ? Object.fromEntries(await new Response(body, { headers: { 'Content-Type': req.headers['content-type'] } }).formData())
      : JSON.parse(body.toString())
    requests.push({ key, ...request })
    const failure = keyFailures.get(`${key} ${request.model}`) ?? keyFailures.get(key)
    if (failure) {
      if (failure.once) for (const [name, value] of keyFailures) if (value === failure) keyFailures.delete(name)
      res.writeHead(failure.status, { 'Content-Type': 'application/json', ...(failure.retryAfter && { 'retry-after': failure.retryAfter }) })
      res.end(JSON.stringify({ error: { message: 'scripted failure', type: 'test' } }))
      return
    }

    const next = script.shift()
    const reply = (typeof next === 'function' ? next(request) : next) ?? { text: 'The script is empty.' }
    if (transcription) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(reply))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`)
    if (reply.text) {
      const middle = Math.ceil(reply.text.length / 2)
      send({ role: 'assistant', content: reply.text.slice(0, middle) })
      if (reply.breakOff) return void setTimeout(() => res.destroy(), 50)
      if (reply.hang) return
      send({ content: reply.text.slice(middle) })
    }
    for (const [index, [name, args]] of (reply.calls ?? []).entries()) {
      const text = typeof args === 'string' ? args : JSON.stringify(args)
      send({ tool_calls: [{ index, id: `call_${requests.length}_${index}`, type: 'function', function: { name, arguments: text.slice(0, 5) } }] })
      send({ tool_calls: [{ index, function: { arguments: text.slice(5) } }] })
    }
    send({}, reply.calls ? 'tool_calls' : 'stop')
    res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } })}\n\n`)
    res.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    script, requests, keyFailures,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => { server.closeAllConnections(); server.close() },
  }
}
