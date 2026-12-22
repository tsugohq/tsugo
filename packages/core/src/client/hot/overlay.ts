const NAME = 'tsugo-error'

const STYLE = `
  :host { position: fixed; inset: 0; z-index: 2147483647; overflow: auto; background: rgb(28 25 23 / 96%) }
  pre { margin: 0; padding: 2rem 1.25rem; font: 14px/1.6 ui-monospace, monospace; color: #fecaca; white-space: pre-wrap; overflow-wrap: anywhere }
`

/** Shows an error above the page. The page stays below it, with its state. */
export function showError(text: string) {
  hideError()

  const element = document.createElement(NAME)
  const root = element.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  const message = document.createElement('pre')

  style.textContent = STYLE
  message.textContent = text

  root.append(style, message)
  document.documentElement.append(element)
}

export function hideError() {
  document.querySelector(NAME)?.remove()
}
