import {
  Baby, Banknote, Bed, Briefcase, Car, Clapperboard, Dumbbell, Ellipsis, Fuel, Gift, GraduationCap, Handshake, Heart, House, Lightbulb,
  PartyPopper, PawPrint, Pill, Plane, ReceiptText, ShoppingBag, ShoppingCart, Smartphone, SprayCan, TentTree, Mountain, Users, UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react'
import type { Entry } from './lib/money'

// Categories and groups are stored as emoji (older versions of the app read them that way) and drawn as icons.
const GLYPHS: Record<string, [icon: LucideIcon, name: string]> = {
  '🧾': [ReceiptText, 'General'],
  '🛒': [ShoppingCart, 'Groceries'],
  '🍽️': [UtensilsCrossed, 'Food'],
  '🚗': [Car, 'Transport'],
  '🏠': [House, 'Home'],
  '💡': [Lightbulb, 'Utilities'],
  '🛏️': [Bed, 'Lodging'],
  '🎬': [Clapperboard, 'Entertainment'],
  '✈️': [Plane, 'Travel'],
  '🎁': [Gift, 'Gifts'],
  '🛍️': [ShoppingBag, 'Shopping'],
  '⛽': [Fuel, 'Fuel'],
  '📱': [Smartphone, 'Phone'],
  '💊': [Pill, 'Health'],
  '🎓': [GraduationCap, 'Education'],
  '🧹': [SprayCan, 'Household'],
  '🧒': [Baby, 'Kids'],
  '🐾': [PawPrint, 'Pets'],
  '🏋️': [Dumbbell, 'Sports'],
  '💼': [Briefcase, 'Work'],
  '👥': [Users, 'People'],
  '🏕️': [TentTree, 'Camping'],
  '🏔️': [Mountain, 'Mountains'],
  '🎉': [PartyPopper, 'Party'],
  '❤️': [Heart, 'Couple'],
  '🤝': [Handshake, 'One to one'],
  '💸': [Banknote, 'Payment'],
  '➕': [Ellipsis, 'Other'],
}

export const glyphName = (emoji: string) => GLYPHS[emoji]?.[1] ?? 'General'

export function Glyph({ of, size = 20 }: { of?: string; size?: number }) {
  const Icon = (of && GLYPHS[of]?.[0]) || ReceiptText
  return <Icon size={size} strokeWidth={1.8} aria-hidden />
}

/** The icon for an expense's category, or for a payment. */
export const EntryGlyph = ({ entry, size }: { entry: Entry; size?: number }) => <Glyph of={entry.kind === 'payment' ? '💸' : entry.category} size={size} />
