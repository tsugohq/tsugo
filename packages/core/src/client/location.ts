import { useContext, useMemo, useSyncExternalStore } from 'react'

import { LOCATION, NAVIGATE, NAVIGATION } from '@tsugo/core/client/events'
import { type Match, matchPath } from '@tsugo/core/client/match'
import { type Move, navigationNow, type NavigationState } from '@tsugo/core/client/navigation'
import { PlaceContext } from '@tsugo/core/runtime/place'
import { isCode } from '@tsugo/core/runtime/visit'

export type { Match } from '@tsugo/core/client/match'
export type { NavigationState } from '@tsugo/core/client/navigation'

export type Location = { pathname: string; search: string; hash: string }

type Value = string | number | null | undefined

/** The names that change. The other names of the address stay, and null removes a name. */
export type SearchChange = Record<string, Value | Value[]>

/** An address, as in a link, or a number of steps in the history: -1 is "back". */
export type Navigate = (to: string | number, options?: { replace?: boolean }) => void

const EVENTS = ['popstate', 'hashchange', LOCATION]

/** The address of the page. A component that uses it renders again when the address changes. */
export function useLocation(): Location {
  const place = useContext(PlaceContext)

  // The first render in the browser must give the same HTML as the server.
  const first = () => {
    place.isRead = true

    return place.address ?? addressNow()
  }

  const address = useSyncExternalStore(subscribe, addressNow, first)

  return useMemo(() => {
    const { pathname, search, hash } = new URL(address, 'http://localhost')

    return { pathname, search, hash }
  }, [address])
}

/** The parameters of the page: app/views/orders/[id].tsx has { id }. */
export function useParams<T extends Record<string, string> = Record<string, string>>(): T {
  return useContext(PlaceContext).params as T
}

/** The query of the address, and a function that changes it: const [params, setParams] = useSearchParams() */
export function useSearchParams(): [params: URLSearchParams, setParams: typeof setSearchParams] {
  const { search } = useLocation()

  return [useMemo(() => new URLSearchParams(search), [search]), setSearchParams]
}

/** Changes the query without a new page. The button "back" goes to the old one, but not with "replace". */
export function setSearchParams(change: SearchChange, { replace = false } = {}): void {
  const next = new URL(location.href)

  for (const [name, value] of Object.entries(change)) {
    next.searchParams.delete(name)

    for (const item of [value].flat()) {
      if (item !== null && item !== undefined && item !== '') next.searchParams.append(name, String(item))
    }
  }

  if (next.href === location.href) return

  history[replace ? 'replaceState' : 'pushState'](history.state, '', next)
  dispatchEvent(new Event(LOCATION))
}

/** The parameters of the address if it is like /orders/:id, or null. With /docs/*, also all that is below /docs. */
export function useMatch<Path extends `/${string}`>(pattern: Path): Match<Path> | null {
  const { pathname } = useLocation()

  return useMemo(() => matchPath(pattern, pathname), [pattern, pathname])
}

/** A function that opens a page, as a click on a link does: navigate('/orders'), or navigate(-1) for "back". */
export const useNavigate = (): Navigate => navigate

/** What the page waits for. It changes only with the plugin of Turbo, because without it the browser takes this page away. */
export function useNavigation(): { state: NavigationState } {
  return { state: useSyncExternalStore(subscribeToNavigation, navigationNow, () => 'idle') }
}

function navigate(to: string | number, { replace = false }: { replace?: boolean } = {}): void {
  if (typeof to === 'number') return history.go(to)

  const target = new URL(to, document.baseURI)

  if (isCode(target)) throw new Error('navigate() cannot open an address that starts with "javascript:"')

  const isOnPage = target.hash && withoutHash(target) === withoutHash(new URL(location.href))

  // The browser alone goes to a part of the same page.
  if (!isOnPage && !dispatchEvent(new CustomEvent<Move>(NAVIGATE, { detail: { href: target.href, replace }, cancelable: true }))) return

  location[replace ? 'replace' : 'assign'](target.href)
}

const withoutHash = ({ origin, pathname, search }: URL) => origin + pathname + search

const addressNow = () => location.pathname + location.search + location.hash

function subscribeToNavigation(onChange: () => void) {
  addEventListener(NAVIGATION, onChange)

  return () => removeEventListener(NAVIGATION, onChange)
}

function subscribe(onChange: () => void) {
  for (const name of EVENTS) addEventListener(name, onChange)

  return () => {
    for (const name of EVENTS) removeEventListener(name, onChange)
  }
}
