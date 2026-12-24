export const SLOT = 'tsugo-slot'

/** The children of an island: HTML of the server that the island can show, hide or move. */
export type Children = {
  html: string

  /** The places where the island shows them now. Only the browser fills it. */
  shown: Set<HTMLElement>
}
