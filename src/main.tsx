import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ProfileScreen, SignIn } from './account'
import { Catalogue, cities } from './catalogue'
import { Genie } from './genie'
import { useToken } from './session'
import '@fontsource-variable/anek-latin/wght.css'
import '@fontsource/rozha-one/400.css'
import './style.css'

const titles = { catalogue: 'Catalogue', genie: 'Genie', profile: 'Profile' }
type View = keyof typeof titles

function viewFromHash(): View {
  const name = location.hash.slice(1)
  return name === 'genie' || name === 'profile' ? name : 'catalogue'
}

function useView() {
  const [view, setView] = useState(viewFromHash)
  useEffect(() => {
    const update = () => setView(viewFromHash())
    addEventListener('hashchange', update)
    return () => removeEventListener('hashchange', update)
  }, [])
  useEffect(() => { document.title = `Twiggy · ${titles[view]}` }, [view])
  return view
}

function App() {
  const view = useView()
  const token = useToken()
  const [city, setCity] = useState(cities[0])
  const [draft, setDraft] = useState('')

  function askGenie(message: string) {
    setDraft(message)
    location.hash = 'genie'
  }

  return (
    <>
      <header className="masthead">
        <div className="masthead-inner">
          <h1 className="wordmark"><span className="brand-mark" aria-hidden="true" />Twiggy</h1>
          <nav className="site-nav" aria-label="Main">
            <a href="#catalogue" aria-current={view === 'catalogue' ? 'page' : undefined}>Catalogue</a>
            <a href="#genie" aria-current={view === 'genie' ? 'page' : undefined}>Genie</a>
            <a href="#profile" aria-current={view === 'profile' ? 'page' : undefined}>{token ? 'Profile' : 'Log in'}</a>
          </nav>
        </div>
      </header>
      {view === 'catalogue' && <Catalogue key={city} city={city} onCityChange={setCity} onAskGenie={askGenie} />}
      {view !== 'catalogue' && !token && (
        <SignIn reason={view === 'genie' ? 'Genie needs an account, so your cart and orders stay yours.' : 'Your profile belongs to your account.'} />
      )}
      {view === 'genie' && token && <Genie key={token} opening={draft} onOpened={() => setDraft('')} />}
      {view === 'profile' && token && <ProfileScreen key={token} />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
