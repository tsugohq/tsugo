/** On the document: the islands start, stop, and get their new props. */
export const ISLANDS = 'tsugo:islands'

/** On the document: another script put a new page in the place of the old one. */
export const PAGE = 'tsugo:page'

/** On the document: tsugo dev changed the open page. */
export const HOT = 'tsugo:hot'

/** On the window: the address changed. history.pushState tells nobody. */
export const LOCATION = 'tsugo:location'

/** On the window: an island asks for another page. Without somebody who stops the event, the browser does a normal load. */
export const NAVIGATE = 'tsugo:navigate'

/** On the window: the page starts to wait for another one, or ends. */
export const NAVIGATION = 'tsugo:navigation'

/** An element of <head> with this attribute stays there when tsugo dev changes the page. */
export const KEEP = 'data-tsugo-keep'
