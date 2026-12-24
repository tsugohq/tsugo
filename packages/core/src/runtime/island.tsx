import { type ComponentType, createContext, createElement, type ReactNode, useContext, useId } from 'react'
import { renderToString } from 'react-dom/server'

import { AssetsContext } from '@tsugo/core/runtime/assets'
import { type Children, SLOT } from '@tsugo/core/runtime/children'
import { CollectedContext, takeHead } from '@tsugo/core/runtime/collect'
import { toHtml } from '@tsugo/core/runtime/html'
import { type Place, PlaceContext } from '@tsugo/core/runtime/place'
import { assertPlain, hasJsx } from '@tsugo/core/runtime/plain'
import { Slot } from '@tsugo/core/runtime/slot'

const InsideIsland = createContext(false)

/** The build puts this around the component of each .client.tsx or .web.tsx file, only on the server. */
export function island(name: string, Component: ComponentType<object>) {
  return function Island(all: { children?: ReactNode }) {
    const id = useId()
    const assets = useContext(AssetsContext)
    const nested = useContext(InsideIsland)
    const collected = useContext(CollectedContext)
    const { params, address } = useContext(PlaceContext)

    // The browser starts the outer island, and that one already contains this component.
    if (nested) return <Component {...all} />

    const src = assets.islands[name]

    if (!src) throw new Error(`The island ${name} has no script`)

    const { children, ...others } = all
    const props = hasJsx(children) ? others : all

    assertPlain(props, `<${name}>`)

    const scripts = new Set([src])

    if (props === all) return show(null)

    // The children are server code, so an island in them is a separate island.
    const ofServer = (
      <AssetsContext value={assets}>
        <CollectedContext value={{ head: collected.head, scripts }}>
          <PlaceContext value={{ params, address }}>{children}</PlaceContext>
        </CollectedContext>
      </AssetsContext>
    )

    return toHtml(ofServer, `${id}c`).then(html => show({ html: takeHead(html, collected), shown: new Set() }))

    function show(slot: Children | null) {
      const place: Place = { params, address }

      const content = (
        <InsideIsland value={true}>
          <PlaceContext value={place}>
            {slot ? createElement(Component, props, <Slot value={slot} />) : <Component {...props} />}
          </PlaceContext>
        </InsideIsland>
      )

      // A separate render gives the same useId values that the browser makes.
      const html = takeHead(renderToString(content, { identifierPrefix: id }), collected)
      const isHidden = slot && !html.includes(`<${SLOT} `)

      for (const script of scripts) collected.scripts?.add(script)

      return (
        <>
          {!collected.scripts && [...scripts].map(script => <script key={script} async type="module" src={script} />)}

          {createElement('tsugo-island', {
            // The element does not change the layout of the page.
            'style': { display: 'contents' },
            'data-name': name,
            'data-id': id,
            'data-props': JSON.stringify(props),
            'data-params': Object.keys(params).length ? JSON.stringify(params) : undefined,
            'data-address': place.isRead ? address : undefined,

            // A frame and a stream bring an island into an open page, and no script tag of <head>.
            'data-src': assets.scripts.length ? src : undefined,

            // A closed modal does not show its children, but the browser needs them later.
            'data-children': isHidden ? slot.html : undefined,
            'dangerouslySetInnerHTML': { __html: html },
          })}
        </>
      )
    }
  }
}
