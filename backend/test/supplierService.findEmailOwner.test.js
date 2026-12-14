const test = require('node:test')
const assert = require('node:assert/strict')

const knexMod = require.resolve('../db/knex')
const serviceMod = require.resolve('../services/supplierService')
const originalKnex = require.cache[knexMod]

function loadWith(rows) {
  const calls = { table: null, ilike: null, where: [] }
  const api = {
    leftJoin() { return api },
    select() { return api },
    whereILike(col, val) { calls.ilike = [col, val]; return api },
    where(...args) { calls.where.push(args); return api },
    first: async () => rows.shift() ?? null
  }
  const db = (table) => { calls.table = table; return api }
  require.cache[knexMod] = { id: knexMod, filename: knexMod, loaded: true, exports: { db } }
  delete require.cache[serviceMod]
  return { service: require('../services/supplierService'), calls }
}

test.after(() => {
  if (originalKnex) require.cache[knexMod] = originalKnex
  else delete require.cache[knexMod]
  delete require.cache[serviceMod]
})

test('correo vacío o no texto: null sin consultar', async () => {
  const { service, calls } = loadWith([{ id: 'x' }])
  assert.equal(await service.findEmailOwner(''), null)
  assert.equal(await service.findEmailOwner('   '), null)
  assert.equal(await service.findEmailOwner(undefined), null)
  assert.equal(calls.table, null)
})

test('persona natural: devuelve su nombre y busca en minúsculas', async () => {
  const { service, calls } = loadWith([
    { id: 'p1', supplier_type: 'persona_natural', full_name: 'Simón Hermosilla', razon_social: null }
  ])
  const owner = await service.findEmailOwner('  Simon.H@Gmail.com ')
  assert.deepEqual(owner, { id: 'p1', name: 'Simón Hermosilla' })
  assert.equal(calls.ilike[1], 'simon.h@gmail.com')
})

test('empresa: devuelve la razón social', async () => {
  const { service } = loadWith([
    { id: 'e1', supplier_type: 'empresa', full_name: null, razon_social: 'Acme SpA' }
  ])
  assert.deepEqual(await service.findEmailOwner('a@acme.cl'), { id: 'e1', name: 'Acme SpA' })
})

test('sin dueño: null', async () => {
  const { service } = loadWith([])
  assert.equal(await service.findEmailOwner('libre@x.cl'), null)
})

test('el guion bajo y el % del correo no valen como comodín', async () => {
  const { service, calls } = loadWith([])
  await service.findEmailOwner('a_b%c@x.cl')
  assert.equal(calls.ilike[1], 'a\\_b\\%c@x.cl')
})

test('excludeId deja fuera al propio proveedor', async () => {
  const { service, calls } = loadWith([])
  await service.findEmailOwner('a@x.cl', { excludeId: 'yo' })
  assert.deepEqual(calls.where, [['owner.id', '<>', 'yo']])
  const otra = loadWith([])
  await otra.service.findEmailOwner('a@x.cl')
  assert.deepEqual(otra.calls.where, [])
})

test('sin nombre registrado: «otro proveedor»', async () => {
  const { service } = loadWith([{ id: 'p1', supplier_type: 'persona_natural', full_name: null }])
  assert.deepEqual(await service.findEmailOwner('a@x.cl'), { id: 'p1', name: 'otro proveedor' })
})
