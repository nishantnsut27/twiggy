import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { conflictsWithAllergens, matchesDiet, type DietaryDish } from '../backend/diet'
import type { Cart } from './genie-stream'
import { getToken, onTokenChange, problemText, request, RequestError, useToken, type Profile } from './session'

export const diets: Record<Profile['diet'], string> = {
  veg: 'Vegetarian', eggetarian: 'Eggetarian', jain: 'Jain', nonveg: 'Non-vegetarian',
}
export const allergens: Record<string, string> = {
  dairy: 'Dairy', egg: 'Egg', gluten: 'Gluten', peanut: 'Peanut', shellfish: 'Shellfish', soy: 'Soy', tree_nut: 'Tree nuts',
}
export const allergenNames = (names: string[]) => names.map((name) => (allergens[name] ?? name).toLowerCase()).join(', ')

// One copy of the signed-in customer's data, shared by every page and cleared when the account changes.
function accountData<T>(path: string) {
  let state: { value?: T; failed?: boolean } = {}
  let loading: Promise<void> | undefined
  const listeners = new Set<() => void>()
  const publish = (next: typeof state) => {
    state = next
    listeners.forEach((listener) => listener())
  }

  function load() {
    return loading ??= (async () => {
      const token = getToken()
      const before = state
      let next: typeof state
      try {
        next = { value: await request<T>(path) }
      } catch {
        next = { ...before, failed: true }
      }
      loading = undefined
      // A change made while this was loading is newer than the answer.
      if (token === getToken() && state === before) publish(next)
    })()
  }

  onTokenChange(() => {
    loading = undefined
    publish({})
  })

  return {
    load,
    current: () => state.value,
    set: (value: T) => publish({ value }),
    use() {
      const token = useToken()
      const current = useSyncExternalStore((listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      }, () => state)
      useEffect(() => { if (token) void load() }, [token])
      return current
    },
  }
}

export const profileData = accountData<Profile>('/api/profile')
export const cartData = accountData<Cart>('/api/cart')
export const units = (cart: Cart) => cart.items.reduce((sum, { quantity }) => sum + quantity, 0)

// The server enforces the same rules. This only explains them before the customer tries.
export function conflictWith(dish: DietaryDish, profile: Profile) {
  if (conflictsWithAllergens(dish, profile.allergens)) {
    const found = new Set([...dish.allergens, ...(dish.veg_type === 'egg' ? ['egg'] : [])])
    return `Contains ${allergenNames(profile.allergens.filter((name) => found.has(name)))}, which you avoid`
  }
  if (!matchesDiet(dish, profile.diet)) return `Does not fit your ${diets[profile.diet].toLowerCase()} diet`
}

const cartProblems: Record<string, string> = {
  wrong_city: 'Your cart and your profile are in different cities. Remove the older dishes, or change the city in your profile.',
  diet_conflict: 'This dish, or one already in your cart, does not fit your diet.',
  allergen_conflict: 'This dish, or one already in your cart, contains something you are allergic to.',
  different_restaurant: 'Your cart has dishes from more than one restaurant. Remove the dishes from all but one.',
  order_budget_exceeded: 'That would take the cart above your order cap. Ask Genie to raise the cap first.',
}

export type CartChange = { id: string; name: string; from: number; to: number }

export function useCartChange(onChanged?: () => void) {
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const [clash, setClash] = useState<CartChange>()
  const running = useRef(false)

  async function change(next: CartChange, replace = false) {
    const { id, name, from, to } = next
    if (running.current) return false
    running.current = true
    setSaving(true)
    setProblem('')
    const path = '/api/cart/items'
    try {
      cartData.set(await (from === 0
        ? request<Cart>(path, { method: 'POST', body: { dish_id: id, quantity: to, ...(replace && { replace }) } })
        : to === 0
          ? request<Cart>(`${path}/${id}`, { method: 'DELETE' })
          : request<Cart>(`${path}/${id}`, { method: 'PUT', body: { quantity: to } })))
      setNotice(to ? `${name}, ${to} in your cart.` : `${name} removed from your cart.`)
      onChanged?.()
      return true
    } catch (error) {
      setNotice('')
      // Adding from a second restaurant is a choice for the customer, not a mistake.
      if (from === 0 && error instanceof RequestError && error.code === 'different_restaurant') {
        setClash(next)
        return false
      }
      setProblem((error instanceof RequestError && cartProblems[error.code]) || problemText(error))
      // The cart may have been edited elsewhere, so show what the server holds.
      void cartData.load()
      return false
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  return {
    saving, problem, notice, clash,
    change: (next: CartChange) => change(next),
    keepCart: () => setClash(undefined),
    startNewCart: () => {
      setClash(undefined)
      return clash ? change(clash, true) : Promise.resolve(false)
    },
  }
}
