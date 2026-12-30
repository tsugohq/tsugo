import { TsugoError } from '@tsugo/core/errors'
import { toHtml } from '@tsugo/core/runtime/html'
import type { Outage } from '@tsugo/core/runtime/types'

/** The HTML of _502.tsx or _504.tsx. "head" has the styles: a link in dev, and the text of the CSS in a build. */
export async function outagePage({ file, Page }: Outage, head: string): Promise<string> {
  const html = await toHtml(<Page />).catch(cause => {
    throw new TsugoError(`${file} does not render. The build makes it one time, so it can have no island and no data of a request:\n  ${cause instanceof Error ? cause.message : cause}`)
  })

  if (!/^(<!doctype html>)?<html[\s>]/i.test(html) || !html.includes('</head>')) {
    throw new TsugoError(`${file} must render <html> with a <head>. It has no layout, because the server does not answer when a person sees this page.`)
  }

  return html.replace('</head>', end => head + end)
}
