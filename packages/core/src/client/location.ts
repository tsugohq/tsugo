import { useContext, useMemo, useSyncExternalStore } from 'react'

import { PlaceContext } from '@tsugo/core/runtime/place'

export type Location = { pathname: string; search: string; hash: string }

type Value = string | number | null | undefined

/** The names that change. The other names of the address stay, and null removes a name. */
export type SearchChange = Record<string, Value | Value[]>

/** history.pushState tells nobody, so setSearchParams sends this event to the other islands. */
const CHANGED = 'tsugo:location'
const EVENTS = ['popstate', 'hashchange', CHANGED]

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
  dispatchEvent(new Event(CHANGED))
}

const addressNow = () => location.pathname + location.search + location.hash

function subscribe(onChange: () => void) {
  for (const name of EVENTS) addEventListener(name, onChange)

  return () => {
    for (const name of EVENTS) removeEventListener(name, onChange)
  }
}
