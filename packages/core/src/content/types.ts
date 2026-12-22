/** The text below one heading. The first section of a page has no heading. */
export type Section = { id: string; title: string; depth: number; text: string }

/** A .md or .mdx file of content/. */
export type ContentPage = {
  path: string
  title: string
  description: string

  /** Position in a menu. A page without it comes after the others. */
  order: number | null

  /** All the values at the top of the file. */
  data: Record<string, unknown>
  sections: Section[]
}
