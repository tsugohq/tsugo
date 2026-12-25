import { session, type Visit } from '@hotwired/turbo'

type Options = { method?: string; scroll?: string }

type Real = { recentRequests: Set<string>; navigator: { currentVisit?: Visit }; visit: (address: string, options: object) => void }

const turbo = session as unknown as Real

/** Milliseconds. More than one refresh in this time is one page load. */
const JOIN = 150
const AGAIN = 50

let next: Options | undefined
let timer: ReturnType<typeof setTimeout> | undefined

/**
 * Loads the page again and changes only its different parts. Turbo ignores a refresh while a page loads, so the last change
 * of many would not show. And a refresh stops a form that waits for its answer. So this one waits for the two.
 */
export function refreshPage(options: Options = {}) {
  next = options
  timer ??= setTimeout(run, JOIN)
}

function run() {
  timer = undefined

  if (turbo.navigator.currentVisit || document.querySelector('form[aria-busy="true"]')) {
    timer = setTimeout(run, AGAIN)

    return
  }

  const { method = settingOf('method') ?? 'morph', scroll = settingOf('scroll') ?? 'preserve' } = next!

  turbo.visit(document.baseURI, { action: 'replace', shouldCacheSnapshot: false, refresh: { method, scroll } })
}

/** The page can choose for all its refreshes: <meta name="turbo-refresh-method" content="replace" />. */
const settingOf = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="turbo-refresh-${name}"]`)?.content

/** All the <turbo-stream action="refresh"> use it, from a channel or from an action. */
export function followRefreshes() {
  document.addEventListener('turbo:before-stream-render', event => {
    const { newStream } = event.detail

    if (newStream.action !== 'refresh') return

    event.preventDefault()
    newStream.remove()

    const read = (name: string) => newStream.getAttribute(name) ?? undefined
    const person = read('request-id')

    // This browser made the change, and has its answer.
    if (!person || !turbo.recentRequests.has(person)) refreshPage({ method: read('method'), scroll: read('scroll') })
  })
}
