/** What each page says about the installed app. */
export type PwaHead = {
  name: string

  /** Addresses of the images. */
  icon: string
  svg?: string
  apple: string

  /** One color, or one for each theme of the device. */
  colors: Array<{ value: string; media?: string }>
  statusBar: string

  /** Starts the worker. In development there is no worker. */
  script?: string
}

export const MANIFEST = 'manifest.webmanifest'
export const WORKER = 'sw.js'
export const OFFLINE = '/_offline'
