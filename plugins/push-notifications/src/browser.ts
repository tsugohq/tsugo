import type { Device } from '@tsugo/plugins/push-notifications/types'

/**
 * - on, off: the state of this device.
 * - blocked: the person said no. Only the settings of the device can change that.
 * - install: an iPhone or iPad, where the app must first be on the home screen.
 * - unsupported: this browser has no push messages.
 * - loading: the first moment, and on the server.
 */
export type Status = 'loading' | 'on' | 'off' | 'blocked' | 'install' | 'unsupported'

export type State = { status: Status; device: Device | null }

/** The address of the worker of tsugo. */
const WORKER = '/sw.js'

/** Reads the state, and asks the person nothing. */
export async function readState(): Promise<State> {
  const problem = problemOf()

  if (problem) return { status: problem, device: null }

  const registration = await navigator.serviceWorker.getRegistration('/')
  const subscription = await registration?.pushManager.getSubscription()

  return subscription ? { status: 'on', device: deviceOf(subscription) } : { status: 'off', device: null }
}

/** Asks for the permission. A browser shows its question only after a touch or a click. */
export async function subscribe(publicKey: string): Promise<State> {
  const problem = problemOf()

  if (problem) return { status: problem, device: null }

  if (!publicKey) throw new Error('The public key is not here. Add pushNotifications({ publicKey }) to the plugins in tsugo.config.ts')

  // Nothing waits before the question, because Safari forgets the touch.
  const permission = await Notification.requestPermission()

  if (permission !== 'granted') return { status: permission === 'denied' ? 'blocked' : 'off', device: null }

  await navigator.serviceWorker.register(WORKER)

  const { pushManager } = await navigator.serviceWorker.ready
  const key = bytesOf(publicKey)
  const old = await pushManager.getSubscription()

  // A browser refuses a second key while the first one is there.
  if (old && !isEqual(old.options.applicationServerKey, key)) await old.unsubscribe()

  return { status: 'on', device: deviceOf(await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })) }
}

function problemOf(): Status | undefined {
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return needsInstall() ? 'install' : 'unsupported'

  return Notification.permission === 'denied' ? 'blocked' : undefined
}

/** Gives the device that was on, so that the app can delete it. */
export async function unsubscribe(): Promise<Device | null> {
  const registration = await navigator.serviceWorker?.getRegistration('/')
  const subscription = await registration?.pushManager?.getSubscription()

  if (!subscription) return null

  await subscription.unsubscribe()

  return deviceOf(subscription)
}

function deviceOf(subscription: PushSubscription): Device {
  const { endpoint, keys } = subscription.toJSON()

  return { endpoint: endpoint!, keys: { p256dh: keys!.p256dh!, auth: keys!.auth! } }
}

/** An iPad says that it is a Mac, but a Mac has no touch screen. */
function needsInstall(): boolean {
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

  return isApple && !matchMedia('(display-mode: standalone)').matches
}

/** The key is a text, and a browser wants its bytes. */
function bytesOf(key: string): Uint8Array<ArrayBuffer> {
  const text = atob(key.replaceAll('-', '+').replaceAll('_', '/'))

  return Uint8Array.from(text, letter => letter.charCodeAt(0))
}

function isEqual(old: ArrayBuffer | null, key: Uint8Array): boolean {
  const bytes = new Uint8Array(old ?? new ArrayBuffer(0))

  return bytes.length === key.length && bytes.every((byte, i) => byte === key[i])
}
