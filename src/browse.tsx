import { CartBar } from './cart'
import { CityPicker, ListMessage, placeAmong, rated, Segments, useCity, useRestaurants } from './catalogue'
import { CuisinePhoto } from './cuisine-photo'
import { profileData } from './customer'
import { Link, navigate, PageHeading, useLocation } from './router'

export function CityNotice({ city, profileCity }: { city: string; profileCity: string }) {
  return (
    <p className="notice">
      Your profile delivers to {profileCity}, so you cannot add dishes from {city}.{' '}
      <Link to={`/restaurants?${new URLSearchParams({ city: profileCity })}`}>See {profileCity}</Link> or{' '}
      <Link to="/profile">change your city</Link>.
    </p>
  )
}

export function Browse() {
  const { pathname, query } = useLocation()
  const { city, choose } = useCity()
  const { value: profile } = profileData.use()
  const { items, failed, retry } = useRestaurants()
  const local = items?.filter((restaurant) => restaurant.city === city) ?? []
  const cuisines = [...new Set(local.map(({ cuisine }) => cuisine))].sort()
  const cuisine = cuisines.find((name) => name.toLowerCase() === query.get('cuisine')?.toLowerCase()) ?? ''
  const openOnly = query.get('open') === '1'
  const bestFirst = query.get('sort') === 'rating'
  const text = query.get('q') ?? ''
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = local
    .filter((restaurant) => (!cuisine || restaurant.cuisine === cuisine) && (!openOnly || restaurant.is_open) &&
      words.every((word) => restaurant.name.toLowerCase().includes(word)))
    .sort((a, b) => bestFirst ? b.rating - a.rating : 0)
  const filtered = Boolean(cuisine || openOnly || words.length)

  function change(name: string, value: string) {
    const next = new URLSearchParams(query)
    if (value) next.set(name, value)
    else next.delete(name)
    navigate(`${pathname}?${next}`, { replace: true })
  }

  function clear() {
    navigate(`${pathname}?${new URLSearchParams({ city: city!, ...(bestFirst && { sort: 'rating' }) })}`, { replace: true })
  }

  return (
    <main className="browse">
      <div className="browse-head">
        <PageHeading title={city ? `Restaurants in ${city}` : 'Restaurants'}>Restaurants{city && ` in ${city}`}</PageHeading>
        <CityPicker id="browse-city" label="City" city={city} onChoose={choose} />
      </div>
      {city && profile && profile.city !== city && <CityNotice city={city} profileCity={profile.city} />}
      <div className="browse-tools">
        <div className="search-field">
          <label className="sr-only" htmlFor="restaurant-search">Search restaurants by name</label>
          <input id="restaurant-search" type="search" maxLength={60} placeholder="Search by restaurant name" value={text}
            onChange={(event) => change('q', event.target.value)} />
        </div>
        <label className="toggle">
          <input type="checkbox" checked={openOnly} onChange={(event) => change('open', event.target.checked ? '1' : '')} />Open now
        </label>
        <label className="toggle">
          <input type="checkbox" checked={bestFirst} onChange={(event) => change('sort', event.target.checked ? 'rating' : '')} />Top rated first
        </label>
      </div>
      {cuisines.length > 0 && (
        <Segments legend="Cuisine" name="cuisine" value={cuisine} onChange={(value) => change('cuisine', value)}
          options={[{ value: '', label: 'All cuisines' }, ...cuisines.map((name) => ({
            value: name, label: <><CuisinePhoto cuisine={name} sizes="28px" eager />{name}</>,
          }))]} />
      )}
      {failed && <ListMessage text="Could not load restaurants." action="Retry" onAction={retry} />}
      {!failed && !local.length && <ListMessage text="Loading restaurants…" />}
      {local.length > 0 && (
        <p className="list-count" role="status">
          {shown.length} {shown.length === 1 ? 'restaurant' : 'restaurants'}, {shown.filter(({ is_open }) => is_open).length} open now
        </p>
      )}
      {local.length > 0 && !shown.length && (
        <ListMessage text="Nothing here matches those filters." action={filtered ? 'Clear filters' : undefined} onAction={clear} />
      )}
      <ul className="restaurant-rows">
        {shown.map((restaurant, index) => (
          <li key={restaurant.id}>
            <Link className={restaurant.is_open ? 'restaurant-row' : 'restaurant-row is-closed'} to={`/restaurants/${restaurant.id}`}>
              <CuisinePhoto cuisine={restaurant.cuisine} place={placeAmong(local, restaurant)} sizes="124px" eager={index < 8} />
              <span className="restaurant-summary">
                <strong>{restaurant.name}</strong>
                <span>{restaurant.cuisine}</span>
                <span>{rated(restaurant.rating)}</span>
                <span className="hours">{restaurant.open_hours.replace('-', ' to ')}</span>
              </span>
              {!restaurant.is_open && <span className="closed-tag">Closed</span>}
            </Link>
          </li>
        ))}
      </ul>
      <CartBar />
    </main>
  )
}
