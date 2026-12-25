const counts: Record<string, number> = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, panch: 5, paanch: 5 }

// "Do" is a number in "do dosa" and "aur do idli", but not in "do you have dosa" or "add kar do".
const beforeCount = new Set(['aur', 'and', 'plus', 'with', 'bhai', 'mujhe', 'humein', 'add', 'order', 'please', 'want'])
const afterEnglishDo = new Set([
  'you', 'we', 'i', 'they', 'not', 'it', 'this', 'that', 'the', 'a', 'an', 'any', 'anything', 'some', 'something', 'your', 'these', 'those', 'have', 'include', 'please',
])

// The model reads "teen idli" as thirteen, so the numbers are worked out here and stated for it.
export function hindiCounts(message: string) {
  const words = message.toLowerCase().match(/\p{L}+|\d+|[,.!?\n]/gu) ?? []
  const found = words.filter((word, index) => {
    if (!Object.hasOwn(counts, word)) return false
    if (word !== 'do') return true
    const before = words[index - 1]
    const after = words[index + 1]
    return (!before || !/\p{L}|\d/u.test(before) || beforeCount.has(before)) &&
      Boolean(after && /\p{L}/u.test(after)) && !afterEnglishDo.has(after!)
  })
  return [...new Set(found)].map((word) => `${word} = ${counts[word]}`).join(', ')
}
