import type { ComponentType, ReactNode } from 'react'
import { renderToReadableStream } from 'react-dom/server'

import { type Assets, AssetsContext } from '#tsugo/runtime/assets'
import type { Load, ViewRoute } from '#tsugo/runtime/types'

type Options = { lang: string; assets: Assets; status?: number }

/** Loads the data of the layouts and of the page in parallel, then renders the HTML. */
export async function render(route: Omit<ViewRoute, 'path'>, ctx: Load, options: Options): Promise<Response> {
  const { lang, assets, status = 200 } = options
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

  const document = route.layouts.length ? tree : <Document lang={lang}>{tree}</Document>

  return new Response(await toHtml(<WithAssets assets={assets}>{document}</WithAssets>), {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

/** React moves these links to the <head>. */
function WithAssets({ assets, children }: { assets: Assets; children: ReactNode }) {
  return (
    <AssetsContext value={assets}>
      {assets.css.map(href => <link key={href} rel="stylesheet" href={href} precedence="app" />)}

      {children}
    </AssetsContext>
  )
}

/** The document of an app that has no layout. */
function Document({ lang, children }: { lang: string; children: ReactNode }) {
  return (
    <html lang={lang}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>

      <body>{children}</body>
    </html>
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
