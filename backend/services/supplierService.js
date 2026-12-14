const { db } = require('../db/knex')
const { composeFullName, splitFullName } = require('../utils/personName')
const { isValidEmail } = require('../utils/validation')
const { storageService } = require('./storageService')
const {
  compactSearchTerm,
  formatDocumentDisplay,
  formatRutDisplay,
  normalizeCountryCode,
  resolveDocumentType,
  typesForCountry,
  validateIdentityDocument
} = require('../utils/identityDocument')

const SUPPLIER_TYPES = new Set(['persona_natural', 'empresa'])
const PERSONERIA_TYPES = new Set(['empresa_en_un_dia', 'escritura_publica'])

const PERSONA_FIELDS = new Set([
  'full_name',
  'first_names',
  'last_name',
  'maternal_last_name',
  'document_type_code',
  'document_number',
  'address'
])
const EMPRESA_FIELDS = new Set([
  'razon_social',
  'document_type_code',
  'document_number',
  'giro',
  'direccion_empresa',
  'nombre_rep_legal',
  'rep_first_names',
  'rep_last_name',
  'rep_maternal_last_name',
  'rep_document_type_code',
  'rep_document_number',
  'personeria_type',
  'fecha_certificado_estatuto',
  'codigo_cve',
  'fecha_escritura_publica',
  'nombre_notaria',
  'nombre_notario'
])

function parseISODate(s) {
  if (s == null || s === '') return { ok: true, value: null }
  const t = String(s).trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return { ok: false, message: 'Use el formato AAAA-MM-DD.' }
  const d = new Date(`${t}T12:00:00`)
  if (Number.isNaN(d.getTime())) return { ok: false, message: 'La fecha no es válida.' }
  return { ok: true, value: t }
}

function trimOrNull(v) {
  if (v == null || String(v).trim() === '') return null
  return String(v).trim()
}

function parseEmailField(raw, { required }) {
  const trimmed = raw == null ? '' : String(raw).trim()
  if (!trimmed) {
    if (required) return { ok: false, message: 'El correo es obligatorio.' }
    return { ok: true, value: null }
  }
  if (!isValidEmail(trimmed)) {
    return { ok: false, message: 'El correo no tiene un formato válido.' }
  }
  return { ok: true, value: trimmed.toLowerCase() }
}

function parsePhoneField(raw) {
  const trimmed = trimOrNull(raw)
  if (trimmed == null) return { ok: true, value: null }
  if (trimmed.length > 32 || !/^[+\d\s().-]+$/.test(trimmed)) {
    return { ok: false, message: 'El teléfono no tiene un formato válido.' }
  }
  const digits = trimmed.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) {
    return { ok: false, message: 'El teléfono no tiene un formato válido.' }
  }
  return { ok: true, value: trimmed }
}

function splitBaseFields(d) {
  const base = {}
  if (d.email !== undefined) base.email = d.email
  if (d.phone !== undefined) base.phone = d.phone
  if (d.country_code !== undefined) base.country_code = d.country_code
  return base
}

async function loadIdentityDocumentTypes(trxOrDb = db) {
  return trxOrDb('identity_document_type').select(
    'id',
    'code',
    'country_code',
    'label',
    'label_long',
    'validator_key',
    'pattern',
    'format_example'
  )
}

function pickDocumentInput(body, supplierType) {
  if (body?.document_number !== undefined) return body.document_number
  if (supplierType === 'empresa') return body?.rut_empresa
  return body?.rut
}

function pickRepDocumentInput(body) {
  if (body?.rep_document_number !== undefined) return body.rep_document_number
  return body?.rut_rep_legal
}

function documentFieldsSent(body) {
  return (
    body?.document_number !== undefined ||
    body?.document_type_code !== undefined ||
    body?.rut !== undefined ||
    body?.rut_empresa !== undefined
  )
}

function repDocumentFieldsSent(body) {
  return body?.rep_document_number !== undefined || body?.rut_rep_legal !== undefined
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function validateSocialNetworks(raw, trxOrDb = db) {
  if (raw == null) return { ok: true, value: [] }
  if (!Array.isArray(raw)) {
    return { ok: false, message: 'Las redes sociales deben ser una lista.' }
  }

  const catalogRows = await trxOrDb('social_network_catalog').select('id')
  const validCatalogIds = new Set(catalogRows.map((r) => r.id))

  const value = []
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i]
    const catalog_id = trimOrNull(row?.catalog_id)
    const account_name = trimOrNull(row?.account_name)
    if (!catalog_id && !account_name) continue
    if (!catalog_id || !account_name) {
      return { ok: false, message: 'Cada red social debe tener plataforma y cuenta.' }
    }
    if (!UUID_RE.test(catalog_id)) {
      return { ok: false, message: 'La red social seleccionada no es válida.' }
    }
    if (!validCatalogIds.has(catalog_id)) {
      return { ok: false, message: 'La red social seleccionada no es válida.' }
    }
    value.push({
      catalog_id,
      account_name,
      sort_order: Number.isFinite(Number(row?.sort_order)) ? Number(row.sort_order) : i
    })
  }
  return { ok: true, value }
}

function applyDocumentValidation(body, out, errors, {
  partial,
  type,
  existingCountry,
  existingDocumentNumber,
  existingRepDocumentNumber,
  documentTypes
}) {
  if (!partial || body?.country_code !== undefined) {
    const c = normalizeCountryCode(body?.country_code)
    if (!c.ok) errors.push(c.message)
    else if (!typesForCountry(documentTypes, c.value).length) {
      errors.push('El país del proveedor no es válido.')
    } else {
      out.country_code = c.value
    }
  }

  const country = out.country_code ?? existingCountry
  const countryChanged = Boolean(out.country_code && existingCountry && out.country_code !== existingCountry)
  const mustValidateDocument = !partial || documentFieldsSent(body) || countryChanged
  const mustValidateRep = type === 'empresa' && (!partial || repDocumentFieldsSent(body) || countryChanged)

  if (mustValidateDocument && type) {
    const raw = documentFieldsSent(body) ? pickDocumentInput(body, type) : existingDocumentNumber
    const resolved = resolveDocumentType({
      documentTypes,
      countryCode: country,
      documentTypeCode: body?.document_type_code
    })
    if (!resolved.ok) errors.push(resolved.message)
    else {
      const r = validateIdentityDocument({
        value: raw,
        documentType: resolved.documentType,
        role: type,
        required: true
      })
      if (!r.ok) errors.push(r.message)
      else {
        out.document_type_code = resolved.documentType.code
        out.document_number = r.canonical
      }
    }
  }

  if (mustValidateRep) {
    const raw = repDocumentFieldsSent(body) ? pickRepDocumentInput(body) : existingRepDocumentNumber
    const resolved = resolveDocumentType({
      documentTypes,
      countryCode: country,
      documentTypeCode: body?.rep_document_type_code
    })
    if (!resolved.ok) errors.push(resolved.message)
    else {
      const r = validateIdentityDocument({
        value: raw,
        documentType: resolved.documentType,
        role: 'persona_natural',
        required: false
      })
      if (!r.ok) errors.push(r.message)
      else {
        out.rep_document_type_code = r.canonical ? resolved.documentType.code : null
        out.rep_document_number = r.canonical
      }
    }
  }
}

const LIST_OMITTED_NAME_PARTS = [
  'first_names',
  'last_name',
  'maternal_last_name',
  'rep_first_names',
  'rep_last_name',
  'rep_maternal_last_name'
]

function bodyHas(body, key) {
  return !!body && Object.prototype.hasOwnProperty.call(body, key)
}

function nullIfBlank(value) {
  if (value == null) return null
  const trimmed = String(value).trim()
  return trimmed === '' ? null : trimmed
}

function applyNameMode(body, errors, { partial, partKeys, composedKey, existing, optional }) {
  const anyPart = partKeys.some((key) => bodyHas(body, key))
  const composedSent = bodyHas(body, composedKey)
  if (!anyPart && !composedSent) {
    if (partial) return null
    if (optional) {
      return {
        [partKeys[0]]: null,
        [partKeys[1]]: null,
        [partKeys[2]]: null,
        [composedKey]: null
      }
    }
    errors.push('El nombre completo es obligatorio.')
    return null
  }

  if (anyPart) {
    const stored = partKeys.map((key) => nullIfBlank(bodyHas(body, key) ? body[key] : existing?.[key]))
    if (!stored[0]) errors.push('Los nombres son obligatorios.')
    if (!stored[1]) errors.push('El apellido paterno es obligatorio.')
    if (!stored[0] || !stored[1]) return null
    return {
      [partKeys[0]]: stored[0],
      [partKeys[1]]: stored[1],
      [partKeys[2]]: stored[2],
      [composedKey]: composeFullName({
        firstNames: stored[0],
        lastName: stored[1],
        maternalLastName: stored[2]
      })
    }
  }

  const raw = body[composedKey]
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed) {
    if (optional) {
      return {
        [partKeys[0]]: null,
        [partKeys[1]]: null,
        [partKeys[2]]: null,
        [composedKey]: null
      }
    }
    errors.push('El nombre completo es obligatorio.')
    return null
  }
  const parts = splitFullName(trimmed)
  return {
    [composedKey]: trimmed,
    [partKeys[0]]: nullIfBlank(parts.firstNames),
    [partKeys[1]]: nullIfBlank(parts.lastName),
    [partKeys[2]]: nullIfBlank(parts.maternalLastName)
  }
}

function validatePayload(body, {
  partial = false,
  existingType = null,
  existingCountry = null,
  existingDocumentNumber = null,
  existingRepDocumentNumber = null,
  existingChild = null,
  documentTypes = []
} = {}) {
  const errors = []
  const out = {}

  let supplierType = existingType
  if (!partial || body?.supplier_type !== undefined) {
    supplierType = typeof body?.supplier_type === 'string' ? body.supplier_type.trim() : ''
    if (!partial && !supplierType) errors.push('Debe indicar el tipo de proveedor.')
    else if (supplierType && !SUPPLIER_TYPES.has(supplierType)) {
      errors.push('El tipo de proveedor no es válido.')
    } else if (supplierType) {
      out.supplier_type = supplierType
    }
  }

  const type = out.supplier_type ?? existingType

  if (!partial || body?.email !== undefined) {
    const email = parseEmailField(body?.email, { required: !partial })
    if (!email.ok) errors.push(email.message)
    else out.email = email.value
  }
  if (!partial || body?.phone !== undefined) {
    const phone = parsePhoneField(body?.phone)
    if (!phone.ok) errors.push(phone.message)
    else out.phone = phone.value
  }

  applyDocumentValidation(body, out, errors, {
    partial,
    type,
    existingCountry,
    existingDocumentNumber,
    existingRepDocumentNumber,
    documentTypes
  })

  if (type === 'persona_natural') {
    const nameFields = applyNameMode(body, errors, {
      partial,
      partKeys: ['first_names', 'last_name', 'maternal_last_name'],
      composedKey: 'full_name',
      existing: existingChild,
      optional: false
    })
    if (nameFields) Object.assign(out, nameFields)
    if (!partial || body?.address !== undefined) {
      out.address = trimOrNull(body?.address)
    }
  } else if (type === 'empresa') {
    if (!partial || body?.razon_social !== undefined) {
      const rs = typeof body?.razon_social === 'string' ? body.razon_social.trim() : ''
      if (!rs) errors.push('La razón social es obligatoria.')
      else out.razon_social = rs
    }
    if (!partial || body?.giro !== undefined) out.giro = trimOrNull(body?.giro)
    if (!partial || body?.direccion_empresa !== undefined) {
      out.direccion_empresa = trimOrNull(body?.direccion_empresa)
    }
    const repFields = applyNameMode(body, errors, {
      partial,
      partKeys: ['rep_first_names', 'rep_last_name', 'rep_maternal_last_name'],
      composedKey: 'nombre_rep_legal',
      existing: existingChild,
      optional: true
    })
    if (repFields) Object.assign(out, repFields)


    if (!partial || body?.personeria_type !== undefined) {
      const pt = body?.personeria_type == null || String(body.personeria_type).trim() === ''
        ? null
        : String(body.personeria_type).trim()
      if (pt && !PERSONERIA_TYPES.has(pt)) {
        errors.push('El tipo de acreditación de personería no es válido.')
      } else {
        out.personeria_type = pt
      }
    }

    const personeria = out.personeria_type ?? (partial ? undefined : null)
    const effectivePersoneria = personeria !== undefined ? personeria : body?.personeria_type ?? null

    if (effectivePersoneria === 'empresa_en_un_dia') {
      if (!partial || body?.fecha_certificado_estatuto !== undefined) {
        const d = parseISODate(body?.fecha_certificado_estatuto)
        if (!d.ok) errors.push(d.message)
        else out.fecha_certificado_estatuto = d.value
      }
      if (!partial || body?.codigo_cve !== undefined) {
        out.codigo_cve = trimOrNull(body?.codigo_cve)
      }
      out.fecha_escritura_publica = null
      out.nombre_notaria = null
      out.nombre_notario = null
    } else if (effectivePersoneria === 'escritura_publica') {
      if (!partial || body?.fecha_escritura_publica !== undefined) {
        const d = parseISODate(body?.fecha_escritura_publica)
        if (!d.ok) errors.push(d.message)
        else out.fecha_escritura_publica = d.value
      }
      if (!partial || body?.nombre_notaria !== undefined) {
        out.nombre_notaria = trimOrNull(body?.nombre_notaria)
      }
      if (!partial || body?.nombre_notario !== undefined) {
        out.nombre_notario = trimOrNull(body?.nombre_notario)
      }
      out.fecha_certificado_estatuto = null
      out.codigo_cve = null
    } else if (!partial || body?.personeria_type !== undefined) {
      out.fecha_certificado_estatuto = null
      out.codigo_cve = null
      out.fecha_escritura_publica = null
      out.nombre_notaria = null
      out.nombre_notario = null
    }
  }

  if (errors.length) {
    return { ok: false, errors }
  }
  return { ok: true, data: out }
}

function supplierJoinQuery(trxOrDb = db) {
  return trxOrDb('supplier as s')
    .leftJoin('supplier_persona_natural as spn', 'spn.supplier_id', 's.id')
    .leftJoin('supplier_empresa as se', 'se.supplier_id', 's.id')
    .select(
      's.id',
      's.supplier_type',
      's.country_code',
      's.email',
      's.phone',
      's.created_at',
      's.updated_at',
      's.created_by',
      's.updated_by',
      'spn.full_name',
      'spn.first_names',
      'spn.last_name',
      'spn.maternal_last_name',
      'spn.document_type_code',
      'spn.document_number',
      'spn.address',
      'se.razon_social',
      'se.document_type_code as empresa_document_type_code',
      'se.document_number as empresa_document_number',
      'se.giro',
      'se.direccion_empresa',
      'se.nombre_rep_legal',
      'se.rep_first_names',
      'se.rep_last_name',
      'se.rep_maternal_last_name',
      'se.rep_document_type_code',
      'se.rep_document_number',
      'se.personeria_type',
      'se.fecha_certificado_estatuto',
      'se.codigo_cve',
      'se.fecha_escritura_publica',
      'se.nombre_notaria',
      'se.nombre_notario',
      'idt.validator_key as document_validator_key',
      'idt_rep.validator_key as rep_document_validator_key'
    )
    .leftJoin('identity_document_type as idt', function joinDocType() {
      this.on('idt.code', '=', trxOrDb.raw('COALESCE(spn.document_type_code, se.document_type_code)'))
    })
    .leftJoin('identity_document_type as idt_rep', 'idt_rep.code', 'se.rep_document_type_code')
}

function mapSocialNetworkRow(r) {
  return {
    id: r.id,
    catalog_id: r.catalog_id,
    code: r.code,
    name: r.name,
    account_name: r.account_name,
    sort_order: r.sort_order
  }
}

function socialNetworkSelectColumns() {
  return [
    'ssn.id',
    'ssn.supplier_id',
    'ssn.catalog_id',
    'ssn.account_name',
    'ssn.sort_order',
    'snc.code',
    'snc.name'
  ]
}

function socialNetworkBaseQuery(trxOrDb = db) {
  return trxOrDb('supplier_social_network as ssn').join(
    'social_network_catalog as snc',
    'snc.id',
    'ssn.catalog_id'
  )
}

/**
 * Normaliza fila del JOIN CTI a objeto plano con contrato API estable.
 * @param {object} row
 * @param {object[]} [socialNetworks]
 */
function normalizeSupplier(row, socialNetworks = []) {
  const isEmpresa = row.supplier_type === 'empresa'
  const displayName = isEmpresa ? row.razon_social : row.full_name
  const documentTypeCode = isEmpresa ? row.empresa_document_type_code : row.document_type_code
  const documentNumber = isEmpresa ? row.empresa_document_number : row.document_number
  const documentType = { validator_key: row.document_validator_key, code: documentTypeCode }
  const documentDisplay = formatDocumentDisplay(documentType, documentNumber)
  const repDisplay = formatDocumentDisplay(
    { validator_key: row.rep_document_validator_key, code: row.rep_document_type_code },
    row.rep_document_number
  )

  return {
    id: row.id,
    supplier_type: row.supplier_type,
    country_code: row.country_code ?? null,
    display_name: displayName,
    document_type_code: documentTypeCode ?? null,
    document_number: documentNumber ?? null,
    document_display: documentDisplay,
    rut: documentDisplay,
    email: row.email ?? null,
    phone: row.phone ?? null,
    full_name: row.full_name ?? null,
    first_names: row.first_names ?? null,
    last_name: row.last_name ?? null,
    maternal_last_name: row.maternal_last_name ?? null,
    address: row.address ?? null,
    razon_social: row.razon_social ?? null,
    giro: row.giro ?? null,
    direccion_empresa: row.direccion_empresa ?? null,
    nombre_rep_legal: row.nombre_rep_legal ?? null,
    rep_first_names: row.rep_first_names ?? null,
    rep_last_name: row.rep_last_name ?? null,
    rep_maternal_last_name: row.rep_maternal_last_name ?? null,
    rep_document_type_code: row.rep_document_type_code ?? null,
    rep_document_number: row.rep_document_number ?? null,
    rep_document_display: repDisplay || '',
    personeria_type: row.personeria_type ?? null,
    fecha_certificado_estatuto: row.fecha_certificado_estatuto ?? null,
    codigo_cve: row.codigo_cve ?? null,
    fecha_escritura_publica: row.fecha_escritura_publica ?? null,
    nombre_notaria: row.nombre_notaria ?? null,
    nombre_notario: row.nombre_notario ?? null,
    social_networks: socialNetworks.map(mapSocialNetworkRow),
    social_network_count: socialNetworks.length,
    created_at: row.created_at,
    updated_at: row.updated_at
  }
}

async function loadSocialNetworksBySupplierIds(supplierIds, trxOrDb = db) {
  if (!supplierIds.length) return new Map()
  const rows = await socialNetworkBaseQuery(trxOrDb)
    .whereIn('ssn.supplier_id', supplierIds)
    .select(socialNetworkSelectColumns())
    .orderBy(['ssn.supplier_id', 'ssn.sort_order', 'snc.name'])
  const map = new Map()
  for (const r of rows) {
    const list = map.get(r.supplier_id) || []
    list.push(r)
    map.set(r.supplier_id, list)
  }
  return map
}

function splitChildFields(d, supplierType) {
  const child = {}
  const fieldSet = supplierType === 'persona_natural' ? PERSONA_FIELDS : EMPRESA_FIELDS
  for (const key of Object.keys(d)) {
    if (fieldSet.has(key)) child[key] = d[key]
  }
  return child
}

async function listSuppliers({ search = '' } = {}) {
  const qb = supplierJoinQuery()

  const term = String(search || '').trim()
  if (term.length > 0) {
    const t = `%${term}%`
    const compact = compactSearchTerm(term)
    qb.andWhere((w) => {
      w.whereILike('spn.full_name', t)
        .orWhereILike('spn.document_number', t)
        .orWhereILike('se.razon_social', t)
        .orWhereILike('se.document_number', t)
        .orWhereILike('s.email', t)
      if (compact.length) {
        w.orWhereRaw(
          "replace(replace(replace(coalesce(spn.document_number, ''), '.', ''), '-', ''), ' ', '') ILIKE ?",
          [`%${compact}%`]
        ).orWhereRaw(
          "replace(replace(replace(coalesce(se.document_number, ''), '.', ''), '-', ''), ' ', '') ILIKE ?",
          [`%${compact}%`]
        )
      }
    })
  }

  const rows = await qb
    .orderByRaw("CASE s.supplier_type WHEN 'empresa' THEN 0 ELSE 1 END")
    .orderByRaw('COALESCE(se.razon_social, spn.full_name) ASC')

  const ids = rows.map((r) => r.id)
  const networksMap = await loadSocialNetworksBySupplierIds(ids)
  const items = rows.map((r) => {
    const item = normalizeSupplier(r, networksMap.get(r.id) || [])
    for (const key of LIST_OMITTED_NAME_PARTS) delete item[key]
    return item
  })

  return { ok: true, data: { items } }
}

async function getSupplierById(id) {
  const row = await supplierJoinQuery().where('s.id', id).first()
  if (!row) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Proveedor no encontrado.' }
  }
  const networks = await socialNetworkBaseQuery()
    .where({ 'ssn.supplier_id': id })
    .select(socialNetworkSelectColumns())
    .orderBy(['ssn.sort_order', 'snc.name'])
  return { ok: true, data: { supplier: normalizeSupplier(row, networks) } }
}

async function insertSocialNetworks(trx, supplierId, socialNetworks) {
  if (!socialNetworks?.length) return
  await trx('supplier_social_network').insert(
    socialNetworks.map((sn, i) => ({
      supplier_id: supplierId,
      catalog_id: sn.catalog_id,
      account_name: sn.account_name,
      sort_order: sn.sort_order ?? i
    }))
  )
}

async function insertChildRow(trx, supplierId, supplierType, childFields) {
  if (supplierType === 'persona_natural') {
    await trx('supplier_persona_natural').insert({
      supplier_id: supplierId,
      full_name: childFields.full_name,
      first_names: childFields.first_names ?? null,
      last_name: childFields.last_name ?? null,
      maternal_last_name: childFields.maternal_last_name ?? null,
      document_type_code: childFields.document_type_code,
      document_number: childFields.document_number,
      address: childFields.address ?? null
    })
    return
  }
  await trx('supplier_empresa').insert({
    supplier_id: supplierId,
    razon_social: childFields.razon_social,
    document_type_code: childFields.document_type_code,
    document_number: childFields.document_number,
    giro: childFields.giro ?? null,
    direccion_empresa: childFields.direccion_empresa ?? null,
    nombre_rep_legal: childFields.nombre_rep_legal ?? null,
    rep_first_names: childFields.rep_first_names ?? null,
    rep_last_name: childFields.rep_last_name ?? null,
    rep_maternal_last_name: childFields.rep_maternal_last_name ?? null,
    rep_document_type_code: childFields.rep_document_type_code ?? null,
    rep_document_number: childFields.rep_document_number ?? null,
    personeria_type: childFields.personeria_type ?? null,
    fecha_certificado_estatuto: childFields.fecha_certificado_estatuto ?? null,
    codigo_cve: childFields.codigo_cve ?? null,
    fecha_escritura_publica: childFields.fecha_escritura_publica ?? null,
    nombre_notaria: childFields.nombre_notaria ?? null,
    nombre_notario: childFields.nombre_notario ?? null
  })
}

async function updateChildRow(trx, supplierId, supplierType, childFields) {
  if (!Object.keys(childFields).length) return
  const table = supplierType === 'persona_natural' ? 'supplier_persona_natural' : 'supplier_empresa'
  await trx(table).where({ supplier_id: supplierId }).update(childFields)
}

async function readLockedChild(trx, table, supplierId) {
  const query = trx(table).where({ supplier_id: supplierId })
  // Los dobles anteriores no implementan forUpdate; knex sí y deja la fila bloqueada hasta el commit.
  if (typeof query.forUpdate !== 'function') {
    query.forUpdate = function forUpdate() { return this }
  }
  return query.forUpdate().first()
}

async function listSocialNetworkCatalog() {
  const rows = await db('social_network_catalog')
    .select('id', 'code', 'name', 'sort_order')
    .orderBy('sort_order', 'asc')
  return { ok: true, data: { items: rows } }
}

async function listIdentityDocumentTypes() {
  const rows = await loadIdentityDocumentTypes()
  return { ok: true, data: { items: rows } }
}

/**
 * Devuelve el proveedor que ya tiene ese correo (sin distinguir mayúsculas), o null.
 * `excludeId`: al editar, el propio proveedor no cuenta.
 */
async function findEmailOwner(email, { excludeId = null } = {}) {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : ''
  if (!normalized) return null
  // ILIKE sin comodines: el guion bajo y el % son comunes en correos y valdrían como comodín.
  const exact = normalized.replace(/[\\%_]/g, (c) => `\\${c}`)
  const query = db('supplier as owner')
    .leftJoin('supplier_persona_natural as p', 'p.supplier_id', 'owner.id')
    .leftJoin('supplier_empresa as e', 'e.supplier_id', 'owner.id')
    .select('owner.id', 'owner.supplier_type', 'p.full_name', 'e.razon_social')
    .whereILike('owner.email', exact)
  if (excludeId) query.where('owner.id', '<>', excludeId)
  const row = await query.first()
  if (!row) return null
  const name = row.supplier_type === 'empresa' ? row.razon_social : row.full_name
  return { id: row.id, name: name || 'otro proveedor' }
}

async function createSupplier({ payload, userId }) {
  const documentTypes = await loadIdentityDocumentTypes()
  const v = validatePayload(payload, { partial: false, documentTypes })
  if (!v.ok) {
    return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: v.errors[0] || 'Datos inválidos.' }
  }
  const d = v.data

  let socialNetworks = []
  if (payload?.social_networks != null) {
    const sn = await validateSocialNetworks(payload.social_networks)
    if (!sn.ok) {
      return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: sn.message }
    }
    socialNetworks = sn.value
  }
  const supplierType = d.supplier_type
  const childFields = splitChildFields(d, supplierType)

  const result = await db.transaction(async (trx) => {
    const [ins] = await trx('supplier')
      .insert({
        supplier_type: supplierType,
        country_code: d.country_code,
        email: d.email ?? null,
        phone: d.phone ?? null,
        created_by: userId ?? null,
        updated_by: userId ?? null,
        updated_at: trx.fn.now()
      })
      .returning('id')
    const newId = ins && typeof ins === 'object' ? ins.id : ins
    await insertChildRow(trx, newId, supplierType, childFields)
    await insertSocialNetworks(trx, newId, socialNetworks)
    return newId
  })

  return getSupplierById(result)
}

async function listSupplierDocuments(supplierId) {
  const exists = await db('supplier').select('id').where({ id: supplierId }).first()
  if (!exists) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Proveedor no encontrado.' }
  }

  const signedRows = await db('document as d')
    .leftJoin('template as t', 't.id', 'd.template_id')
    .select(
      'd.id',
      't.name as template_name',
      'd.file_name',
      'd.signed_at',
      'd.effective_from',
      'd.effective_until'
    )
    .where('d.supplier_id', supplierId)
    .orderBy('d.signed_at', 'desc')
    .orderBy('d.created_at', 'desc')

  const draftRows = await db('draft_document as dd')
    .leftJoin('template as t', 't.id', 'dd.template_id')
    .select('dd.id', 't.name as template_name', 'dd.file_name', 'dd.status', 'dd.created_at')
    .where('dd.supplier_id', supplierId)
    .whereNot('dd.status', 'signed')
    .orderBy('dd.created_at', 'desc')

  return {
    ok: true,
    data: {
      signed_documents: signedRows.map((r) => ({
        id: r.id,
        template_name: r.template_name ?? null,
        file_name: r.file_name,
        signed_at: r.signed_at ?? null,
        effective_from: r.effective_from ?? null,
        effective_until: r.effective_until ?? null
      })),
      draft_documents: draftRows.map((r) => ({
        id: r.id,
        template_name: r.template_name ?? null,
        file_name: r.file_name,
        status: r.status,
        created_at: r.created_at ?? null
      }))
    }
  }
}

async function getSupplierDocumentForView(supplierId, documentId) {
  const supplierExists = await db('supplier').select('id').where({ id: supplierId }).first()
  if (!supplierExists) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Proveedor no encontrado.' }
  }

  const signed = await db('document')
    .select('id', 'file_name', 'gcs_path')
    .where({ id: documentId, supplier_id: supplierId })
    .first()

  if (signed) {
    const buffer = await storageService.downloadBuffer({ gcsPath: signed.gcs_path })
    return { ok: true, data: { file_name: signed.file_name, buffer } }
  }

  const draft = await db('draft_document')
    .select('id', 'file_name', 'gcs_path')
    .where({ id: documentId, supplier_id: supplierId })
    .first()

  if (draft) {
    const buffer = await storageService.downloadBuffer({ gcsPath: draft.gcs_path })
    return { ok: true, data: { file_name: draft.file_name, buffer } }
  }

  return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Documento no encontrado.' }
}

async function updateSupplier(id, { payload, userId }) {
  const existing = await db('supplier').select('id', 'supplier_type', 'country_code').where({ id }).first()
  if (!existing) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Proveedor no encontrado.' }
  }

  if (payload?.supplier_type && payload.supplier_type !== existing.supplier_type) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'El tipo de proveedor no puede modificarse.'
    }
  }

  const childTable = existing.supplier_type === 'empresa' ? 'supplier_empresa' : 'supplier_persona_natural'
  const documentTypes = await loadIdentityDocumentTypes()

  const outcome = await db.transaction(async (trx) => {
    const child = await readLockedChild(trx, childTable, id)
    const v = validatePayload(payload, {
      partial: true,
      existingType: existing.supplier_type,
      existingCountry: existing.country_code,
      existingDocumentNumber: child?.document_number ?? null,
      existingRepDocumentNumber: child?.rep_document_number ?? null,
      existingChild: child,
      documentTypes
    })
    if (!v.ok) {
      return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: v.errors[0] || 'Datos inválidos.' }
    }
    const d = v.data
    delete d.supplier_type

    let socialNetworks
    if (payload?.social_networks !== undefined) {
      const sn = await validateSocialNetworks(payload.social_networks)
      if (!sn.ok) {
        return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: sn.message }
      }
      socialNetworks = sn.value
    }

    const childFields = splitChildFields(d, existing.supplier_type)
    const baseFields = splitBaseFields(d)
    const hasChildUpdate = Object.keys(childFields).length > 0
    const hasBaseUpdate = Object.keys(baseFields).length > 0
    const hasSocialUpdate = socialNetworks !== undefined

    if (!hasChildUpdate && !hasSocialUpdate && !hasBaseUpdate) return null

    await trx('supplier').where({ id }).update({
      ...baseFields,
      updated_by: userId ?? null,
      updated_at: trx.fn.now()
    })
    if (hasChildUpdate) {
      await updateChildRow(trx, id, existing.supplier_type, childFields)
    }
    if (hasSocialUpdate) {
      await trx('supplier_social_network').where({ supplier_id: id }).del()
      await insertSocialNetworks(trx, id, socialNetworks)
    }
    return null
  })

  if (outcome && outcome.ok === false) return outcome
  return getSupplierById(id)
}

module.exports = {
  listSuppliers,
  getSupplierById,
  listSocialNetworkCatalog,
  listSupplierDocuments,
  getSupplierDocumentForView,
  createSupplier,
  updateSupplier,
  findEmailOwner,
  listIdentityDocumentTypes,
  normalizeSupplier,
  _formatRutDisplay: formatRutDisplay,
  _validateSocialNetworks: validateSocialNetworks,
  _validatePayload: validatePayload,
  _splitBaseFields: splitBaseFields
}
