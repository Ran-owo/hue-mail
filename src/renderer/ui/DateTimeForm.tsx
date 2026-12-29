import { useContext, useState } from 'react'
import { MenuClose } from './controls.tsx'

export function DateTimeForm({ submit, onPick }: { submit: string; onPick: (at: number) => void }) {
  const [value, setValue] = useState('')
  const close = useContext(MenuClose)
  const at = new Date(value).getTime()
  return (
    <form className="menu-form" onSubmit={(e) => { e.preventDefault(); close(); onPick(at) }}>
      <input type="datetime-local" aria-label="自选时间" value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="submit" className="btn small primary" disabled={!(at > Date.now())}>{submit}</button>
    </form>
  )
}
