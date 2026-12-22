import { MANIFEST, type PwaHead } from '@tsugo/core/pwa/head'

/** React moves these to the <head>. */
export function PwaTags({ name, icon, svg, apple, colors, statusBar, script }: PwaHead) {
  return (
    <>
      <link rel="manifest" href={`/${MANIFEST}`} />

      <link rel="icon" type="image/png" sizes="192x192" href={icon} />
      {svg && <link rel="icon" type="image/svg+xml" href={svg} />}
      <link rel="apple-touch-icon" href={apple} />

      {colors.map(({ value, media }) => <meta key={value + media} name="theme-color" content={value} media={media} />)}

      <meta name="mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-title" content={name} />
      <meta name="apple-mobile-web-app-status-bar-style" content={statusBar} />

      {script && <script async src={script} />}
    </>
  )
}
