/** The code of these files also goes to the browser: report.client.tsx or report.web.tsx. Another name needs 'use client'. */
export const ISLAND = /\.(client|web)\.tsx$/

/** A component for the browser. In app/views, it is not a page. */
export const COMPONENT = /\.client\.tsx$/

/** In app/views, a page that is all live. */
export const LIVE = /\.web\.tsx$/

/** A file that never goes to the browser: report.server.tsx. */
export const SERVER = /\.server\.tsx$/

/** Comments can come before it, as before each directive of JavaScript. */
const USE_CLIENT = /^(?:\s|\/\/[^\n]*\n|\/\*[^]*?\*\/)*(["'])use client\1/

/** Each file with this name, also one that is not a component: keys.server.ts. */
export const SERVER_ONLY = /\.server\.[jt]sx?$/

/** The name without ".server", because index.server.tsx is the same page as index.tsx. */
export const withoutServer = (file: string) => file.replace(SERVER, '.tsx')

/** The name that gives the address: counter.web.tsx is /counter. */
export const withoutSuffix = (file: string) => withoutServer(file).replace(LIVE, '.tsx')

export const hasUseClient = (source: string) => USE_CLIENT.test(source)
