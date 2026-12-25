import { useEffect, useRef } from 'react'
import { rupees } from './catalogue'
import { cartData, units, type CartChange } from './customer'
import type { Cart } from './genie-stream'
import { Link } from './router'

export type ChangeCart = (change: CartChange) => void

export const countText = (cart: Cart) => {
  const count = units(cart)
  return `${count} ${count === 1 ? 'item' : 'items'}`
}
export const cartSummary = (cart: Cart) => `${countText(cart)} · ${rupees.format(cart.total)}`

// Busy controls keep focus, so they are marked as disabled instead of being removed from the tab order.
function CartButton({ label, text, className, busy, onPress }: {
  label: string
  text: string
  className?: string
  busy: boolean
  onPress: () => void
}) {
  return (
    <button className={className} type="button" aria-label={label} aria-disabled={busy} onClick={() => { if (!busy) onPress() }}>{text}</button>
  )
}

function Stepper({ id, name, quantity, busy, onChange }: {
  id: string
  name: string
  quantity: number
  busy: boolean
  onChange: ChangeCart
}) {
  const set = (to: number) => onChange({ id, name, from: quantity, to })
  return (
    <div className="stepper" role="group" aria-label={`Quantity of ${name}`}>
      <CartButton label={quantity === 1 ? `Remove ${name}` : `One less ${name}`} text="−" busy={busy} onPress={() => set(quantity - 1)} />
      <span>{quantity}</span>
      <CartButton label={`One more ${name}`} text="+" busy={busy} onPress={() => set(quantity + 1)} />
    </div>
  )
}

export function AddControl({ id, name, price, busy, onChange }: {
  id: string
  name: string
  price: number
  busy: boolean
  onChange: ChangeCart
}) {
  const { value: cart } = cartData.use()
  const quantity = cart?.items.find((item) => item.dish_id === id)?.quantity ?? 0
  const box = useRef<HTMLDivElement>(null)
  const pressed = useRef(false)
  const inCart = quantity > 0

  // Add turns into a stepper and back, so the focus moves to the control that replaced the pressed one.
  useEffect(() => {
    if (pressed.current && document.activeElement === document.body) box.current?.querySelector<HTMLElement>('button:last-of-type')?.focus()
    pressed.current = false
  }, [inCart])

  function change(next: CartChange) {
    pressed.current = true
    onChange(next)
  }

  return (
    <div className="add-control" ref={box}>
      {inCart
        ? <Stepper id={id} name={name} quantity={quantity} busy={busy} onChange={change} />
        : <CartButton className="action-button" label={`Add ${name}, ${rupees.format(price)}`} text="Add" busy={busy}
            onPress={() => change({ id, name, from: 0, to: 1 })} />}
    </div>
  )
}

export function CartLines({ cart, busy = false, onChange }: { cart: Cart; busy?: boolean; onChange?: ChangeCart }) {
  const [first] = cart.items
  const oneKitchen = cart.items.every((item) => item.restaurant_id === first?.restaurant_id)
  return (
    <>
      {first && oneKitchen && (
        <p className="cart-from">From {onChange ? <Link to={`/restaurants/${first.restaurant_id}`}>{first.restaurant_name}</Link> : first.restaurant_name}</p>
      )}
      <ul className={onChange ? 'cart-lines' : 'cart-lines is-readonly'}>
        {cart.items.map((item) => (
          <li key={item.dish_id}>
            <div>
              <strong>{item.dish_name}</strong>
              {!oneKitchen && <small>{item.restaurant_name}</small>}
              {item.quantity > 1 && <small>{onChange ? `${rupees.format(item.unit_price)} each` : `${item.quantity} × ${rupees.format(item.unit_price)}`}</small>}
            </div>
            {onChange && <Stepper id={item.dish_id} name={item.dish_name} quantity={item.quantity} busy={busy} onChange={onChange} />}
            <span className="cart-line-price">{rupees.format(item.subtotal)}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

export function NewCartDialog({ clash, onKeep, onReplace }: { clash?: CartChange; onKeep: () => void; onReplace: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { value: cart } = cartData.use()
  const names = [...new Set(cart?.items.map((item) => item.restaurant_name))].join(' and ')

  useEffect(() => {
    if (clash) dialog.current?.showModal()
    else dialog.current?.close()
  }, [clash])

  return (
    <dialog className="new-cart" ref={dialog} aria-labelledby="new-cart-heading" onClose={onKeep}
      onClick={(event) => { if (event.target === event.currentTarget) onKeep() }}>
      {clash && cart && (
        <div>
          <h2 id="new-cart-heading">Start a new cart?</h2>
          <p>One order comes from one restaurant. Your cart has {countText(cart)} from {names}. If you add {clash.name}, {units(cart) === 1 ? 'it' : 'they'} will be removed.</p>
          <div className="card-actions">
            <button className="primary-button is-key" type="button" onClick={onReplace}>Start new cart</button>
            <button className="action-button" type="button" onClick={onKeep}>Keep my cart</button>
          </div>
        </div>
      )}
    </dialog>
  )
}

export function CartTotal({ cart }: { cart: Cart }) {
  return <p className="cart-total"><span>Total</span><span>{rupees.format(cart.total)}</span></p>
}

export function CartBar() {
  const { value: cart } = cartData.use()
  if (!cart?.items.length) return null
  return (
    <Link className="cart-bar" to="/genie">
      <span>{cartSummary(cart)}</span>
      <strong>Check out</strong>
    </Link>
  )
}
