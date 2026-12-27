import { useEffect, useRef, useState } from 'react'
import { allergenNames } from './customer'
import { problemText, request, send } from './session'
import { rupees } from './catalogue'
import type { MenuDish } from '../backend/menu'

export function GroupLink({ refresh }: { refresh: () => void }) {
  const [invite, setInvite] = useState('')
  const [expiry, setExpiry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    request<{ invite?: string; expires_at?: string }>('/api/cart/group', { signal: controller.signal })
      .then(data => {
        if (data.expires_at) setExpiry(Date.parse(data.expires_at))
        setInvite(data.invite || '')
      }).catch(() => {})
    return () => controller.abort()
  }, [])
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const link = location.origin + '/genie#group=' + invite
  const callback = useRef(refresh)
  callback.current = refresh
  useEffect(() => {
    if (!invite) return
    const timer = setInterval(() => {
      callback.current()
      if (Date.now() >= expiry) setInvite('')
    }, 2500)
    return () => clearInterval(timer)
  }, [invite, expiry])
  async function toggle() {
    setBusy(true)
    setNotice('')
    try {
      if (invite) {
        await send('/api/cart/group', { method: 'DELETE' })
        setInvite('')
      } else {
        const data = await request<{ invite: string; expires_at: string }>('/api/cart/group', { method: 'POST' })
        setExpiry(Date.parse(data.expires_at))
        setInvite(data.invite)
      }
    } catch (error) { setNotice(problemText(error)) } finally { setBusy(false) }
  }
  return <div className="group-link">
    <button type="button" className="text-button" disabled={busy} onClick={toggle}>{invite ? 'End sharing' : 'Start group order'}</button>
    {invite && <>
      <p>Anyone with this link can add dishes for 30 minutes. Only you can check out.</p>
      <input readOnly value={link} aria-label="Group link" onFocus={e => e.target.select()} />
      <button type="button" className="text-button" onClick={async () => {
        try { await navigator.clipboard.writeText(link); setNotice('Link copied') }
        catch { setNotice('Select and copy the link above.') }
      }}>Copy link</button>
    </>}
    <span role="status">{notice}</span>
  </div>
}

export function GuestMenu({ invite }: { invite: string }) {
  const [menu, setMenu] = useState<{ restaurant: string; dishes: MenuDish[] }>()
  const [notice, setNotice] = useState('Loading menu...')
  const [busy, setBusy] = useState(false)
  const path = '/api/groups/' + encodeURIComponent(invite)
  useEffect(() => {
    request<NonNullable<typeof menu>>(path).then(data => { setMenu(data); setNotice('') })
      .catch(error => setNotice(problemText(error)))
  }, [path])
  async function add(dish: MenuDish) {
    setBusy(true)
    try {
      await send(path, { method: 'POST', body: { dish_id: dish.id } })
      setNotice('Added one ' + dish.name + ' to the group cart.')
    } catch (error) { setNotice(problemText(error)) } finally { setBusy(false) }
  }
  return <main className="guest-menu">
    <h1>{menu?.restaurant || 'Group order'}</h1>
    <p>Choose dishes for the host to review. The menu follows their diet and allergies. Check yours below.</p>
    <p role="status">{notice}</p>
    {menu?.dishes.map(d => <article key={d.id}>
      <div><strong>{d.name} &middot; {rupees.format(d.price)}</strong>
        <p>{d.veg_type} &middot; {allergenNames(d.allergens) || 'No listed allergens'}</p></div>
      <button type="button" className="action-button" disabled={busy} onClick={() => void add(d)}>Add</button>
    </article>)}
  </main>
}
