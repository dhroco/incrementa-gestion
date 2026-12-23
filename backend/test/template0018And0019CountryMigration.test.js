const test = require('node:test')
const assert = require('node:assert/strict')
const { up, down, BACKUP_NOTE } = require('../migrations/202612150002_template_0018_0019_country_cl')

/** knex mínimo en memoria para las tres tablas/operaciones que usa la migración. */
function createKnex({ templates, backups = [] }) {
  const state = { templates: templates.map((t) => ({ ...t })), backups: backups.map((b) => ({ ...b })) }

  function builder(table) {
    const filters = []
    const api = {
      select() {
        return api
      },
      whereIn(column, values) {
        filters.push((row) => values.includes(row[column]))
        return api
      },
      where(condition) {
        filters.push((row) => Object.entries(condition).every(([key, value]) => row[key] === value))
        return api
      },
      async insert(row) {
        assert.equal(table, 'template_content_backup')
        state.backups.push({ ...row })
      },
      async update(patch) {
        assert.equal(table, 'template')
        for (const row of state.templates.filter((r) => filters.every((f) => f(r)))) Object.assign(row, patch)
      },
      async del() {
        assert.equal(table, 'template_content_backup')
        state.backups = state.backups.filter((row) => !filters.every((f) => f(row)))
      },
      then(resolve, reject) {
        const source = table === 'template' ? state.templates : state.backups
        return Promise.resolve(source.filter((row) => filters.every((f) => f(row)))).then(resolve, reject)
      }
    }
    return api
  }

  const knex = (table) => builder(table)
  return { knex, state }
}

const CONTENT_A = { type: 'doc', content: [{ type: 'paragraph' }] }
const base = () => [
  { id: 't18', code: 'CONTRATO_0018', country_code: null, content_json: CONTENT_A },
  { id: 't19', code: 'CONTRATO_0019', country_code: null, content_json: CONTENT_A },
  { id: 't01', code: 'CONTRATO_0001', country_code: 'CL', content_json: CONTENT_A },
  { id: 't16', code: 'CONTRATO_0016', country_code: 'MX', content_json: CONTENT_A }
]

test('deja CL en 0018 y 0019, guarda respaldo y no toca las demás plantillas', async () => {
  const { knex, state } = createKnex({ templates: base() })
  await up(knex)
  const byCode = Object.fromEntries(state.templates.map((t) => [t.code, t.country_code]))
  assert.deepEqual(byCode, {
    CONTRATO_0018: 'CL',
    CONTRATO_0019: 'CL',
    CONTRATO_0001: 'CL',
    CONTRATO_0016: 'MX'
  })
  assert.equal(state.backups.length, 2)
  assert.deepEqual(state.backups.map((b) => b.note), [BACKUP_NOTE, BACKUP_NOTE])
  assert.deepEqual(state.backups.map((b) => b.template_id).sort(), ['t18', 't19'])
  assert.deepEqual(state.backups[0].content_json, CONTENT_A)
})

test('es idempotente: una segunda vez no cambia nada ni duplica respaldos', async () => {
  const { knex, state } = createKnex({ templates: base() })
  await up(knex)
  await up(knex)
  assert.equal(state.backups.length, 2)
  assert.equal(state.templates.filter((t) => t.country_code === 'CL').length, 3)
})

test('aborta sin cambiar nada si falta una de las dos plantillas', async () => {
  const templates = base().filter((t) => t.code !== 'CONTRATO_0019')
  const { knex, state } = createKnex({ templates })
  await assert.rejects(() => up(knex), /No se encontraron CONTRATO_0018 y CONTRATO_0019/)
  assert.equal(state.templates.find((t) => t.code === 'CONTRATO_0018').country_code, null)
  assert.equal(state.backups.length, 0)
})

test('aborta sin cambiar nada si alguna ya tiene otro país', async () => {
  const templates = base()
  templates[0].country_code = 'MX'
  const { knex, state } = createKnex({ templates })
  await assert.rejects(() => up(knex), /país distinto de vacío o CL/)
  assert.equal(state.templates.find((t) => t.code === 'CONTRATO_0019').country_code, null)
  assert.equal(state.backups.length, 0)
})

test('down deja el país vacío solo en las dos y borra su respaldo', async () => {
  const { knex, state } = createKnex({ templates: base() })
  await up(knex)
  await down(knex)
  const byCode = Object.fromEntries(state.templates.map((t) => [t.code, t.country_code]))
  assert.equal(byCode.CONTRATO_0018, null)
  assert.equal(byCode.CONTRATO_0019, null)
  assert.equal(byCode.CONTRATO_0001, 'CL')
  assert.equal(byCode.CONTRATO_0016, 'MX')
  assert.equal(state.backups.length, 0)
})
