/* eslint-disable react-refresh/only-export-components */
import { useEffect, useRef, type ReactNode } from 'react'
import { label } from '../domain/time'

export function Badge({ value, text }: { value: string; text?: string }) {
  return <span className={`badge badge--${value}`}>{text ?? label(value)}</span>
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="page-header">
      <div className="page-header__text">
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  )
}

export function Stat({ label: title, value, detail, tone }: { label: string; value: ReactNode; detail?: ReactNode; tone?: 'critical' | 'warning' | 'good' }) {
  return (
    <div className={`stat ${tone ? 'stat--' + tone : ''}`}>
      <div className="stat__label">{title}</div>
      <div className="stat__value">{value}</div>
      {detail && <div className="stat__detail">{detail}</div>}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
    return () => { if (d?.open) d.close() }
  }, [])
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'modal--wide' : ''}`}
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose() }}
    >
      <div className="modal__head">
        <h2>{title}</h2>
        <button type="button" className="btn btn--ghost" onClick={onClose} aria-label="Close">✕</button>
      </div>
      {children}
    </dialog>
  )
}

export function Panel({ title, children, actions, className = '' }: { title?: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && <div className="panel__head">{title && <h2>{title}</h2>}{actions}</div>}
      {children}
    </section>
  )
}

export function AlertBadgeList({ alerts }: { alerts: { id: string; detail: string; severity: string }[] }) {
  if (!alerts.length) return null
  return (
    <ul className="alert-list">
      {alerts.map((a) => <li key={a.id} className={'text-' + a.severity}>{a.detail}</li>)}
    </ul>
  )
}

export function download(name: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function csv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map((v) => {
    let s = v === null || v === undefined ? '' : String(v)
    // Prevent spreadsheet formula injection.
    if (typeof v === 'string' && /^[=+@\-\t\r]/.test(s)) s = "'" + s
    return '"' + s.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
}
