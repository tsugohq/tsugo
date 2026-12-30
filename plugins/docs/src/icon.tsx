import type { ContentPage } from '@tsugo/core'

import { type IconName, ICONS } from '@tsugo/plugins/docs/icons'

/** A drawing of our set, or a file of public/ if the name is an address such as "/icons/cart.svg". */
export function Icon({ name }: { name: IconName | `/${string}` }) {
  if (name.startsWith('/')) return <span className="docs-icon docs-icon-file" style={{ maskImage: `url(${JSON.stringify(name)})` }} aria-hidden="true" />

  return (
    <svg
      className="docs-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICONS[name as IconName] }}
    />
  )
}

/** The icon that a content file asks for with "icon: rocket". */
export function iconOf(page: ContentPage | undefined): IconName | `/${string}` | undefined {
  const name = page?.data.icon

  if (name === undefined || name === null) return undefined

  if (typeof name === 'string' && (name.startsWith('/') || Object.hasOwn(ICONS, name))) return name as IconName

  throw new Error(`${page!.path}: the icon "${name}" does not exist. Use an address such as "/icons/cart.svg", or one of: ${Object.keys(ICONS).join(', ')}`)
}
