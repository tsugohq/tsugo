import { createPush } from '@tsugo/plugins/push-notifications/send'

export { pushNotifications } from '@tsugo/plugins/push-notifications/plugin'
export type { Device, Message, Result } from '@tsugo/plugins/push-notifications/types'

/** Sends from the server. It reads PUSH_PRIVATE_KEY and PUSH_CONTACT. */
export const push = createPush(() => process.env)
