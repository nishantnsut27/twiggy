import { send } from './session'

export type CartItem = {
  dish_id: string
  dish_name: string
  restaurant_id: string
  restaurant_name: string
  quantity: number
  unit_price: number
  subtotal: number
}
export type Cart = {
  items: CartItem[]
  total: number
  order_budget?: number
  profile_budget?: number
  over_profile_budget?: boolean
}
export type Order = Cart & { id: string; status: string; city?: string; address?: string | null; placed_at?: string }
export type ToolStep = {
  type: 'tool'
  id: string
  name: string
  args: Record<string, unknown>
  status: 'running' | 'done' | 'error'
  duration_ms?: number
  result?: string
}
export type Checkout = Cart & { type: 'checkout'; stage: 'first' | 'second'; expires_at: string; question: string }
export type PendingCheckout = Checkout & { confirmation_id: string }
export type Step = { type: 'text'; text: string } | ToolStep | Checkout | { type: 'order'; order: Order }
export type Turn = { id: string; message: string; status: 'running' | 'completed' | 'stopped' | 'failed'; steps: Step[] }
export type Conversation = { available: boolean; busy: boolean; pending_checkout: PendingCheckout | null; turns: Turn[] }

export type GenieEvent =
  | { event: 'text'; data: { delta: string } }
  | { event: 'tool'; data: ToolStep }
  | { event: 'cart'; data: Cart }
  | { event: 'checkout'; data: PendingCheckout }
  | { event: 'order'; data: Order }
  | { event: 'error'; data: { code: string; message: string } }
  | { event: 'done'; data: { status: Turn['status']; repeated?: boolean } }

// EventSource cannot send a bearer header, so the stream is read from a normal fetch.
export async function* streamMessage(body: unknown, signal: AbortSignal): AsyncGenerator<GenieEvent> {
  const response = await send('/api/genie/messages', { method: 'POST', body, signal })
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) return
    buffer += value
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop() ?? ''
    for (const block of blocks) {
      const [event, data] = block.split('\n')
      if (event.startsWith('event: ') && data?.startsWith('data: ')) {
        yield { event: event.slice(7), data: JSON.parse(data.slice(6)) } as GenieEvent
      }
    }
  }
}
