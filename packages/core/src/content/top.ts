/** The values at the top of a content file. */
export const TOP = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/

/** The text of a content file. */
export const withoutTop = (source: string) => source.replace(TOP, '').trim()
