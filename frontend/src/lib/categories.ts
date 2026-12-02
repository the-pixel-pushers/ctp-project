import {
  Building2,
  Car,
  CircleHelp,
  FileText,
  Flower2,
  Mountain,
  PawPrint,
  Tag,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react'

/**
 * Content categories come from the backend's classification analyzer and are configurable there
 * (PHOTOSORT_CLASSIFY_CATEGORIES), so nothing here is an exhaustive list: unknown categories still
 * work, they just get the generic tag icon and an auto-generated label.
 */
export const UNCATEGORIZED = 'uncategorized'

export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  people: Users,
  animals: PawPrint,
  food: UtensilsCrossed,
  nature: Mountain,
  flowers: Flower2,
  city: Building2,
  vehicles: Car,
  documents: FileText,
  [UNCATEGORIZED]: CircleHelp,
}

/** Fallback icon for categories not in CATEGORY_ICONS. */
export const DEFAULT_CATEGORY_ICON: LucideIcon = Tag

/** 'wild_animals' -> 'Wild animals' */
export function categoryLabel(category: string): string {
  const words = category.replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Category names sorted by how many photos have them, most first; uncategorized always last. */
export function sortCategories(counts: Map<string, number>): string[] {
  return [...counts.keys()].sort((a, b) => {
    if (a === UNCATEGORIZED) return 1
    if (b === UNCATEGORIZED) return -1
    return (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b)
  })
}
