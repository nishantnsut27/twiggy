import type { Profile } from '../profiles'

const allergenWords: Record<string, string> = {
  dairy: 'dairy|milk', egg: 'eggs?|anda', gluten: 'gluten', peanut: 'peanuts?', shellfish: 'shellfish|prawns?|shrimps?|crabs?', soy: 'soya?', tree_nut: 'tree nuts?|cashews?|almonds?',
}
const dietWords = /\b(jain|veg|vegetarian|vegan|non-?veg|eggetarian)\b/i

const avoids = (words: string) => new RegExp(`\\b(no|without|bina|not|avoid|skip)\\s+(any\\s+)?(${words})\\b|\\b(${words})[ -]?(free|allerg\\w*)\\b|\\ballergic\\b`, 'i')

// Something the customer asks for although their saved allergies exclude it, such as "egg fried rice" with an egg allergy.
export function excludedWish(message: string, profile: Profile): string | undefined {
  return profile.allergens.find((name) => {
    const words = allergenWords[name]
    return words && new RegExp(`\\b(${words})\\b`, 'i').test(message) && !avoids(words).test(message)
  })?.replace('_', ' ')
}

// The model sometimes answers "jain food, gluten free" with a question, although that is enough to search on.
export function givesDietOrAllergy(message: string) {
  return dietWords.test(message) || Object.values(allergenWords).some((words) => avoids(words).test(message))
}
