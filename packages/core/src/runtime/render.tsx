import type { ComponentType, ReactNode } from 'react'
import { renderToReadableStream } from 'react-dom/server'

import { PwaTags } from '@tsugo/core/pwa/tags'
import { type Assets, AssetsContext } from '@tsugo/core/runtime/assets'
import { type Place, PlaceContext } from '@tsugo/core/runtime/place'
import type { ViewRoute } from '@tsugo/core/runtime/types'

type Options = { assets: Assets; status?: number }

type Ctx = { request: Request; params: Record<string, string> }

/** Loads the data of the layouts and of the page in parallel, then renders the HTML. */
export async function render(route: Pick<ViewRoute, 'view' | 'layouts'>, ctx: Ctx, options: Options): Promise<Response> {
  const { assets, status = 200 } = options
  const parts = [...route.layouts, route.view]
  const data = await Promise.all(parts.map(part => part.load?.(ctx)))
  const stop = data.find(value => value instanceof Response)

  if (stop) return stop

  const View = route.view.default as ComponentType<object>
  const page = <View {...props(data.at(-1))} />

  const tree = route.layouts.reduceRight<ReactNode>((children, layout, i) => {
    const Layout = layout.default

    return <Layout {...props(data[i])}>{children}</Layout>
  }, page)

  const { pathname, search } = new URL(ctx.request.url)
  const place: Place = { params: ctx.params, address: pathname + search }

  return new Response(await toHtml(<PlaceContext value={place}><WithAssets assets={assets}>{tree}</WithAssets></PlaceContext>), {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

/** React moves these links to the <head>. */
function WithAssets({ assets, children }: { assets: Assets; children: ReactNode }) {
  return (
    <AssetsContext value={assets}>
      {assets.css.map(href => <link key={href} rel="stylesheet" href={href} precedence="app" />)}

      {assets.pwa && <PwaTags {...assets.pwa} />}

      {children}
    </AssetsContext>
  )
}

/** Waits for the complete page. An error in any component stops it. */
async function toHtml(document: ReactNode): Promise<string> {
  const errors: unknown[] = []
  const stream = await renderToReadableStream(document, { onError: error => void errors.push(error) })

  await stream.allReady

  const html = await new Response(stream).text()

  if (errors.length) throw errors[0]

  if (!/^(<!doctype html>)?<html[\s>]/i.test(html)) {
    throw new Error('The first layout must render <html>')
  }

  return html
}

function props(value: unknown): object {
  return value && typeof value === 'object' ? value : {}
}
