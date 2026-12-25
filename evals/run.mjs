// Runs the sample intents against a running Twiggy server, as a customer would, and scores what happened.
// npm run eval -- --base-url https://... --out evals/results/name.json [--ids 1,2,X1] [--resume] [--gap 20]
// npm run eval -- --score evals/results/name.json   scores a saved run again without calling the model
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { allCases, extraIds, mainIds } from './cases.mjs'
import { prices, replies, scoreCase, summarize } from './score.mjs'

const { values: options } = parseArgs({
  options: {
    'base-url': { type: 'string', default: 'http://localhost:3000' },
    ids: { type: 'string' },
    out: { type: 'string', default: 'evals/results/latest.json' },
    gap: { type: 'string', default: '20' },
    resume: { type: 'boolean', default: false },
    score: { type: 'string' },
  },
})
const base = options['base-url'].replace(/\/$/, '')
const gap = Number(options.gap) * 1000
const file = options.score ?? options.out
const mostTurns = 5

const hideIds = (text) => text.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, '[id]')
const basket = ({ items, total }) => ({ total, items: items.map(({ dish_id, dish_name, quantity, unit_price }) => ({ dish_id, dish_name, quantity, unit_price })) })

async function request(path, token, options = {}) {
  const connect = () => fetch(base + path, {
    method: options.body ? 'POST' : 'GET',
    headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(options.body && { 'Content-Type': 'application/json' }) },
    body: options.body && JSON.stringify(options.body),
    signal: AbortSignal.timeout(120_000),
  })
  let response
  for (let attempt = 1; !response; attempt++) {
    try {
      response = await connect()
    } catch (error) {
      // Only when no connection was made, so nothing can have reached the server.
      if (attempt === 5 || !['UND_ERR_CONNECT_TIMEOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'].includes(error.cause?.code)) throw error
      await delay(attempt * 5000)
    }
  }
  if (!response.ok) throw new Error(`${path} returned ${response.status}: ${(await response.text()).slice(0, 200)}`)
  return response
}

async function sendOnce(token, message, messageId) {
  const response = await request('/api/genie/messages', token, { body: { message, message_id: messageId } })
  const turn = { message, reply: '', status: 'failed', tools: [], carts: [], checkouts: [], orders: [] }
  for (const block of (await response.text()).split('\n\n')) {
    const [event, line] = block.split('\n')
    if (!event.startsWith('event: ') || !line?.startsWith('data: ')) continue
    const data = JSON.parse(line.slice(6))
    const kind = event.slice(7)
    if (kind === 'text') turn.reply += data.delta
    if (kind === 'tool' && data.status !== 'running') {
      turn.tools.push({ name: data.name, args: JSON.parse(hideIds(JSON.stringify(data.args))), status: data.status, result: hideIds(data.result) })
    }
    if (kind === 'cart' && data.items.length) turn.carts.push(basket(data))
    if (kind === 'checkout') turn.checkouts.push({ stage: data.stage, question: data.question, ...basket(data) })
    if (kind === 'order' && !turn.orders.length) turn.orders.push(basket(data))
    if (kind === 'error') turn.error = data
    if (kind === 'done') Object.assign(turn, { status: data.status, metrics: data.metrics })
  }
  return turn
}

// Genie says how many minutes to wait when the free quota is used up. The same message ID continues that turn.
async function send(token, message) {
  const messageId = randomUUID()
  for (let attempt = 0; attempt < 6; attempt++) {
    const turn = await sendOnce(token, message, messageId)
    if (turn.error?.code !== 'model_rate_limited') return turn
    const minutes = Number(/(\d+) minute/.exec(turn.error.message)?.[1] ?? 1)
    if (minutes > 20) throw new Error(`Groq's limit lasts another ${minutes} minutes. Continue later with --resume.`)
    console.log(`  waiting ${minutes} min for the rate limit`)
    await delay(minutes * 60_000 + 5000)
  }
  throw new Error('The rate limit did not clear. Continue later with --resume.')
}

function nextReply({ expect }, turns) {
  const last = turns.at(-1)
  if (last.status !== 'completed') return undefined
  if (last.checkouts.length) return replies.approve
  const wantsOrder = expect.confirm_before_order || expect.asks_again_above_2000
  if (!wantsOrder || turns.some(({ orders }) => orders.length)) return undefined
  const said = turns.map(({ message }) => message)
  if (turns.some(({ carts }) => carts.length)) return said.includes(replies.checkOut) ? undefined : replies.checkOut
  const listed = last.tools.some(({ name, result }) => name === 'search_restaurants' && /^D\d{4} /m.test(result))
  return listed && !said.includes(replies.choose) ? replies.choose : undefined
}

async function runCase(item) {
  const { token } = await (await request('/api/eval/token', undefined, { body: item.profile })).json()
  const turns = []
  for (let message = item.text; message && turns.length < mostTurns; message = nextReply(item, turns)) {
    if (turns.length && message !== replies.approve) await delay(gap)
    const turn = await send(token, message)
    turn.address = (await (await request('/api/profile', token)).json()).address
    turns.push(turn)
  }
  return turns
}

function report(run) {
  const groups = [['Supplied intents', run.results.filter(({ id }) => !extraIds.includes(id))], ['Extra cases', run.results.filter(({ id }) => extraIds.includes(id))]]
  for (const [title, results] of groups) {
    if (!results.length) continue
    console.log(`\n${title}`)
    for (const { id, text, score } of results) {
      const failed = Object.entries(score.checks).filter(([, { pass }]) => !pass).map(([name, { detail }]) => `${name} (${detail})`)
      console.log(`${score.success ? 'pass' : 'FAIL'}  ${String(id).padEnd(3)} ${text.slice(0, 60)}${failed.length ? `\n         ${failed.join('; ')}` : ''}`)
    }
  }
  console.log('\n' + JSON.stringify(run.summary, null, 2))
}

function finish(run) {
  for (const result of run.results) {
    result.score = scoreCase(allCases.find(({ id }) => id === result.id), result.turns)
  }
  run.results.sort((a, b) => extraIds.indexOf(a.id) - extraIds.indexOf(b.id) || a.id - b.id)
  const supplied = run.results.filter(({ id }) => !extraIds.includes(id))
  const extra = run.results.filter(({ id }) => extraIds.includes(id))
  run.summary = { ...(supplied.length && { supplied: summarize(supplied) }), ...(extra.length && { extra: summarize(extra) }) }
  writeFileSync(file, JSON.stringify(run, null, 2) + '\n')
}

if (options.score) {
  const run = JSON.parse(readFileSync(file, 'utf8'))
  finish(run)
  report(run)
} else {
  const ids = options.ids?.split(',') ?? [...mainIds, ...extraIds].map(String)
  const chosen = ids.map((id) => {
    const item = allCases.find((candidate) => String(candidate.id) === id)
    if (!item) throw new Error(`There is no intent ${id}.`)
    return item
  })
  if (existsSync(file) && !options.resume) throw new Error(`${file} exists. Use --resume to continue it, or another --out.`)
  const run = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {
    started_at: new Date().toISOString(),
    base_url: base,
    commit: execFileSync('git', ['describe', '--always', '--dirty'], { encoding: 'utf8' }).trim(),
    prices,
    results: [],
  }
  for (const item of chosen) {
    if (run.results.some(({ id }) => id === item.id)) continue
    console.log(`${item.id}: ${item.text}`)
    const turns = await runCase(item)
    run.results.push({ id: item.id, text: item.text, profile: item.profile, expect: item.expect, ...(item.note && { note: item.note }), turns })
    // Saved after every intent, so a rate limit does not lose the run.
    finish(run)
    await delay(gap)
  }
  run.finished_at = new Date().toISOString()
  finish(run)
  report(run)
}
