const test = require('node:test')
const assert = require('node:assert/strict')

const { createSigningHarness, attemptRow } = require('./firmeMemoryDb')

const NOW = new Date('2026-12-02T16:07:00.000Z')

function harness(status = 'pending_signature') {
  return createSigningHarness({
    now: NOW,
    rows: {
      draft: { status: 'in_signature' },
      attempts: [attemptRow({ status, approved_at: new Date('2026-11-23T15:00:00.000Z') })]
    }
  })
}

test('el reenvío informa a quién se envió y la nueva fecha: 10 días desde ahora', async () => {
  const h = harness()
  const result = await h.service.resendLink(h.db.tables.firme_signing[0].id)
  assert.equal(result.ok, true)
  assert.equal(result.data.status, 'pending_signature')
  assert.equal(result.data.signee_email, 'ana@ejemplo.cl')
  assert.equal(result.data.valid_days, 10)
  assert.equal(result.data.link_renewed_at, NOW.toISOString())
  assert.equal(result.data.expires_at, new Date(NOW.getTime() + 10 * 24 * 3600 * 1000).toISOString())
})

test('también en un intento vencido, y por borrador (resendLinkForDraft)', async () => {
  const h = harness('expired')
  const result = await h.service.resendLinkForDraft(h.db.tables.firme_signing[0].draft_document_id)
  assert.equal(result.ok, true)
  assert.equal(result.data.valid_days, 10)
  assert.equal(result.data.expires_at, new Date(NOW.getTime() + 10 * 24 * 3600 * 1000).toISOString())
})

test('listInSignature trae cuándo vence el enlace vigente (y cambia tras reenviar)', async () => {
  const h = harness()
  const before = (await h.service.listInSignature())[0]
  assert.equal(before.link_expires_at, new Date('2026-12-03T15:00:00.000Z').toISOString())
  await h.service.resendLink(h.db.tables.firme_signing[0].id)
  const after = (await h.service.listInSignature())[0]
  assert.equal(after.link_expires_at, new Date(NOW.getTime() + 10 * 24 * 3600 * 1000).toISOString())
})
