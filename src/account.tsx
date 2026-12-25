import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { cities, lastCity, useCuisines } from './catalogue'
import { allergens, diets, profileData } from './customer'
import { Link, loginPath, navigate, PageHeading } from './router'
import { problemText, request, setToken, type Profile } from './session'
import { Thali } from './thali'

const newProfile = (): Profile => ({ city: lastCity() ?? 'Pune', diet: 'veg', allergens: [], budget: null, address: null })

function useSubmit(action: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    setBusy(true)
    setProblem('')
    try {
      await action()
    } catch (error) {
      setProblem(problemText(error))
    } finally {
      setBusy(false)
    }
  }

  return { busy, problem, submit }
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}

function ProfileFields({ profile, onChange }: { profile: Profile; onChange: (profile: Profile) => void }) {
  const update = (change: Partial<Profile>) => onChange({ ...profile, ...change })
  return (
    <>
      <div className="field-row">
        <Field label="City">
          <select value={profile.city} onChange={(event) => update({ city: event.target.value })}>
            {cities.map((city) => <option key={city}>{city}</option>)}
          </select>
        </Field>
        <Field label="Diet">
          <select value={profile.diet} onChange={(event) => update({ diet: event.target.value as Profile['diet'] })}>
            {Object.entries(diets).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
      </div>
      <fieldset className="allergens">
        <legend>Allergies</legend>
        {Object.entries(allergens).map(([value, label]) => (
          <label key={value}>
            <input type="checkbox" checked={profile.allergens.includes(value)} onChange={(event) => update({
              allergens: event.target.checked ? [...profile.allergens, value] : profile.allergens.filter((name) => name !== value),
            })} />
            {label}
          </label>
        ))}
      </fieldset>
      <Field label="Budget per dish (₹)" hint="Optional. The default price limit when searching. You also get a warning when your cart goes above it.">
        <input type="number" inputMode="numeric" min={0} max={100000} step={1} value={profile.budget ?? ''}
          onChange={(event) => update({ budget: event.target.value === '' ? null : Number(event.target.value) })} />
      </Field>
      <Field label="Delivery address" hint="Optional.">
        <textarea rows={2} maxLength={500} value={profile.address ?? ''} autoComplete="street-address"
          onChange={(event) => update({ address: event.target.value || null })} />
      </Field>
    </>
  )
}

const cleaned = (profile: Profile) => ({ ...profile, address: profile.address?.trim() || null })

function reasonFor(next: string) {
  if (next === '/genie') return 'Genie needs an account, so your cart and orders stay yours.'
  if (next.startsWith('/restaurants/')) return 'You need an account to add dishes. You will come straight back to this menu.'
  if (next.startsWith('/orders/')) return 'Log in to the account that placed this order.'
  return 'Your cart, orders and allergies belong to your account.'
}

export function SignIn({ creating, next }: { creating: boolean; next: string }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [profile, setProfile] = useState(newProfile)
  const [demoCity] = useState(() => newProfile().city)
  const cuisines = useCuisines(demoCity).map(({ cuisine }) => cuisine)
  const signIn = async (path: string, body: unknown) => {
    setToken((await request<{ token: string }>(path, { method: 'POST', body })).token)
  }
  const account = useSubmit(() => creating
    ? signIn('/api/auth/signup', { email, password, profile: cleaned(profile) })
    : signIn('/api/auth/login', { email, password }))
  const demo = useSubmit(() => signIn('/api/eval/token', { city: demoCity, diet: 'veg', allergens: [] }))
  const busy = account.busy || demo.busy
  const problem = account.problem || demo.problem

  return (
    <main className="account">
      <div className="account-stage">
        <Thali city={demoCity} cuisines={cuisines} busy={busy} />
        <p>Say what you feel like. Genie finds it, you say yes.</p>
      </div>
      <section className="account-form" aria-labelledby="sign-in-heading">
        <PageHeading id="sign-in-heading" title={creating ? 'Create an account' : 'Log in'}>{creating ? 'Create your account' : 'Log in'}</PageHeading>
        <p className="account-note">{reasonFor(next)}</p>
        <button className="demo-account" type="button" disabled={busy} onClick={() => void demo.submit()}>
          <strong>{demo.busy ? 'Opening the demo…' : 'Try the demo account'}</strong>
          <small>No sign-up needed. Starts in {demoCity}, vegetarian.</small>
          <svg viewBox="0 0 20 20" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10h14M11 4l6 6-6 6" /></svg>
        </button>
        <p className="account-or">or use your email</p>
        <form onSubmit={account.submit}>
          <Field label="Email">
            <input type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          <Field label="Password" hint={creating ? 'At least 15 characters. A short sentence works well.' : undefined}>
            <input type="password" required minLength={creating ? 15 : 1} maxLength={128} value={password}
              autoComplete={creating ? 'new-password' : 'current-password'} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          {creating && <ProfileFields profile={profile} onChange={setProfile} />}
          {problem && <p className="form-problem" role="alert">{problem}</p>}
          <div className="form-actions">
            <button className="primary-button" type="submit" disabled={busy}>
              {account.busy ? 'Please wait…' : creating ? 'Create account' : 'Log in'}
            </button>
            <Link className="text-link" to={loginPath(next, creating ? 'login' : 'signup')}>
              {creating ? 'I already have an account' : 'Create an account'}
            </Link>
          </div>
        </form>
      </section>
    </main>
  )
}

export function ProfileScreen() {
  const [profile, setProfile] = useState<Profile>()
  const [saved, setSaved] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [loadProblem, setLoadProblem] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoadProblem('')
    request<Profile>('/api/profile', { signal: controller.signal })
      .then(({ city, diet, allergens, budget, address }) => setProfile({ city, diet, allergens, budget, address }))
      .catch((error) => { if (!controller.signal.aborted) setLoadProblem(problemText(error)) })
    return () => controller.abort()
  }, [attempt])

  const { busy, problem, submit } = useSubmit(async () => {
    setSaved(false)
    profileData.set(await request<Profile>('/api/profile', { method: 'PATCH', body: cleaned(profile!) }))
    setSaved(true)
  })

  return (
    <main className="account is-single">
      <section className="account-form" aria-labelledby="profile-heading">
        <PageHeading id="profile-heading" title="Your profile">Your profile</PageHeading>
        <p className="account-note">Diet and allergies apply to every search and cart change. Saving here is the only way to relax them.</p>
        {!profile && !loadProblem && <p role="status">Loading your profile…</p>}
        {loadProblem && (
          <div className="list-message">
            <p role="alert">{loadProblem}</p>
            <button className="action-button" type="button" onClick={() => setAttempt(attempt + 1)}>Retry</button>
          </div>
        )}
        {profile && (
          <form onSubmit={submit}>
            <ProfileFields profile={profile} onChange={(next) => { setProfile(next); setSaved(false) }} />
            {problem && <p className="form-problem" role="alert">{problem}</p>}
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
            <p className="form-saved" role="status">{saved ? 'Profile saved.' : ''}</p>
          </form>
        )}
        <button className="text-button" type="button" onClick={() => { navigate('/'); setToken(null) }}>Log out</button>
      </section>
    </main>
  )
}
