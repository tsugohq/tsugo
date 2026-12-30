/** The app refused the request: a hook or an action answered with the status 406, for example to a browser that is too old. */
export default function Refused() {
  return (
    <main className="center">
      <title>This browser does not work here</title>

      <h1>406</h1>

      <p>This page does not work in your browser. Update it, or use another one.</p>

      <a href="/">Go to the first page</a>
    </main>
  )
}
