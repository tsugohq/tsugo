import { useCallback, useEffect, useState } from 'react'

import { readState, type State, subscribe, unsubscribe } from '@tsugo/plugins/push-notifications/browser'
import { publicKey } from '@tsugo/plugins/push-notifications/key'
import type { Device } from '@tsugo/plugins/push-notifications/types'

export type { Status } from '@tsugo/plugins/push-notifications/browser'
export type { Device } from '@tsugo/plugins/push-notifications/types'

/** The push messages of this device. */
export function usePushNotification() {
  const [{ status, device }, setState] = useState<State>({ status: 'loading', device: null })

  useEffect(() => {
    const read = () => void readState().then(setState)

    // The person can change the permission in the settings, and come back.
    const look = () => document.visibilityState === 'visible' && read()

    read()
    document.addEventListener('visibilitychange', look)

    return () => document.removeEventListener('visibilitychange', look)
  }, [])

  /** Call it in a click. It gives the device, for your server to save, or null if the person said no. */
  const turnOn = useCallback(async (): Promise<Device | null> => {
    const state = await subscribe(publicKey)

    setState(state)

    return state.device
  }, [])

  /** It gives the device, for your server to delete. */
  const turnOff = useCallback(async (): Promise<Device | null> => {
    const old = await unsubscribe()

    setState(await readState())

    return old
  }, [])

  return { status, device, turnOn, turnOff }
}
