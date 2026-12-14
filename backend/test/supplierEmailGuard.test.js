const test = require('node:test')
const assert = require('node:assert/strict')
const { checkSharedEmail } = require('../services/supplierEmailGuard')

test('sin findEmailOwner en el servicio no valida', async () => {
  assert.equal(await checkSharedEmail({ service: {}, payload: { email: 'a@b.cl' } }), null)
})

test('sin correo en el payload no consulta', async () => {
  let llamadas = 0
  const service = { findEmailOwner: async () => { llamadas += 1; return null } }
  assert.equal(await checkSharedEmail({ service, payload: { phone: '+56911112222' } }), null)
  assert.equal(await checkSharedEmail({ service, payload: { email: '   ' } }), null)
  assert.equal(await checkSharedEmail({ service, payload: undefined }), null)
  assert.equal(llamadas, 0)
})

test('correo libre: pasa', async () => {
  const service = { findEmailOwner: async () => null }
  assert.equal(await checkSharedEmail({ service, payload: { email: 'libre@x.cl' } }), null)
})

test('correo de otro proveedor: 409 EMAIL_IN_USE con el nombre del dueño', async () => {
  let recibido = null
  const service = {
    findEmailOwner: async (email, opts) => {
      recibido = { email, opts }
      return { id: 'p1', name: 'Simón Hermosilla' }
    }
  }
  const out = await checkSharedEmail({ service, payload: { email: 'Simon@X.cl' }, excludeId: 'yo' })
  assert.equal(out.ok, false)
  assert.equal(out.status, 409)
  assert.equal(out.code, 'EMAIL_IN_USE')
  assert.ok(out.message.includes('Simón Hermosilla'))
  assert.deepEqual(out.data.owner, { id: 'p1', name: 'Simón Hermosilla' })
  assert.deepEqual(recibido, { email: 'Simon@X.cl', opts: { excludeId: 'yo' } })
})

test('allow_shared_email: true salta la validación sin consultar', async () => {
  let llamadas = 0
  const service = { findEmailOwner: async () => { llamadas += 1; return { id: 'p1', name: 'X' } } }
  const out = await checkSharedEmail({ service, payload: { email: 'a@b.cl', allow_shared_email: true } })
  assert.equal(out, null)
  assert.equal(llamadas, 0)
})

test('allow_shared_email distinto de true (texto «true») no salta la validación', async () => {
  const service = { findEmailOwner: async () => ({ id: 'p1', name: 'X' }) }
  const out = await checkSharedEmail({ service, payload: { email: 'a@b.cl', allow_shared_email: 'true' } })
  assert.equal(out.code, 'EMAIL_IN_USE')
})
