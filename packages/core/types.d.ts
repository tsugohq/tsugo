declare module '*.module.css' {
  const classes: Record<string, string>

  export default classes
}

declare module '*.css' {}

/** The build fills these for each app, in .tsugo/types.d.ts. The app itself writes only Session. */
declare namespace Tsugo {
  interface Deps {}

  interface Settings {}

  interface Areas {}

  interface Actions {}

  /** The actions with the origin "app". An island cannot call them. */
  interface InternalActions {}

  interface ActionFiles {}

  interface Session {}
}
