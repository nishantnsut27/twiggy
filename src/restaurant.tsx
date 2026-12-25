import type { DietaryDish } from '../backend/diet'
import { CityNotice } from './browse'
import { AddControl, CartBar, NewCartDialog, type ChangeCart } from './cart'
import { DietMark, ListMessage, placeAmong, rated, rememberCity, rupees, Segments, useList, useRestaurants, type Restaurant } from './catalogue'
import { CuisinePhoto } from './cuisine-photo'
import { allergenNames, conflictWith, profileData, useCartChange } from './customer'
import { NotFound } from './not-found'
import { Link, loginPath, navigate, PageHeading, useLocation } from './router'
import { useToken } from './session'

type Dish = DietaryDish & { id: string; name: string; price: number; prep_minutes: number; spice_level: number; rating: number }
type Group = { name: string; dishes: { dish: Dish; size: string }[] }

const vegOptions = { veg: 'Veg', egg: 'Egg', nonveg: 'Non-veg' }

// "Masala Dosa (Combo)" and "Masala Dosa" are sizes of one dish. Repeated sizes keep their own row, price and ID.
function groupDishes(dishes: Dish[]) {
  const groups = new Map<string, Group>()
  for (const dish of dishes) {
    const [, name = dish.name, size = 'Standard'] = /^(.+) \((Regular|Special|Large|Combo)\)$/.exec(dish.name) ?? []
    const group = groups.get(name) ?? { name, dishes: [] }
    group.dishes.push({ dish, size })
    groups.set(name, group)
  }
  for (const { dishes: sizes } of groups.values()) sizes.sort((a, b) => a.dish.price - b.dish.price || b.dish.rating - a.dish.rating)
  return [...groups.values()]
}

function DishGroup({ group: { name, dishes }, restaurant, blocked, busy, onChange, onAskGenie }: {
  group: Group
  restaurant: Restaurant
  blocked: boolean
  busy: boolean
  onChange: ChangeCart
  onAskGenie: (message: string) => void
}) {
  const { address } = useLocation()
  const token = useToken()
  const { value: profile } = profileData.use()
  const contains = [...new Set(dishes.flatMap(({ dish }) => dish.allergens))]
  const conflicts = profile ? dishes.map(({ dish }) => conflictWith(dish, profile)) : []
  const shared = conflicts[0] && conflicts.every((conflict) => conflict === conflicts[0]) ? conflicts[0] : undefined
  const canOrder = restaurant.is_open && !blocked

  function logIn() {
    rememberCity(restaurant.city)
    navigate(loginPath(address))
  }

  return (
    <article className={canOrder ? 'dish-group' : 'dish-group is-readonly'}>
      <header>
        <DietMark type={dishes[0].dish.veg_type} />
        <h3>{name}</h3>
        {canOrder && !shared && (
          <button className="text-button" type="button" aria-label={`Ask Genie about ${name}`}
            onClick={() => onAskGenie(`I want ${name} from ${restaurant.name}`)}>Ask Genie</button>
        )}
        {shared
          ? <p className="dish-conflict">{shared}</p>
          : contains.length > 0 && <p>Contains {allergenNames(contains)}</p>}
      </header>
      <ul>
        {dishes.map(({ dish, size }, index) => (
          <li key={dish.id}>
            <span className="dish-size">{size}</span>
            <span className="dish-details">{dish.prep_minutes} min · Spice {dish.spice_level}/5 · {rated(dish.rating)}</span>
            {conflicts[index] && !shared && <span className="dish-conflict">{conflicts[index]}</span>}
            <span className="dish-price">{rupees.format(dish.price)}</span>
            {canOrder && (conflicts[index]
              ? <button className="action-button" type="button" disabled aria-label={`${dish.name} cannot be added`}>Add</button>
              : token
                ? <AddControl id={dish.id} name={dish.name} price={dish.price} busy={busy || !profile} onChange={onChange} />
                : <button className="action-button" type="button" aria-label={`Log in to add ${dish.name}, ${rupees.format(dish.price)}`}
                    onClick={logIn}>Add</button>)}
          </li>
        ))}
      </ul>
    </article>
  )
}

function Menu({ restaurant, blocked, onAskGenie }: { restaurant: Restaurant; blocked: boolean; onAskGenie: (message: string) => void }) {
  const { pathname, query } = useLocation()
  const { items, failed, retry } = useList<Dish>(`/api/restaurants/${restaurant.id}/menu`)
  const { saving, problem, notice, clash, change, keepCart, startNewCart } = useCartChange()
  const kinds = Object.entries(vegOptions).filter(([type]) => items?.some((dish) => dish.veg_type === type))
  const kind = kinds.find(([type]) => type === query.get('type'))?.[0] ?? ''
  const groups = groupDishes(items?.filter((dish) => !kind || dish.veg_type === kind) ?? [])

  return (
    <section className="menu" aria-labelledby="menu-heading">
      <div className="menu-toolbar">
        <h2 id="menu-heading">Menu</h2>
        {items && <p className="list-count" role="status">{groups.length} {groups.length === 1 ? 'dish' : 'dishes'}</p>}
        {kinds.length > 1 && (
          <Segments legend="Menu filter" name="menu-filter" value={kind}
            onChange={(value) => navigate(value ? `${pathname}?type=${value}` : pathname, { replace: true })}
            options={[{ value: '', label: 'All' }, ...kinds.map(([type, label]) => ({
              value: type, label: <><span className={`diet-mark is-${type}`} aria-hidden="true" />{label}</>,
            }))]} />
        )}
      </div>
      {!items && !failed && <ListMessage text="Loading menu…" />}
      {failed && <ListMessage text="Could not load the menu." action="Retry menu" onAction={retry} />}
      <div className="dish-groups">
        {groups.map((group) => (
          <DishGroup key={group.name} group={group} restaurant={restaurant} blocked={blocked} busy={saving}
            onChange={(next) => void change(next)} onAskGenie={onAskGenie} />
        ))}
      </div>
      <NewCartDialog clash={clash} onKeep={keepCart} onReplace={() => void startNewCart()} />
      <p className="sr-only" role="status">{notice}</p>
      {problem && <p className="menu-problem" role="alert">{problem}</p>}
    </section>
  )
}

export function RestaurantPage({ id, onAskGenie }: { id: string; onAskGenie: (message: string) => void }) {
  const { items, failed, retry } = useRestaurants()
  const { value: profile } = profileData.use()
  const restaurant = items?.find((entry) => entry.id === id)
  if (items && !restaurant) return <NotFound what="restaurant" />
  if (!restaurant) {
    return (
      <main className="restaurant">
        <ListMessage text={failed ? 'Could not load this restaurant.' : 'Loading restaurant…'} action={failed ? 'Retry' : undefined} onAction={retry} />
      </main>
    )
  }
  const { name, city, cuisine, rating, open_hours, is_open } = restaurant
  const elsewhere = Boolean(profile && profile.city !== city)
  return (
    <main className="restaurant">
      <Link className="text-link" to={`/restaurants?${new URLSearchParams({ city })}`}>All restaurants in {city}</Link>
      <div className="menu-banner" data-cuisine={cuisine}>
        <CuisinePhoto cuisine={cuisine} place={placeAmong(items!, restaurant)} sizes="(max-width: 760px) 100vw, 860px" eager />
        <div className="menu-banner-content">
          <PageHeading title={name}>{name}</PageHeading>
          <p>{cuisine} · {rated(rating)} · <span className="hours">{open_hours.replace('-', ' to ')}</span></p>
          {!is_open && <p className="closed-note">Closed right now. You can read the menu but not order.</p>}
        </div>
      </div>
      {elsewhere && <CityNotice city={city} profileCity={profile!.city} />}
      <Menu restaurant={restaurant} blocked={elsewhere} onAskGenie={onAskGenie} />
      <CartBar />
    </main>
  )
}
