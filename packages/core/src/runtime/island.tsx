import { type ComponentType, createContext, createElement, useContext, useId } from 'react'
import { renderToString } from 'react-dom/server'

import { AssetsContext } from '@tsugo/core/runtime/assets'
import { assertPlain } from '@tsugo/core/runtime/plain'

const InsideIsland = createContext(false)

/** The build puts this around the component of each .client.tsx file, only on the server. */
export function island(name: string, Component: ComponentType<object>) {
  return function Island(props: object) {
    const id = useId()
    const assets = useContext(AssetsContext)
    const nested = useContext(InsideIsland)

    // The browser starts the outer island, and that one already contains this component.
    if (nested) return <Component {...props} />

    const src = assets.islands[name]

    if (!src) throw new Error(`The island ${name} has no script`)

    assertPlain(props, `<${name}>`)

    // A separate render gives the same useId values that the browser makes.
    const content = <InsideIsland value={true}><Component {...props} /></InsideIsland>
    const html = renderToString(content, { identifierPrefix: id })

    return (
      <>
        <script async type="module" src={src} />

        {createElement('tsugo-island', {
          // The element does not change the layout of the page.
          'style': { display: 'contents' },
          'data-name': name,
          'data-id': id,
          'data-props': JSON.stringify(props),
          'dangerouslySetInnerHTML': { __html: html },
        })}
      </>
    )
  }
}
