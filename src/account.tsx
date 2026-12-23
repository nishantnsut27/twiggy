import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { cities } from './catalogue'
import { problemText, request, setToken, type Profile } from './session'
import { Tiffin } from './tiffin'

export const diets: Record<string, string> = { veg: 'Vegetarian', eggetarian: 'Eggetarian', jain: 'Jain', nonveg: 'Non-vegetarian' }
export const allergens: Record<string, string> = {
  dairy: 'Dairy', egg: 'Egg', gluten: 'Gluten', peanut: 'Peanut', shellfish: 'Shellfish', soy: 'Soy', tree_nut: 'Tree nuts',
}
const newProfile: Profile = { city: 'Pune', diet: 'veg', allergens: [], budget: null, address: null }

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
          <select value={profile.diet} onChange={(event) => update({ diet: event.target.value })}>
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
      <Field label="Budget per dish (₹)" hint="Optional. Used as the default price limit when searching.">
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

export function SignIn({ reason }: { reason: string }) {
  const [creating, setCreating] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [profile, setProfile] = useState(newProfile)
  const signIn = async (path: string, body: unknown) => {
    setToken((await request<{ token: string }>(path, { method: 'POST', body })).token)
  }
  const account = useSubmit(() => creating
    ? signIn('/api/auth/signup', { email, password, profile: cleaned(profile) })
    : signIn('/api/auth/login', { email, password }))
  const demo = useSubmit(() => signIn('/api/eval/token', { city: 'Pune', diet: 'veg', allergens: [] }))
  const busy = account.busy || demo.busy
  const problem = account.problem || demo.problem

  return (
    <main className="account">
      <div className="account-stage">
        <Tiffin tiers={3} sealed={false} busy={busy} />
        <p>Say what you feel like. Genie packs it, you say yes.</p>
      </div>
      <section className="account-form" aria-labelledby="sign-in-heading">
        <h2 id="sign-in-heading">{creating ? 'Create your account' : 'Log in'}</h2>
        <p className="account-note">{reason}</p>
        <div className="demo-account">
          <p>Just looking? The demo account starts in Pune with a vegetarian diet. You can change both.</p>
          <button className="action-button" type="button" disabled={busy} onClick={() => void demo.submit()}>
            {demo.busy ? 'Starting…' : 'Try a demo account'}
          </button>
        </div>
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
          <button className="primary-button" type="submit" disabled={busy}>
            {account.busy ? 'Please wait…' : creating ? 'Create account' : 'Log in'}
          </button>
        </form>
        <button className="text-button" type="button" disabled={busy} onClick={() => setCreating(!creating)}>
          {creating ? 'I already have an account' : 'Create an account'}
        </button>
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
    await request('/api/profile', { method: 'PATCH', body: cleaned(profile!) })
    setSaved(true)
  })

  return (
    <main className="account is-single">
      <section className="account-form" aria-labelledby="profile-heading">
        <h2 id="profile-heading">Your profile</h2>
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
        <button className="text-button" type="button" onClick={() => setToken(null)}>Log out</button>
      </section>
    </main>
  )
}
