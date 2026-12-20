import { useCallback, useEffect, useMemo, useState } from 'react'
import { adminApi } from '../lib/adminApi'
import { AdminAuthContext } from './adminAuth'

export function AdminAuthProvider({ children }) {
  const [admin, setAdmin] = useState(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let active = true
    adminApi
      .restoreSession()
      .then((data) => {
        if (active) setAdmin(data.admin ?? null)
      })
      .catch(() => {
        if (active) setAdmin(null)
      })
      .finally(() => {
        if (active) setReady(true)
      })
    return () => {
      active = false
    }
  }, [])

  const login = useCallback(async (email, password) => {
    const data = await adminApi.login(email, password)
    setAdmin(data.admin)
    return data.admin
  }, [])

  const logout = useCallback(async () => {
    await adminApi.logout()
    setAdmin(null)
  }, [])

  const value = useMemo(
    () => ({ admin, ready, login, logout }),
    [admin, ready, login, logout],
  )

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>
}
