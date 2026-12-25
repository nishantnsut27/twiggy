import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { ComponentProps, ReactNode } from 'react'

export type Route =
  | { name: 'home' | 'restaurants' | 'genie' | 'profile' | 'login' | 'signup' | 'missing' }
  | { name: 'restaurant' | 'order'; id: string }

const simplePages = ['restaurants', 'genie', 'profile', 'login', 'signup'] as const
const oldLinks: Record<string, string> = { '#catalogue': '/restaurants', '#genie': '/genie', '#profile': '/profile' }

export function matchRoute(pathname: string): Route {
  const [page = '', id, ...rest] = pathname.split('/').slice(1).filter((part, index, parts) => part || index < parts.length - 1)
  if (!page || (page === 'index.html' && !id)) return { name: 'home' }
  if (id && !rest.length && page === 'restaurants') return { name: 'restaurant', id }
  if (id && !rest.length && page === 'orders') return { name: 'order', id }
  const simple = simplePages.find((name) => name === page)
  return simple && id === undefined ? { name: simple } : { name: 'missing' }
}

const listeners = new Set<() => void>()
const positions = new Map<string, number>()
const newKey = () => Math.random().toString(36).slice(2)
const storedPosition = (key: string) => 'twiggy-scroll-' + key
let entry = ''
let target: number | undefined
let arriving = false
let stopRestoring = () => {}

function openOldLink() {
  const page = location.pathname === '/' ? oldLinks[location.hash] : undefined
  if (page) history.replaceState(history.state, '', page)
}

function openEntry() {
  if (!history.state?.key) history.replaceState({ key: newKey() }, '')
  entry = history.state.key
}

function notify() {
  listeners.forEach((listener) => listener())
}

// Lists arrive after the page does, so keep trying until the page is tall enough or the customer takes over.
function restoreScroll(top: number) {
  stopRestoring()
  scrollTo(0, top)
  if (scrollY >= top - 1) return
  const observer = new ResizeObserver(() => {
    scrollTo(0, top)
    if (scrollY >= top - 1) stopRestoring()
  })
  const timer = setTimeout(() => stopRestoring(), 4000)
  const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  const stop = () => {
    observer.disconnect()
    clearTimeout(timer)
    inputs.forEach((name) => removeEventListener(name, stop))
    stopRestoring = () => {}
  }
  stopRestoring = stop
  inputs.forEach((name) => addEventListener(name, stop, { passive: true }))
  observer.observe(document.body)
}

history.scrollRestoration = 'manual'
openOldLink()
openEntry()
target = Number(sessionStorage.getItem(storedPosition(entry)) ?? 0)
addEventListener('popstate', () => {
  openOldLink()
  openEntry()
  target = positions.get(entry) ?? Number(sessionStorage.getItem(storedPosition(entry)) ?? 0)
  arriving = true
  notify()
})
addEventListener('scroll', () => { if (target === undefined) positions.set(entry, scrollY) }, { passive: true })
addEventListener('pagehide', () => sessionStorage.setItem(storedPosition(entry), String(scrollY)))

// Changing only the query keeps the scroll position and focus, because the customer is still on the same page.
export function navigate(to: string, { replace = false } = {}) {
  const url = new URL(to, location.href)
  const moved = url.pathname !== location.pathname
  if (moved) {
    positions.set(entry, scrollY)
    target = 0
    arriving = true
  }
  if (replace) history.replaceState(history.state, '', url)
  else if (url.href !== location.href) history.pushState({ key: newKey() }, '', url)
  openEntry()
  notify()
}

export function useLocation() {
  const address = useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, () => location.pathname + location.search)
  useLayoutEffect(() => {
    if (target === undefined) return
    const top = target
    target = undefined
    restoreScroll(top)
  }, [address])
  const { pathname, searchParams } = new URL(address, location.origin)
  return { address, pathname, query: searchParams }
}

// Only paths on this site may follow a login. Browsers read "//host" and "/\host" as other sites.
export function safeNext(value: string | null) {
  try {
    const url = new URL(value ?? '/', location.origin)
    const { name } = matchRoute(url.pathname)
    if (value?.startsWith('/') && url.origin === location.origin && !url.pathname.startsWith('//') && name !== 'login' && name !== 'signup') {
      return url.pathname + url.search
    }
  } catch {
    // An unreadable address falls through to the home page.
  }
  return '/'
}

export const loginPath = (next: string, page = 'login') => `/${page}?next=${encodeURIComponent(next)}`

export function Link({ to, onClick, ...props }: Omit<ComponentProps<'a'>, 'href'> & { to: string }) {
  return (
    <a {...props} href={to} onClick={(event) => {
      onClick?.(event)
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      navigate(to)
    }} />
  )
}

export function PageHeading({ title, children, ...props }: { title: string; children: ReactNode } & Omit<ComponentProps<'h1'>, 'title'>) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { document.title = `Twiggy · ${title}` }, [title])
  useEffect(() => {
    if (!arriving) return
    arriving = false
    heading.current?.focus({ preventScroll: true })
  }, [])
  return <h1 {...props} ref={heading} tabIndex={-1}>{children}</h1>
}
