/** What a page says about itself, for search engines and for a link that a person shares. */
export type Seo = {
  title?: string
  description?: string

  /** The image of a shared link: '/orders.png', or a complete address. The default is public/share.png. */
  image?: string
  type?: 'website' | 'article'

  /** The main address of the page, if it has more than one. */
  canonical?: string

  /** With false, search engines do not show the page, and it is not in the sitemap. */
  index?: boolean
}

/** What a page exports with the name "seo". A function receives the data of `load`. */
export type SeoExport = Seo | false | ((data: never) => Seo | false)

/** The values that are the same for all the pages. */
export type SeoSite = {
  name: string

  /** Without it, only a page that exports "seo" gets the tags. */
  isAutomatic: boolean

  /** public/share.png or public/share.jpg. */
  share?: { src: string; width: number; height: number }
}

export const SEO_NAMES = ['title', 'description', 'image', 'type', 'canonical', 'index']

const TITLE = /<title[^>]*>([^<]*)<\/title>/i
const DESCRIPTION = /<meta [^>]*name="description"[^>]*>/i
const NO_INDEX = /<meta [^>]*name="robots"[^>]*content="[^"]*noindex/i

export const hidesFromSearch = (html: string) => NO_INDEX.test(html)

/** The name of a value that does not exist, such as "titel". */
export const unknownSeo = (seo: object) => Object.keys(seo).find(name => !SEO_NAMES.includes(name))

/** Adds the tags to the text before </head>. A tag that the page has stays, but the title and the description of "seo" replace it. */
export function withSeo(html: string, page: Seo | false | undefined, site: SeoSite, address: { origin: string; path: string }): string {
  if (page === false || (!page && !site.isAutomatic)) return html

  const seo = page ?? {}
  const unknown = unknownSeo(seo)

  if (unknown) throw new Error(`"seo" has no value "${unknown}". It can have: ${SEO_NAMES.join(', ')}`)

  const end = html.search(/<\/head>/i)

  let head = html.slice(0, end)

  if (seo.title !== undefined) head = put(head, TITLE, `<title>${escape(seo.title)}</title>`)

  if (seo.description !== undefined) head = put(head, DESCRIPTION, meta('name', 'description', escape(seo.description)))

  // These texts come from HTML, so they are already escaped.
  const title = TITLE.exec(head)?.[1]?.replaceAll('"', '&quot;')
  const description = /content="([^"]*)"/i.exec(DESCRIPTION.exec(head)?.[0] ?? '')?.[1]

  const complete = (link: string) => escape(new URL(link, address.origin).href)
  const canonical = complete(seo.canonical ?? address.path)
  const image = seo.image ?? site.share?.src
  const size = seo.image ? undefined : site.share
  const isHidden = seo.index === false || hidesFromSearch(head)

  const tags: Array<[mark: string, tag: string | false | undefined]> = [
    ['name="robots"', meta('name', 'robots', isHidden ? 'noindex' : 'max-image-preview:large, max-snippet:-1, max-video-preview:-1')],
    ['rel="canonical"', !isHidden && `<link rel="canonical" href="${canonical}"/>`],
    ['property="og:type"', meta('property', 'og:type', escape(seo.type ?? 'website'))],
    ['property="og:site_name"', meta('property', 'og:site_name', escape(site.name))],
    ['property="og:url"', meta('property', 'og:url', canonical)],
    ['property="og:title"', title && meta('property', 'og:title', title)],
    ['property="og:description"', description && meta('property', 'og:description', description)],
    ['property="og:image"', image && meta('property', 'og:image', complete(image)) + (size ? meta('property', 'og:image:width', size.width) + meta('property', 'og:image:height', size.height) : '')],

    // X reads the title, the description and the image from the og: tags.
    ['name="twitter:card"', meta('name', 'twitter:card', image ? 'summary_large_image' : 'summary')],
  ]

  const added = tags.map(([mark, tag]) => (tag && !head.includes(mark) ? tag : ''))

  return head + added.join('') + html.slice(end)
}

/** Replaces the tag, or adds it at the end. A function, because "$" has a meaning in replace(). */
const put = (head: string, tag: RegExp, text: string) => (tag.test(head) ? head.replace(tag, () => text) : head + text)

const meta = (kind: 'name' | 'property', name: string, content: string | number) => `<meta ${kind}="${name}" content="${content}"/>`

const escape = (text: string) => Bun.escapeHTML(text)
