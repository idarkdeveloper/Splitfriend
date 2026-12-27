import type { Entry } from './money'

const WORDS: [string, string][] = [
  ['🛒', 'grocery groceries supermarket vegetables fruit milk eggs bread rice atta sabzi imtiaz carrefour metro naheed walmart tesco aldi lidl'],
  ['🍽️', 'dinner lunch breakfast brunch restaurant cafe coffee tea chai pizza burger biryani karahi bbq kfc mcdonalds foodpanda takeaway food snacks'],
  ['⛽', 'petrol fuel diesel cng gasoline pso shell'],
  ['🚗', 'taxi uber careem indrive yango rickshaw bus train toll parking cab lyft bykea'],
  ['🏠', 'rent landlord'],
  ['💡', 'electricity electric gas water bill bills utility utilities lesco'],
  ['📱', 'internet wifi mobile phone jazz zong telenor ufone ptcl sim recharge'],
  ['🛏️', 'hotel hostel airbnb guesthouse lodge'],
  ['🎬', 'movie cinema netflix spotify concert game bowling'],
  ['✈️', 'flight airline airport visa trip tour'],
  ['🎁', 'gift gifts present birthday eidi'],
  ['🛍️', 'shopping clothes shoes daraz amazon'],
  ['💊', 'doctor medicine pharmacy hospital clinic dentist'],
  ['🎓', 'school tuition books course fee fees university'],
  ['🧹', 'cleaning maid detergent furniture repair plumber electrician'],
  ['🐾', 'vet pet cat dog'],
  ['🏋️', 'gym cricket football futsal'],
]
const CATEGORY = new Map(WORDS.flatMap(([emoji, words]) => words.split(' ').map((w) => [w, emoji] as const)))

const norm = (s: string) => s.trim().toLowerCase()

/** A category for what is being typed: what you chose for the same description before, else a known word in it. */
export function guessCategory(description: string, past: Entry[]): string | undefined {
  const text = norm(description)
  if (!text) return undefined
  const same = past.filter((e) => e.kind === 'expense' && e.category && norm(e.description) === text).sort((a, b) => b.date.localeCompare(a.date))[0]
  if (same) return same.category
  for (const word of text.split(/[^\p{L}\p{N}]+/u)) if (CATEGORY.has(word)) return CATEGORY.get(word)
  return undefined
}

/** Up to five earlier descriptions that match what is typed so far: this group's first, then the most recent. */
export function suggestions(typed: string, past: Entry[], groupId: string): { description: string; category?: string }[] {
  const text = norm(typed)
  const seen = new Set<string>()
  return past
    .filter((e) => e.kind === 'expense')
    .sort((a, b) => Number(b.groupId === groupId) - Number(a.groupId === groupId) || b.date.localeCompare(a.date))
    .filter((e) => {
      const key = norm(e.description)
      if (key === text || !key.includes(text) || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 5)
    .map((e) => ({ description: e.description.trim(), category: e.category }))
}
