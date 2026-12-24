import { type BrowserAdapter, type ProgressBar, session } from '@hotwired/turbo'

type Bar = ProgressBar & { stylesheetElement: HTMLStyleElement }

/** The bar of Turbo at the top of the page. */
export const bar = (session.adapter as BrowserAdapter).progressBar as Bar
