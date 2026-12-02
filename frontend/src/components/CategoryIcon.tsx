import { createElement } from 'react'
import type { LucideProps } from 'lucide-react'
import { CATEGORY_ICONS, DEFAULT_CATEGORY_ICON } from '../lib/categories'

/** Icon for a content category; unknown categories get a generic tag. */
export function CategoryIcon({ category, ...props }: LucideProps & { category: string }) {
  return createElement(CATEGORY_ICONS[category] ?? DEFAULT_CATEGORY_ICON, props)
}
