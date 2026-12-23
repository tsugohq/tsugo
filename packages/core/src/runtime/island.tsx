import { type ComponentType, createContext, createElement, useContext, useId } from 'react'
import { renderToString } from 'react-dom/server'

import { AssetsContext } from '@tsugo/core/runtime/assets'
import { type Place, PlaceContext } from '@tsugo/core/runtime/place'
import { assertPlain } from '@tsugo/core/runtime/plain'

const InsideIsland = createContext(false)

/** The build puts this around the component of each .client.tsx or .web.tsx file, only on the server. */
export function island(name: string, Component: ComponentType<object>) {
  return function Island(props: object) {
    const id = useId()
    const assets = useContext(AssetsContext)
    const nested = useContext(InsideIsland)
    const { params, address } = useContext(PlaceContext)

    // The browser starts the outer island, and that one already contains this component.
    if (nested) return <Component {...props} />

    const src = assets.islands[name]

    if (!src) throw new Error(`The island ${name} has no script`)

    assertPlain(props, `<${name}>`)

    const place: Place = { params, address }

    const content = (
      <InsideIsland value={true}>
        <PlaceContext value={place}><Component {...props} /></PlaceContext>
      </InsideIsland>
    )

    // A separate render gives the same useId values that the browser makes.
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
          'data-params': Object.keys(params).length ? JSON.stringify(params) : undefined,
          'data-address': place.isRead ? address : undefined,
          'dangerouslySetInnerHTML': { __html: html },
        })}
      </>
    )
  }
}
