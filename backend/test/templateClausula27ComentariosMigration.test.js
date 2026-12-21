const test = require('node:test')
const assert = require('node:assert/strict')

const fixtures = require('./fixtures/plantillas-clausula-2-7-comentarios.json')
const migration = require('../migrations/202612210001_template_quitar_clausula_2_7_comentarios')
const { removeClause27Comentarios, TEMPLATE_CODES } = require('../utils/templateClausula27Comentarios')

const NOTE = 'plantillas-quitar-clausula-2-7-comentarios'

function fakeKnex({ templates, backups = [] }) {
  const state = { templates: templates.map((r) => ({ ...r })), backups: backups.map((r) => ({ ...r })), calls: [] }
  const knex = (table) => {
    if (table === 'template') {
      return {
        select() {
          return { whereIn: async (_c, codes) => state.templates.filter((r) => codes.includes(r.code)).map((r) => ({ ...r })) }
        },
        where({ id }) {
          return {
            update: async (patch) => {
              state.calls.push(['update', id])
              Object.assign(state.templates.find((t) => t.id === id), patch)
            }
          }
        }
      }
    }
    return {
      insert: async (row) => {
        state.calls.push(['backup', row.template_id])
        state.backups.push({ ...row })
      },
      where({ note }) {
        return {
          select: async () => state.backups.filter((b) => b.note === note).map((b) => ({ ...b })),
          del: async () => {
            state.backups = state.backups.filter((b) => b.note !== note)
          }
        }
      }
    }
  }
  return { knex, state }
}

const rows = (prefix = 'id') => TEMPLATE_CODES.map((code) => ({ id: `${prefix}-${code}`, code, content_json: structuredClone(fixtures[code]) }))
const mexico = [
  { id: 'mx16', code: 'CONTRATO_0016', content_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'México' }] }] } },
  { id: 'mx17', code: 'CONTRATO_0017', content_json: { type: 'doc', content: [] } }
]

test('up modifica las 17 plantillas, respalda antes de modificar y no toca las de México', async () => {
  const { knex, state } = fakeKnex({ templates: [...rows(), ...mexico] })
  await migration.up(knex)
  assert.equal(state.backups.length, 17)
  for (const code of TEMPLATE_CODES) {
    const row = state.templates.find((t) => t.code === code)
    assert.deepEqual(row.content_json, removeClause27Comentarios(fixtures[code], code).content)
    assert.deepEqual(state.backups.find((b) => b.template_id === row.id).content_json, fixtures[code])
    assert.equal(state.backups.find((b) => b.template_id === row.id).note, NOTE)
  }
  assert.deepEqual(state.templates.find((t) => t.code === 'CONTRATO_0016').content_json, mexico[0].content_json)
  assert.equal(state.templates.filter((t) => t.id.startsWith('mx')).length, 2)
  state.calls.forEach((c, i) => c[0] === 'update' && assert.equal(state.calls[i - 1][0], 'backup'))
})

test('funciona con ids distintos, deja el mismo resultado en ambos ambientes y es idempotente', async () => {
  const a = fakeKnex({ templates: rows('pre') })
  const b = fakeKnex({ templates: rows('prod') })
  await migration.up(a.knex)
  await migration.up(b.knex)
  const only = (s) => s.templates.map((t) => t.content_json)
  assert.deepEqual(only(a.state), only(b.state))
  a.state.calls.length = 0
  await migration.up(a.knex)
  assert.equal(a.state.calls.length, 0)
  assert.equal(a.state.backups.length, 17)
})

test('si una plantilla no coincide, se detiene sin modificar ninguna ni respaldar', async () => {
  const templates = rows()
  const bad = templates.find((t) => t.code === 'CONTRATO_0013')
  const target = bad.content_json.content.find((n) => n.type === 'paragraph' && n.content?.[0]?.text?.startsWith('2.7'))
  target.content = target.content.map((n) => (n.text ? { ...n, text: n.text.replace('7 días corridos', '8 días corridos') } : n))
  const { knex, state } = fakeKnex({ templates })
  await assert.rejects(() => migration.up(knex), /2\.7/)
  assert.equal(state.calls.length, 0)
  assert.equal(state.backups.length, 0)
})

test('si no hay ninguna de las plantillas, falla con un mensaje claro', async () => {
  const { knex } = fakeKnex({ templates: mexico })
  await assert.rejects(() => migration.up(knex), /No se encontró ninguna/)
})

test('down restaura el contenido anterior y borra solo sus respaldos', async () => {
  const other = { id: 'o', template_id: 'id-CONTRATO_0001', content_json: { x: 1 }, note: 'otra' }
  const { knex, state } = fakeKnex({ templates: rows(), backups: [other] })
  await migration.up(knex)
  await migration.down(knex)
  for (const code of TEMPLATE_CODES) {
    assert.deepEqual(state.templates.find((t) => t.code === code).content_json, fixtures[code])
  }
  assert.deepEqual(state.backups, [other])
})
