import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ProfileScreen, SignIn } from './account'
import { Browse } from './browse'
import { Genie, type Opening } from './genie'
import { GuestMenu } from './genie-extras'
import { Home } from './home'
import { NotFound } from './not-found'
import { OrderPage } from './order'
import { RestaurantPage } from './restaurant'
import { Link, loginPath, matchRoute, navigate, safeNext, useLocation } from './router'
import { useToken } from './session'
import logo from './assets/logo.svg'
import '@fontsource-variable/anek-latin/wght.css'
import '@fontsource/rozha-one/400.css'
import './style.css'

function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to])
  return null
}

function App() {
  const { address, pathname, query } = useLocation()
  const token = useToken()
  const [opening, setOpening] = useState<Opening>()
  const route = matchRoute(pathname)
  const next = safeNext(query.get('next'))

  function openGenie(message: string, send: boolean) {
    setOpening({ message, send })
    navigate('/genie')
  }
  const askGenie = (message: string) => openGenie(message, false)

  function page() {
    switch (route.name) {
      case 'home': return <Home onAsk={(message) => openGenie(message, true)} />
      case 'restaurants': return <Browse />
      case 'restaurant': return <RestaurantPage key={route.id} id={route.id} onAskGenie={askGenie} />
      case 'missing': return <NotFound what="page" />
      case 'login':
      case 'signup':
        return token ? <Redirect to={next} /> : <SignIn key={route.name} creating={route.name === 'signup'} next={next} />
    }
    if (route.name === 'genie' && location.hash.startsWith('#group=')) {
      return <GuestMenu invite={location.hash.slice(7)} />
    }
    if (!token) return <Redirect to={loginPath(address)} />
    switch (route.name) {
      case 'genie': return <Genie key={token} opening={opening} onOpened={() => setOpening(undefined)} />
      case 'order': return <OrderPage key={route.id} id={route.id} />
      case 'profile': return <ProfileScreen key={token} />
    }
  }

  const signingIn = route.name === 'login' || route.name === 'signup'
  const links = [
    { to: '/restaurants', label: 'Restaurants', current: route.name === 'restaurants' || route.name === 'restaurant' },
    { to: '/genie', label: 'Genie', current: route.name === 'genie' || route.name === 'order' },
    token
      ? { to: '/profile', label: 'Profile', current: route.name === 'profile' }
      : { to: signingIn ? address : loginPath(address), label: 'Log in', current: signingIn },
  ]
  return (
    <>
      <header className="masthead">
        <div className="masthead-inner">
          <Link className="wordmark" to="/" aria-label="Twiggy home"><img src={logo} alt="" width="36" height="36" /><span>Twiggy</span></Link>
          <nav className="site-nav" aria-label="Main">
            {links.map(({ to, label, current }) => <Link key={label} to={to} aria-current={current ? 'page' : undefined}>{label}</Link>)}
          </nav>
        </div>
      </header>
      {page()}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
