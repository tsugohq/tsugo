/** The text below one heading. The first section of a page has no heading. */
export type Section = { id: string; title: string; depth: number; text: string }

/** A .md or .mdx file of content/. */
export type ContentPage = {
  path: string

  /** The file, from the folder of the app: content/docs/install.mdx. A folder without an index page has none, and a page that a plugin made. */
  file: string | null
  title: string
  description: string

  /** Position in a menu. A page without it comes after the others. */
  order: number | null

  /** All the values at the top of the file. */
  data: Record<string, unknown>
  sections: Section[]

  /** The file has only values at the top, and no text. */
  isEmpty: boolean

  /** A "before" or "around" hook can refuse a person, so the page is not in a file that everybody can read. */
  isGuarded: boolean
}
