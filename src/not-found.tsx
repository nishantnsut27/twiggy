import { Link, PageHeading } from './router'

const messages = {
  page: 'The link may be old, or the address may have a typing mistake.',
  restaurant: 'No restaurant has this address. It may have been typed wrongly.',
  order: 'This account has no order with that address. Check that you are logged in to the account that placed it.',
}

export function NotFound({ what }: { what: keyof typeof messages }) {
  return (
    <main className="not-found">
      <PageHeading title="Not found">We could not find that {what}</PageHeading>
      <p>{messages[what]}</p>
      <div>
        <Link className="primary-button" to="/restaurants">See restaurants</Link>
        <Link className="action-button" to="/">Go to the home page</Link>
      </div>
    </main>
  )
}
