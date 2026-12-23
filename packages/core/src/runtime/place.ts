import { createContext } from 'react'

/** Where the page is. The server gives it to an island for the first render, and then the browser knows it. */
export type Place = {
  params: Record<string, string>

  /** The path and the query. A page of a static site has no query on the server. */
  address?: string

  /** True after a component read the address. The other islands do not send it. */
  isRead?: boolean
}

export const PlaceContext = createContext<Place>({ params: {} })
