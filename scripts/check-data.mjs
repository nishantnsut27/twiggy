import { loadCatalogue, loadRecords } from '../backend/catalogue-data.mjs'

const [{ restaurants, dishes }, intents] = await Promise.all([
  loadCatalogue(),
  loadRecords('intents', 40),
])

console.log(`Dataset valid: ${restaurants.length} restaurants, ${dishes.length} dishes, ${intents.length} intents.`)
