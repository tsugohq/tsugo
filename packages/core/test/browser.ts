import { GlobalRegistrator } from '@happy-dom/global-registrator'

type Options = Parameters<typeof GlobalRegistrator.register>[0]

/** Starts a browser without a screen. React keeps the first timers that it finds, so they must be those of Bun, which never close. */
export function openBrowser(options?: Options) {
  const { setImmediate, setTimeout, clearTimeout, queueMicrotask } = globalThis

  GlobalRegistrator.register(options)

  Object.assign(globalThis, { setImmediate, setTimeout, clearTimeout, queueMicrotask })
}

export async function closeBrowser() {
  // React does its last work after the test.
  await Bun.sleep(50)
  await GlobalRegistrator.unregister()
}
