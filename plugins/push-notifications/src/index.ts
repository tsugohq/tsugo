import { createPush } from '@tsugo/push-notifications/send'

export { pushNotifications } from '@tsugo/push-notifications/plugin'
export type { Device, Message, Result } from '@tsugo/push-notifications/types'

/** Sends from the server. It reads PUSH_PRIVATE_KEY and PUSH_CONTACT. */
export const push = createPush(() => process.env)
