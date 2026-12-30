/** An address that does not exist, and a page that calls notFound(). */
export default function NotFound() {
  return (
    <main className="center">
      <title>Page not found</title>

      <h1>404</h1>

      <p>This page does not exist, or it moved to another address.</p>

      <a href="/">Go to the first page</a>
    </main>
  )
}
