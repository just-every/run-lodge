import { useEffect, useState } from 'react'
import { readDocument, type Reading } from './document-rendering'
import type { D } from './shared'

/** Read from the same scoped door as the viewer and clear excerpts when that access ends. */
export function useDocumentReading(doc: D, textOnly = false) {
  const [reading, setReading] = useState<Reading | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let current: Reading | null = null, generation = 0, checking = false
    const controller = new AbortController()
    const base = `/api/lodge/view/document/${doc.id}`
    const request = (path = '') => fetch(base + path, { cache: 'no-store', signal: controller.signal })
    const clear = (message: string) => {
      generation++
      current?.dispose()
      current = null
      setReading(null)
      setError(message)
    }
    async function checkAccess() {
      if (!(await request('?access=1')).ok) throw new Error('Access to this document has ended. Refresh the workspace.')
    }
    async function load() {
      const started = ++generation
      let parsed: Reading | undefined
      try {
        const response = await request()
        if (!response.ok) throw new Error('This document is no longer available to you.')
        parsed = await readDocument(await response.arrayBuffer(), doc.name, doc.mediaType, textOnly)
        if (started !== generation) return
        await checkAccess()
        if (started !== generation) return
        current = parsed
        parsed = undefined
        setReading(current)
      } catch (e) {
        if (started === generation) clear((e as Error).message)
      } finally {
        parsed?.dispose()
      }
    }
    async function refresh() {
      if (!current || checking) return
      const started = generation
      checking = true
      try {
        await checkAccess()
      } catch (e) {
        if (started === generation) clear((e as Error).message)
      } finally {
        checking = false
      }
    }
    const visibility = () => {
      clear('')
      if (document.visibilityState === 'visible') void load()
    }
    const offline = () => clear('The connection was lost. Reconnect and refresh the workspace.')
    visibility()
    const timer = window.setInterval(refresh, 2000)
    window.addEventListener('focus', refresh)
    window.addEventListener('offline', offline)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      generation++
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('offline', offline)
      document.removeEventListener('visibilitychange', visibility)
      current?.dispose()
    }
  }, [doc.id, doc.name, doc.mediaType, textOnly])
  return { reading, error }
}
