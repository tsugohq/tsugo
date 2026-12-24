/** What the service worker does with a message. A browser stops the messages of an app that does not show each one. */
export const WORKER = `self.addEventListener('push', event => {
  const { title = 'New message', body, url = '/', badge, tag } = event.data?.json() ?? {}

  const show = self.registration.showNotification(title, { body, tag, icon: '/icon.png', data: { url } })

  event.waitUntil(Promise.all([show, setBadge(badge)]))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()

  event.waitUntil(open(new URL(event.notification.data.url, self.location.origin).href))
})

async function setBadge(count) {
  if (count === undefined) return

  // Not all browsers have a number on the icon.
  await self.navigator.setAppBadge?.(count).catch(() => {})
}

async function open(url) {
  const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })

  try {
    await page.focus()

    if (await page.navigate(url)) return
  } catch {
    // No page is open, or this browser cannot move it.
  }

  await self.clients.openWindow(url)
}`
