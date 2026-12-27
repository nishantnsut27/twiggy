import { toDevanagari, toLatin } from 'hinglishify'

// Spelling for speech only. Keep menu names and the customer's words unchanged.
const food: Record<string, [string, string]> = {
  dosa: ['डोसा', 'dosa'], dosas: ['डोसे', 'dosas'], masala: ['मसाला', 'masala'],
  idli: ['इडली', 'iddly'], idlis: ['इडलियाँ', 'iddlies'], sambar: ['सांभर', 'saambaar'],
  paneer: ['पनीर', 'paneer'], biryani: ['बिरयानी', 'biryaani'], tikka: ['टिक्का', 'tikka'],
  chole: ['छोले', 'chholay'], bhature: ['भटूरे', 'bhatooray'], thali: ['थाली', 'thaali'],
  pav: ['पाव', 'paav'], bhaji: ['भाजी', 'bhaaji'], vada: ['वड़ा', 'vada'],
  pani: ['पानी', 'paani'], puri: ['पूरी', 'poori'], aloo: ['आलू', 'aaloo'],
  paratha: ['पराठा', 'paraatha'], chaat: ['चाट', 'chaat'], dal: ['दाल', 'daal'],
  makhani: ['मखनी', 'makhani'], khichdi: ['खिचड़ी', 'khichdi'], jeera: ['जीरा', 'jeera'],
  gulab: ['गुलाब', 'gulaab'], jamun: ['जामुन', 'jaamun'], rasmalai: ['रसमलाई', 'rasmalaai'],
}

const hindiWords: Record<string, string> = {
  chahiye: 'चाहिए', chahenge: 'चाहेंगे', hai: 'है', hain: 'हैं', teen: 'तीन', aur: 'और', mein: 'में',
  kar: 'कर', doon: 'दूँ', aapko: 'आपको', thoda: 'थोड़ा', add: 'ऐड',
  cart: 'कार्ट', order: 'ऑर्डर', butter: 'बटर', rupees: 'रुपये', genie: 'जीनी',
}
const englishVoice: Record<string, string> = {
  'दो': 'dough', 'तीन': 'teen', 'चाहिए': 'chaahiye', 'चाहिये': 'chaahiye', 'लिए': 'liye',
  'चाहेंगे': 'chaahen gay', 'में': 'mein', 'ऑर्डर': 'order', 'कार्ट': 'cart', 'बटर': 'butter',
  'रुपये': 'rupaye', 'रुपए': 'rupaye', 'सांबर': 'saambaar', 'पुरी': 'poori',
  chahenge: 'chaahen gay', chahiye: 'chaahiye',
}
for (const [hindi, spoken] of Object.values(food)) englishVoice[hindi] = spoken

export function spokenText(text: string, voiceLang: string) {
  const hindiVoice = /^hi\b/i.test(voiceLang)
  const hinglish = /[\u0900-\u097f]|\b(aap\w*|mujhe|kya|hain?|chahiye|chahenge|mein|aur|karna|aaj)\b/i.test(text)
  let phrase = text.replace(/\*\*|__|`/g, '').replace(/[०-९]/g, n => String(n.charCodeAt(0) - 0x966))
    .replace(/(\d),(?=\d{2,3}(?!\d))/g, '$1')
    .replace(/(?:₹|\b(?:INR|Rs)\.?\s*)\s*(\d+(?:\.\d+)?)/gi, (_, value) =>
      value + (hindiVoice ? ' रुपये' : Number(value) === 1 ? ' rupee' : ' rupees'))
    .replace(/(\d+)\s*[-–]\s*(\d+)\s*mins?\b/gi, hindiVoice ? '$1 से $2 मिनट' : '$1 to $2 minutes')
    .replace(/(\d+)\s*mins?\b/gi, (_, value) =>
      value + (hindiVoice ? ' मिनट' : value === '1' ? ' minute' : ' minutes'))
    .replace(/\bETA\b/g, 'estimated arrival')
    .replace(/\b(\d+)\s*[×x]\s*(?=\p{L})/gu, '$1 ')

  // The Hindi count in “do dosa” and the English verb in “do you” sound different.
  phrase = phrase.replace(/\bkar do\b/gi, 'kar दो').replace(/\bdo\b(?=\s+([a-z]+))/gi, (word, next) =>
    Object.hasOwn(food, next.toLowerCase()) ? 'दो' : word)
  if (hindiVoice && hinglish) phrase = toDevanagari(phrase, { strict: true })
  return phrase.replace(/[a-z]+|[\u0900-\u0963\u0970-\u097f]+/gi, word => {
    const key = word.toLowerCase()
    if (Object.hasOwn(food, key)) return food[key][hindiVoice ? 0 : 1]
    if (hindiVoice) return hinglish && Object.hasOwn(hindiWords, key) ? hindiWords[key] : word
    if (Object.hasOwn(englishVoice, key)) return englishVoice[key]
    return /[\u0900-\u097f]/.test(word) ? toLatin(word) : word
  }).replace(/।/g, '.')
}
