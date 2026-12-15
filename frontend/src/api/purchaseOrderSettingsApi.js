import { apiDelete, apiGet, apiPut } from './apiClient'

const BASE = '/api/admin/odoo'

export async function fetchPurchaseSettings() {
  return apiGet(`${BASE}/purchase-settings`, {})
}

export async function fetchOdooCompanies() {
  return apiGet(`${BASE}/options/companies`, {})
}

export async function fetchOdooProducts({ odooCompanyId, search }) {
  const params = new URLSearchParams({ odooCompanyId: String(odooCompanyId) })
  if (search && search.trim() !== '') params.set('search', search.trim())
  return apiGet(`${BASE}/options/products?${params.toString()}`, {})
}

export async function fetchOdooTaxes({ odooCompanyId }) {
  const params = new URLSearchParams({ odooCompanyId: String(odooCompanyId) })
  return apiGet(`${BASE}/options/taxes?${params.toString()}`, {})
}

export async function fetchOdooMailTemplates() {
  return apiGet(`${BASE}/options/mail-templates`, {})
}

export async function saveCompanySetting(companyId, payload) {
  return apiPut(`${BASE}/purchase-settings/companies/${encodeURIComponent(companyId)}`, payload, {})
}

export async function saveTemplateRule(templateId, payload) {
  return apiPut(`${BASE}/purchase-settings/templates/${encodeURIComponent(templateId)}`, payload, {})
}

export async function deleteTemplateRule(templateId) {
  return apiDelete(`${BASE}/purchase-settings/templates/${encodeURIComponent(templateId)}`, {})
}
