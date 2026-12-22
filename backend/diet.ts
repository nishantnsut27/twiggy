import type { Diet } from './profiles'

export type DietaryDish = {
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  allergens: string[]
}

export function matchesDiet(dish: DietaryDish, diet: Diet): boolean {
  switch (diet) {
    case 'veg': return dish.veg_type === 'veg'
    case 'eggetarian': return dish.veg_type !== 'nonveg'
    case 'jain': return dish.veg_type === 'veg' && dish.jain_friendly
    case 'nonveg': return true
  }
}

export function conflictsWithAllergens(dish: DietaryDish, allergens: readonly string[]): boolean {
  return (dish.veg_type === 'egg' && allergens.includes('egg')) ||
    dish.allergens.some((name) => allergens.includes(name))
}
