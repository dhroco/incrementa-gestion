import { apiGet, apiPost, apiPut } from './apiClient'

const BASE = '/api/admin/odoo/connection'

export async function fetchOdooConnection({ signal } = {}) {
  return apiGet(BASE, { signal })
}

/** `payload.api_key` solo se envía si la persona escribió una clave nueva. */
export async function saveOdooConnection(payload, { signal } = {}) {
  return apiPut(BASE, payload, { signal })
}

export async function testOdooConnection({ signal } = {}) {
  return apiPost(`${BASE}/test`, {}, { signal })
}

export async function setOdooConnectionActive(active, { signal } = {}) {
  return apiPut(`${BASE}/active`, { active: active === true }, { signal })
}
