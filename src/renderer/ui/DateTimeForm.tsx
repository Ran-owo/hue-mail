import { tr } from '../i18n.ts'
import { useContext, useState } from 'react'
import { dayOptions } from '../format.ts'
import { MenuClose } from './controls.tsx'

const times = Array.from({ length: 48 }, (_, i) => i * 30)
const label = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`

export function DateTimeForm({ submit, onPick }: { submit: string; onPick: (at: number) => void }) {
  const [days] = useState(() => dayOptions(120))
  const [day, setDay] = useState(days[1].at)
  const [minutes, setMinutes] = useState(9 * 60)
  const close = useContext(MenuClose)
  const at = new Date(day).setHours(0, minutes, 0, 0)
  return (
    <form className="menu-form" onSubmit={(e) => { e.preventDefault(); close(); onPick(at) }}>
      <select aria-label={tr('日期')} value={day} onChange={(e) => setDay(Number(e.target.value))}>
        {days.map((d) => <option key={d.at} value={d.at}>{d.label}</option>)}
      </select>
      <select aria-label={tr('时间')} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
        {times.map((t) => <option key={t} value={t}>{label(t)}</option>)}
      </select>
      <button type="submit" className="btn small primary" disabled={at <= Date.now()}>{submit}</button>
    </form>
  )
}
