import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { type Bundle, PUBLIC_PATH } from '@tsugo/core/build/bundle'
import type { LoadedConfig } from '@tsugo/core/config/load'
import { TsugoError } from '@tsugo/core/errors'
import { MANIFEST, type PwaHead, WORKER } from '@tsugo/core/pwa/head'
import { codeOf, REMOVE_WORKER, START_WORKER, workerFile } from '@tsugo/core/pwa/worker'

const ICON = 'public/icon.png'
const MASKABLE = 'public/icon-maskable.png'
const SVG = 'public/icon.svg'

const SMALLEST = 512

export type Pwa = {
  /** Without it, the app is not a PWA. */
  head?: PwaHead

  /** Images and scripts, with a hash in the name. */
  files: Bundle['files']

  /** The manifest and the worker, at the root of the site. */
  extras: Record<string, string>
}

/** An app with public/icon.png is a PWA. The other sizes come from that image. */
export async function buildPwa(root: string, config: LoadedConfig, { assets, entry }: Pick<Bundle, 'assets' | 'entry'>): Promise<Pwa> {
  const { name, lang, pwa, plugins } = config
  const needsPwa = plugins.find(({ worker }) => worker)

  if (needsPwa && (pwa === false || !existsSync(join(root, ICON)))) throw new TsugoError(`The plugin "${needsPwa.name}" is for a PWA, and this app is not one. ${pwa === false ? 'Remove "pwa: false" from the config.' : `Add ${ICON}, a square PNG of ${SMALLEST} pixels or more.`}`)

  if (pwa === false) return { files: [], extras: { [WORKER]: REMOVE_WORKER } }

  if (!existsSync(join(root, ICON))) {
    if (pwa) throw new TsugoError(`The config has "pwa", but there is no ${ICON}. It must be a square PNG of ${SMALLEST} pixels or more.`)

    return { files: [], extras: {} }
  }

  const { shortName = name, description, color, background, display, start, statusBar } = pwa ?? DEFAULTS
  const files: Bundle['files'] = []

  const add = (label: string, ending: string, content: Blob, bytes: ArrayBuffer) => {
    const file = `${label}-${Bun.hash(bytes).toString(36).slice(0, 8)}.${ending}`

    files.push({ name: file, content })

    return PUBLIC_PATH + file
  }

  const resize = async (source: string, label: string, size: number) => {
    const bytes = await resizeIcon(root, source, size)

    return add(label, 'png', new Blob([bytes], { type: 'image/png' }), bytes.buffer)
  }

  const copy = async (source: string, label: string, ending: string) => {
    const content = Bun.file(join(root, source))

    return add(label, ending, content, await content.arrayBuffer())
  }

  const maskable = existsSync(join(root, MASKABLE)) ? MASKABLE : undefined

  const [small, large, apple, full] = await Promise.all([
    resize(ICON, 'icon-192', 192),
    resize(ICON, 'icon-512', 512),
    resize(maskable ?? ICON, 'icon-apple', 180),
    maskable && resize(maskable, 'icon-maskable', 512),
  ])

  const svg = existsSync(join(root, SVG)) ? await copy(SVG, 'icon', 'svg') : undefined
  const script = add('pwa', 'js', new Blob([START_WORKER], { type: 'text/javascript' }), new TextEncoder().encode(START_WORKER).buffer)

  const manifest = {
    id: '/',
    name,
    short_name: shortName,
    description,
    lang,
    start_url: start,
    scope: '/',
    display,
    theme_color: typeof color === 'object' ? color.light : color,
    background_color: background,

    icons: [
      { src: small, sizes: '192x192', type: 'image/png' },
      { src: large, sizes: '512x512', type: 'image/png' },
      ...(full ? [{ src: full, sizes: '512x512', type: 'image/png', purpose: 'maskable' }] : []),
    ],
  }

  // A new build makes a new worker, which then saves the new offline page.
  const version = Bun.hash(JSON.stringify([entry.split('/').at(-1), assets, files.map(({ name }) => name)])).toString(36)

  return {
    files,
    extras: { [MANIFEST]: JSON.stringify(manifest, null, 2), [WORKER]: workerFile(version, PUBLIC_PATH, assets.css) + codeOf(plugins) },
    head: { name: shortName, icon: small, svg, apple, colors: colorsOf(color), statusBar, script },
  }
}

type Values = Exclude<LoadedConfig['pwa'], false | undefined>

/** The values of an app that has an icon and no "pwa" in the config. */
const DEFAULTS: Values = { background: '#ffffff', display: 'standalone', start: '/', statusBar: 'default' }

function colorsOf(color: Values['color']): PwaHead['colors'] {
  if (!color) return []

  if (typeof color === 'string') return [{ value: color }]

  return [
    { value: color.light, media: '(prefers-color-scheme: light)' },
    { value: color.dark, media: '(prefers-color-scheme: dark)' },
  ]
}

async function resizeIcon(root: string, file: string, size: number): Promise<Uint8Array<ArrayBuffer>> {
  const image = new Bun.Image(await Bun.file(join(root, file)).arrayBuffer())
  const info = await image.metadata().catch(() => null)

  if (info?.format !== 'png' || info.width !== info.height || info.width < SMALLEST) {
    const found = info ? `This one is a ${info.format} of ${info.width} × ${info.height}.` : 'This file is not an image.'

    throw new TsugoError(`${file} must be a square PNG of ${SMALLEST} pixels or more. ${found} If the app is not a PWA, write "pwa: false" in the config.`)
  }

  return new Uint8Array(await image.resize(size, size).png().bytes())
}
