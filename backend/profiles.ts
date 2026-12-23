import type { PoolClient } from 'pg'
import { pool } from './db'
import { ApiError, badInput, integer, record } from './http'
import { transaction } from './transaction'

export const diets = ['veg', 'eggetarian', 'jain', 'nonveg'] as const
export type Diet = typeof diets[number]

const cities = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']
export const knownAllergens = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut']
const profileFields = ['city', 'diet', 'allergens', 'budget', 'address', 'location']

export type Location = { lat: number; lng: number }
export type Profile = {
  city: string
  diet: Diet
  allergens: string[]
  budget: number | null
  address: string | null
  location: Location | null
}
type StoredProfile = Profile & { cart_version: string; order_budget: number | null }
type ProfileRow = Omit<StoredProfile, 'location'> & { lat: number | null; lng: number | null }

export function parseDiet(value: unknown): Diet {
  const diet = diets.find((candidate) => candidate === value)
  if (!diet) badInput('Diet must be veg, eggetarian, jain or nonveg.')
  return diet
}

function parseCity(value: unknown): string {
  if (typeof value !== 'string') badInput('Choose a catalogue city.')
  const city = cities.find((candidate) => candidate.toLowerCase() === value.trim().toLowerCase())
  if (!city) badInput('Choose a catalogue city.')
  return city
}

function parseAllergens(value: unknown): string[] {
  if (!Array.isArray(value)) badInput('Allergens must be an array.')
  return [...new Set(value.map((entry) => {
    if (typeof entry !== 'string') badInput('Allergens must use catalogue names.')
    const name = entry.trim().toLowerCase()
    if (!knownAllergens.includes(name)) badInput('Allergens must use catalogue names.')
    return name
  }))].sort()
}

function parseAddress(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 500 || value.includes('\0')) {
    badInput('Address must be null or 1 to 500 characters.')
  }
  return value.trim()
}

function parseLocation(value: unknown): Location | null {
  if (value === null) return null
  const { lat, lng } = record(value, ['lat', 'lng'])
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
      typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    badInput('Location must include valid lat and lng coordinates.')
  }
  return { lat, lng }
}

export function parseProfile(value: unknown, current?: Profile): Profile {
  const input = record(value, profileFields)
  if (current && !Object.keys(input).length) badInput('Provide at least one profile field.')

  const city = input.city === undefined && current ? current.city : parseCity(input.city)
  return {
    city,
    diet: input.diet === undefined && current ? current.diet : parseDiet(input.diet),
    allergens: input.allergens === undefined ? current?.allergens ?? [] : parseAllergens(input.allergens),
    budget: input.budget === undefined ? current?.budget ?? null : input.budget === null ? null : integer(input.budget, 'Budget'),
    address: input.address === undefined ? current?.address ?? null : parseAddress(input.address),
    location: input.location === undefined
      ? city === current?.city ? current.location : null
      : parseLocation(input.location),
  }
}

function values(profile: Profile) {
  return [
    profile.city, profile.diet, profile.allergens, profile.budget, profile.address,
    profile.location?.lat ?? null, profile.location?.lng ?? null,
  ]
}

export async function insertProfile(client: PoolClient, userId: string, profile: Profile) {
  await client.query(
    `INSERT INTO profiles (city, diet, allergens, budget, address, lat, lng, user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [...values(profile), userId],
  )
}

export async function loadProfile(client: PoolClient | typeof pool, userId: string, lock = false): Promise<StoredProfile> {
  const { rows: [row] } = await client.query<ProfileRow>(
    `SELECT city, diet, allergens, budget, address, lat, lng, cart_version, order_budget FROM profiles WHERE user_id = $1
     ${lock ? 'FOR UPDATE' : ''}`,
    [userId],
  )
  if (!row) throw new ApiError(404, 'profile_not_found', 'Profile not found.')
  const { lat, lng, ...profile } = row
  return { ...profile, location: lat === null || lng === null ? null : { lat, lng } }
}

export async function getProfile(userId: string): Promise<Profile> {
  const { city, diet, allergens, budget, address, location } = await loadProfile(pool, userId)
  return { city, diet, allergens, budget, address, location }
}

// From least to most restrictive. Each diet excludes everything the ones before it exclude.
const dietOrder: Diet[] = ['nonveg', 'eggetarian', 'veg', 'jain']

export function tightenProfile(userId: string, input: { allergens?: string[]; diet?: Diet }): Promise<Profile> {
  return changeProfile(userId, (current) => ({
    allergens: [...current.allergens, ...input.allergens ?? []],
    diet: input.diet && dietOrder.indexOf(input.diet) > dietOrder.indexOf(current.diet) ? input.diet : current.diet,
  }))
}

export function updateProfile(userId: string, input: unknown): Promise<Profile> {
  return changeProfile(userId, () => input)
}

async function changeProfile(userId: string, change: (current: Profile) => unknown): Promise<Profile> {
  return transaction(async (client) => {
    const current = await loadProfile(client, userId, true)
    const profile = parseProfile(change(current), current)
    await client.query(
      `UPDATE profiles SET city = $1, diet = $2, allergens = $3, budget = $4, address = $5, lat = $6, lng = $7,
        cart_version = cart_version + 1 WHERE user_id = $8`,
      [...values(profile), userId],
    )
    return profile
  })
}
