import '@/starter.css'

export default function HomePage() {
  return (
    <main className="starter">
      <title>my-app</title>

      <div>
        <h1>my-app</h1>

        <p className="lead">
          Your site works. This page is <code>app/views/index.tsx</code>. Delete it, and make your own.
        </p>

        <p className="links">
          <a href="https://tsugo.dev/docs">Read the docs</a>
        </p>
      </div>

      <div className="shiba">
        <p className="bubble">Woof! It works.</p>

        <img src="/shiba.svg" alt="" width="400" height="236" />
      </div>
    </main>
  )
}
