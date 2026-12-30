import type { ComponentType, ReactNode } from 'react'

import { PwaTags } from '@tsugo/core/pwa/tags'
import { type Assets, AssetsContext } from '@tsugo/core/runtime/assets'
import { type Collected, CollectedContext } from '@tsugo/core/runtime/collect'
import { toHtml } from '@tsugo/core/runtime/html'
import { viewOf, withLang } from '@tsugo/core/runtime/layer'
import { type Place, PlaceContext } from '@tsugo/core/runtime/place'
import { type Seo, withSeo } from '@tsugo/core/runtime/seo'
import type { ViewRoute } from '@tsugo/core/runtime/types'

type Options = { assets: Assets; status?: number }

type Ctx = { request: Request; params: Record<string, string>; url?: string }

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

  const collected: Collected = { head: new Set() }

  const html = await toHtml(
    <PlaceContext value={place}>
      <CollectedContext value={collected}>
        <WithAssets assets={assets}>{tree}</WithAssets>
      </CollectedContext>
    </PlaceContext>,
  )

  if (!/^(<!doctype html>)?<html[\s>]/i.test(html)) throw new Error('The first layout must render <html>')

  // An error page and the offline page are not for a search engine or a link.
  const isPublic = status === 200 && !pathname.startsWith('/_tsugo/')
  const seo = typeof route.view.seo === 'function' ? (route.view.seo as (data: object) => Seo | false)(props(data.at(-1))) : route.view.seo
  const shown = viewOf(ctx.request)
  const ofPlugins = shown?.head?.({ isPublic: isPublic && !(seo && seo.index === false) }) ?? ''

  // A function, because "$" in the text of a title has a meaning in replace().
  const complete = withLang(html, shown?.lang?.()).replace('</head>', end => [...collected.head].join('') + ofPlugins + end)

  const text = assets.seo && isPublic ? withSeo(complete, seo, assets.seo, { origin: ctx.url ?? new URL(ctx.request.url).origin, path: pathname }) : complete

  return new Response(text, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

/** React moves these links and scripts to the <head>. */
function WithAssets({ assets, children }: { assets: Assets; children: ReactNode }) {
  return (
    <AssetsContext value={assets}>
      {assets.css.map(href => <link key={href} rel="stylesheet" href={href} precedence="app" />)}

      {assets.scripts.map(({ src, attributes }) => <script key={src} async type="module" src={src} {...attributes} />)}

      {assets.pwa && <PwaTags {...assets.pwa} />}

      {children}
    </AssetsContext>
  )
}

function props(value: unknown): object {
  return value && typeof value === 'object' ? value : {}
}
