/**
 * Una sola fila de `odoo_connection`. Los tiempos los trae el servicio:
 * este módulo no llama a `new Date()`.
 *
 * Las escrituras no pisan un cambio concurrente: el resultado de una prueba
 * solo entra si las credenciales siguen siendo las probadas; activar exige
 * `last_test_ok`; un guardado que no trae estado deja `is_active` y `last_test_*`.
 */

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function createOdooConnectionRepository({ db } = {}) {
  const knex = db || require('../db/knex').db

  async function load() {
    const row = await knex('odoo_connection').where({ singleton: true }).first()
    return row || null
  }

  async function save(row) {
    const insertRow = {
      singleton: true,
      base_url: row.base_url,
      database_name: row.database_name,
      login: row.login,
      api_key_encrypted: row.api_key_encrypted,
      api_key_expires_at: row.api_key_expires_at ?? null,
      is_active: row.is_active === true,
      last_test_at: row.last_test_at ?? null,
      last_test_ok: row.last_test_ok ?? null,
      last_test_message: row.last_test_message ?? null,
      updated_at: row.updated_at,
      updated_by: row.updated_by ?? null,
      created_at: row.created_at
    }
    const updateRow = { ...insertRow }
    delete updateRow.created_at
    delete updateRow.singleton
    if (!hasOwn(row, 'is_active')) {
      delete updateRow.is_active
      delete updateRow.last_test_at
      delete updateRow.last_test_ok
      delete updateRow.last_test_message
    }

    const saved = await knex('odoo_connection')
      .insert(insertRow)
      .onConflict('singleton')
      .merge(updateRow)
      .returning('*')
    return saved[0] || null
  }

  async function saveTestResult(patch, expected) {
    if (!expected) return null
    const saved = await knex('odoo_connection')
      .where({
        singleton: true,
        base_url: expected.base_url,
        database_name: expected.database_name,
        login: expected.login,
        api_key_encrypted: expected.api_key_encrypted
      })
      .update({
        last_test_at: patch.last_test_at ?? null,
        last_test_ok: patch.last_test_ok ?? null,
        last_test_message: patch.last_test_message ?? null,
        updated_at: patch.updated_at,
        updated_by: patch.updated_by ?? null
      })
      .returning('*')
    return saved[0] || null
  }

  async function setActive(patch) {
    const where = { singleton: true }
    if (patch.is_active === true) where.last_test_ok = true
    const saved = await knex('odoo_connection')
      .where(where)
      .update({
        is_active: patch.is_active === true,
        updated_at: patch.updated_at,
        updated_by: patch.updated_by ?? null
      })
      .returning('*')
    return saved[0] || null
  }

  return { load, save, saveTestResult, setActive }
}

module.exports = { createOdooConnectionRepository }
