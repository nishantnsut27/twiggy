// The dish that stands for a cuisine in each city. The first list is used wherever a city has no dish of its own.
const usual: Record<string, string> = {
  'South Indian': 'masala-dosa',
  'North Indian': 'paneer-butter-masala',
  Chinese: 'noodles',
  Biryani: 'veg-biryani',
  'Street Food': 'bhel-puri',
  Seafood: 'prawn-curry',
  Desserts: 'gulab-jamun',
  Healthy: 'quinoa-salad',
}

const local: Record<string, Record<string, string>> = {
  Bengaluru: { Chinese: 'manchurian', Desserts: 'rasmalai' },
  Chennai: { 'South Indian': 'medu-vada', Biryani: 'paneer-biryani', Healthy: 'sprouts-chaat' },
  Delhi: { 'North Indian': 'chole-bhature', Chinese: 'momos', 'Street Food': 'pani-puri', Seafood: 'fish-fry', Healthy: 'paneer-tikka-salad' },
  Hyderabad: { 'South Indian': 'idli', Seafood: 'crab-masala' },
  Mumbai: { 'South Indian': 'medu-vada', 'Street Food': 'pav-bhaji', Seafood: 'fish-fry', Healthy: 'sprouts-chaat' },
  Pune: { 'South Indian': 'idli', 'North Indian': 'aloo-paratha', Chinese: 'chilli-paneer', 'Street Food': 'vada-pav', Desserts: 'brownie' },
}

export const dishFor = (cuisine: string, city = '') => local[city]?.[cuisine] ?? usual[cuisine] ?? cuisine
