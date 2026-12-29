import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Backend, Me } from './api'

export const Ctx = createContext<{ api: Backend; me: Me; refreshMe: () => void }>(null!)
export const useApp = () => useContext(Ctx)

/** Loads data, and again whenever the person comes back to the tab. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const run = useRef(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const mine = ++run.current
    try {
      const next = await load()
      if (mine === run.current) { setData(next); setError('') }
    } catch (e) {
      if (mine === run.current) setError((e as Error).message)
    }
  }, deps)
  useEffect(() => {
    void reload()
    window.addEventListener('focus', reload)
    window.addEventListener('online', reload)
    return () => { window.removeEventListener('focus', reload); window.removeEventListener('online', reload) }
  }, [reload])
  return { data, error, reload, setData }
}

/** Runs one action at a time and keeps its error for display. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setError('')
    try { await fn() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return { busy, error, run }
}

export const Problem = ({ children }: { children: ReactNode }) => children ? <p className="problem" role="alert">{children}</p> : null

/** One chevron for each person who agrees: the course an entry has to finish. */
export function Chevrons({ done, of = 3, label }: { done: number; of?: number; label: string }) {
  return (
    <span className="chevrons" role="img" aria-label={label}>
      {Array.from({ length: of }, (_, i) => (
        <svg key={i} viewBox="0 0 24 14" className={i < done ? 'on' : ''}><path d="M2 12 12 3l10 9" /></svg>
      ))}
    </span>
  )
}
