import { signedIn } from '@tsugo/plugins/openid-connect'

export const before = [{ action: signedIn }]
