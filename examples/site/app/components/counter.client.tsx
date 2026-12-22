import { useState } from 'react'

import styles from '@/components/counter.module.css'

export default function Counter({ start }: { start: number }) {
  const [count, setCount] = useState(start)

  return (
    <button className={styles.counter} onClick={() => setCount(count + 1)}>
      {`Clicks: ${count}`}
    </button>
  )
}
