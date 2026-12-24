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
  const style = new CSSStyleSheet()
  const message = document.createElement('pre')

  // A <style> would need a permission in the "csp" of the app.
  style.replaceSync(STYLE)
  root.adoptedStyleSheets = [style]

  message.textContent = text

  root.append(message)
  document.documentElement.append(element)
}

export function hideError() {
  document.querySelector(NAME)?.remove()
}
