/** Something broke. The log has the error, and the person sees only this page. In dev, open /_tsugo/500 to see it. */
export default function Failed() {
  return (
    <main className="center">
      <title>Something went wrong</title>

      <h1>500</h1>

      <p>Something went wrong on our side. Try again in a minute.</p>

      <a href="/">Go to the first page</a>
    </main>
  )
}
