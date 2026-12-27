const SIGNALS = ['SIGTERM', 'SIGINT'] as const

/** Closes the program when the terminal or Docker asks. What is open can finish, but not for more than "limit" milliseconds. */
export function closeOnSignal(close: () => Promise<void>, limit = 10_000) {
  const stop = async () => {
    const timer = setTimeout(() => process.exit(1), limit)

    await close()

    clearTimeout(timer)
    process.exit(0)
  }

  for (const signal of SIGNALS) process.once(signal, stop)
}

/** Sends each stop signal to a child process, because only the parent receives it. */
export function forwardSignals(child: { kill: (signal: NodeJS.Signals) => void }) {
  for (const signal of [...SIGNALS, 'SIGHUP'] as const) process.on(signal, () => child.kill(signal))
}
