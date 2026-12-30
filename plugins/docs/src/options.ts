import type { Assistant } from '@tsugo/plugins/docs/assistants'

export type Link = { title: string; href: string }

export type Brand = {
  name: string

  /** The address of an image, for example '/logo.svg'. It replaces the name. */
  logo?: string

  /** The logo for the dark mode. */
  logoDark?: string

  /** The page that the brand opens. */
  href?: string
  version?: string
}

/** The words of the interface. The default is English. */
export type Labels = {
  search: string

  /** All the sections, in the filter of the search. */
  all: string
  noResults: string
  searchError: string
  menu: string
  contents: string

  /** The title of the pages that are in no folder. */
  start: string

  /** The first word of the place of a page: Docs / Guides / Pages. */
  home: string

  /** The index page of a folder, in the menu. */
  overview: string
  copy: string
  copyMarkdown: string
  viewMarkdown: string

  /** The menu with the assistants. */
  openIn: string

  /** The question that an assistant opens with. {url} is the address of the text of the page. */
  question: string

  /** The link to the file of the page, for example on GitHub. */
  edit: string
  filter: string
  mode: string
  previous: string
  next: string
}

export const LABELS: Labels = {
  search: 'Search',
  all: 'All',
  noResults: 'No results for',
  searchError: 'The search is not available. Try again.',
  menu: 'Menu',
  contents: 'On this page',
  start: 'Getting started',
  home: 'Docs',
  overview: 'Overview',
  copy: 'Copy page',
  copyMarkdown: 'Copy as Markdown',
  viewMarkdown: 'View as Markdown',
  openIn: 'Open in',
  question: 'Read {url}, and then help me with my questions about it.',
  edit: 'Edit this page',
  filter: 'Filter the menu',
  mode: 'Change between light and dark',
  previous: 'Previous',
  next: 'Next',
}

export const TEMPLATES = ['sidebar', 'topbar'] as const
export const THEMES = ['stone', 'violet', 'navy', 'paper'] as const
export const MODES = ['system', 'light', 'dark'] as const
export const ALIGNS = ['center', 'left'] as const
export const ICON_PLACES = ['folders', 'all'] as const

export type DocsOptions = {
  /** The address of the documentation. Its files are in the same folder of content/. */
  path?: string

  /** sidebar: all the pages at the left. topbar: one tab for each first folder. */
  template?: (typeof TEMPLATES)[number]

  /** The colors. Each one has a light and a dark version. */
  theme?: (typeof THEMES)[number]

  /** "system" follows the device, and lets the person change it. */
  mode?: (typeof MODES)[number]

  /** The place of the text on a wide screen. The default is "center". */
  align?: (typeof ALIGNS)[number]

  /** The icons in the menu: only on the first folders, or on all the lines. The default is "folders". */
  icons?: (typeof ICON_PLACES)[number]

  /** The place of the page above its title: Docs / Guides / Pages. The default is true. */
  breadcrumb?: boolean

  /** Each page is also a text at its address with ".md", with links to copy it and to see it. The default is true. */
  markdown?: boolean

  /** The assistants in the menu "Open in", which open with a question about the page. The default is all, and [] has no menu. It needs "markdown". */
  assistants?: Assistant[]

  /** A folder without an index page, or with an empty one, shows a card for each of its pages. The default is true. */
  overview?: boolean

  /** A field above the menu that hides the other lines. The key "/" goes to it. The default is false. */
  filter?: boolean

  /** The address of the folder of the app where a person can change a file: 'https://github.com/acme/site/edit/main'. */
  edit?: string

  brand?: Brand
  links?: Link[]

  /** The most important link, for example to install or to sign in. */
  action?: Link

  /** A small text at the end of the menu, for example the version of the build. */
  note?: string
  labels?: Partial<Labels>

  /** A file of the app that replaces the template, for example 'app/docs/layout.tsx'. Build it with '@tsugo/plugins/docs/parts'. */
  layout?: string

  /** A file of the app with components for .mdx. A component with the same name replaces ours. */
  components?: string
}
