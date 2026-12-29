import { useSyncExternalStore } from 'react'

// 主进程按设置修改 nativeTheme，这里只需要跟随系统查询
const query = window.matchMedia('(prefers-color-scheme: dark)')

export const useDark = () => useSyncExternalStore(
  (cb) => { query.addEventListener('change', cb); return () => query.removeEventListener('change', cb) },
  () => query.matches,
)
