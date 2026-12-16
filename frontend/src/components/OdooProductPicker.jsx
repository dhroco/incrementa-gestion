import { useEffect, useState } from 'react'
import { fetchOdooProducts } from '../api/purchaseOrderSettingsApi'
import { NOT_ACTIVE, toNumber, withSaved } from '../utils/purchaseOrderSettings'

/** Producto de Odoo: lista corta con búsqueda por nombre. Se carga solo con la compañía de Odoo elegida. */
export function OdooProductPicker({
  label,
  emptyLabel = 'Sin producto',
  odooCompanyId,
  value,
  savedName,
  onChange,
  disabled,
  canLoad,
  onNotActive
}) {
  const [search, setSearch] = useState('')
  // Las opciones y el error se guardan junto con la compañía de Odoo con que se pidieron: si cambia, no se mezclan.
  const [loaded, setLoaded] = useState({ forCompany: null, items: [], error: null })

  useEffect(() => {
    if (!canLoad || !odooCompanyId) return undefined
    let cancelled = false
    const timer = setTimeout(async () => {
      const res = await fetchOdooProducts({ odooCompanyId, search })
      if (cancelled) return
      if (!res.ok) {
        if (res.code === NOT_ACTIVE) onNotActive?.()
        setLoaded({
          forCompany: odooCompanyId,
          items: [],
          error: res.message ?? 'No se pudieron cargar los productos de Odoo.'
        })
        return
      }
      setLoaded({ forCompany: odooCompanyId, items: res.data ?? [], error: null })
    }, search ? 300 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [canLoad, odooCompanyId, search, onNotActive])

  const current = loaded.forCompany === odooCompanyId ? loaded : { items: [], error: null }
  const shown = withSaved(current.items, value, savedName)
  return (
    <div className="clause-field">
      <span className="clause-field-label">{label}</span>
      {canLoad && odooCompanyId ? (
        <input
          type="text"
          className="clause-input"
          placeholder="Buscar producto por nombre"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          disabled={disabled}
          aria-label={`Buscar ${label.toLowerCase()}`}
        />
      ) : null}
      <select
        className="clause-input"
        value={value ?? ''}
        onChange={(e) => onChange(toNumber(e.target.value))}
        disabled={disabled || !canLoad}
        aria-label={label}
      >
        <option value="">{emptyLabel}</option>
        {shown.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {current.error ? <div className="clause-error">{current.error}</div> : null}
    </div>
  )
}
