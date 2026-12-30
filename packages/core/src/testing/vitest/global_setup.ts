import type { TestProject } from 'vitest/node'

import type {} from '@tsugo/core/testing'
import { createStarter } from '@tsugo/core/testing/app/starter'

export default function setup(project: TestProject) {
  const { address, stop, close } = createStarter(project.config.root)

  project.provide('tsugo', address)
  project.onTestsRerun(stop)

  return close
}
