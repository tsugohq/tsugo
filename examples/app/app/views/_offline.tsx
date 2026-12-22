export default function OfflinePage() {
  return (
    <>
      <title>Offline</title>

      <h1>You are offline</h1>

      <p className="hint">Your notes are safe on the server. Connect to the internet and open this page again.</p>

      <a href="/notes">Try again</a>
    </>
  )
}
