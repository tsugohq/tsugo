import type { BunPlugin } from 'bun'

import type { ContentPage } from '@tsugo/core/content/types'

export type Site = { name: string; url: string; content: ContentPage[] }

/** A plugin adds only these things. It cannot change the core. */
export type Plugin = {
  name: string

  /** A layout for the content pages of an address. `file` is an absolute path. With `ownsTitle`, the layout writes the title of the page. */
  layouts?: Array<{ path: string; file: string; options?: object; ownsTitle?: boolean }>

  /** Files with components that all the .mdx pages can use. Absolute paths. */
  components?: string[]

  /** More files for the site, for example a search index. The key is the address, without the first "/". */
  files?: (site: Site) => Record<string, string>

  /** JavaScript for the service worker, for example what it does with a push message. The app must be a PWA. */
  worker?: string

  /** The text of each <script> without a file that the plugin puts in a page. With "csp", a browser runs only these. */
  scripts?: string[]

  /** The text of each <style> that a script of the plugin adds to a page, for the same reason. */
  styles?: string[]

  /** A script for the browser that runs on each page. `file` is an absolute path, and `attributes` are for its tag. */
  client?: { file: string; attributes?: Record<string, string> }

  /** The content type of the JSX that an action returns. A form in a browser that does not accept it goes back to its page. */
  jsxType?: string

  /** Plugins for the bundler of Bun, for example Tailwind. */
  bundler?: BunPlugin[]
}
