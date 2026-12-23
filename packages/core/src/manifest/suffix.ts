/** An island has one of two names, and both do the same: report.client.tsx or report.web.tsx. */
export const ISLAND = /\.(client|web)\.tsx$/

/** A file that never goes to the browser: report.server.tsx. */
export const SERVER = /\.server\.tsx$/

/** The name without ".server", because index.server.tsx is the same page as index.tsx. */
export const withoutServer = (file: string) => file.replace(SERVER, '.tsx')
