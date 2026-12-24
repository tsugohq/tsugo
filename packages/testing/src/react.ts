import { cleanup } from '@testing-library/react'

import { atEnd } from '@tsugo/testing/vitest/clean'

export * from '@testing-library/react'

atEnd(cleanup)
