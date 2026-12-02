const test = require('node:test')
const assert = require('node:assert/strict')

const { createSigningHarness, attemptRow } = require('./firmeMemoryDb')
const { createFirmeSigningService } = require('../services/firmeSigningService')
const { FirmeClientError } = require('../lib/firmeClient')

const APPROVED = new Date('2026-11-19T18:00:00.000Z')
const RESEND_AT = new Date('2026-11-30T20:51:00.000Z')
const HOUR = 3600 * 1000
const SENT = new Date('2026-11-27T12:00:00.000Z')

function setup({ status = 'pending_signature', alerts = true, resendError } = {}) {
  const harness = createSigningHarness({
    now: RESEND_AT,
    resendError,
    rows: {
      draft: { status: 'in_signature' },
      attempts: [
        attemptRow({
          status,
          approved_at: APPROVED,
          ...(alerts ? { expiry_alert_48_sent_at: SENT, expiry_alert_24_sent_at: SENT } : {})
        })
      ],
      company: { email: 'a@x.cl' }
    }
  })
  return harness
}

test('reenviar un intento pendiente reinicia el reloj y borra los avisos enviados', async () => {
  const h = setup()
  const row = h.db.tables.firme_signing[0]
  const result = await h.service.resendLink(row.id)
  assert.equal(result.ok, true)
  assert.equal(row.status, 'pending_signature')
  assert.equal(new Date(row.link_renewed_at).toISOString(), RESEND_AT.toISOString())
  assert.equal(row.expiry_alert_48_sent_at, null)
  assert.equal(row.expiry_alert_24_sent_at, null)
})

test('reenviar un intento vencido también lo reabre y borra los avisos', async () => {
  const h = setup({ status: 'expired' })
  const row = h.db.tables.firme_signing[0]
  const result = await h.service.resendLink(row.id)
  assert.equal(result.data.status, 'pending_signature')
  assert.equal(row.expiry_alert_48_sent_at, null)
  assert.ok(row.link_renewed_at)
})

test('si Firme rechaza el reenvío, no se toca nada', async () => {
  const h = setup({ resendError: new FirmeClientError('no', { status: 422, code: 'FIRME_API_ERROR' }) })
  const row = h.db.tables.firme_signing[0]
  const result = await h.service.resendLink(row.id)
  assert.equal(result.ok, false)
  assert.equal(row.link_renewed_at, undefined)
  assert.ok(row.expiry_alert_48_sent_at)
})

test('tras reenviar, la nueva ventana vuelve a avisar a 48 h y 24 h', async () => {
  const h = setup()
  const sent = []
  const make = (now) =>
    createFirmeSigningService({
      db: h.db,
      storageService: {},
      emailService: { async sendExpiryAlertEmail(p) { sent.push(p.hours); return { ok: true } } },
      firmeClient: h.client,
      now: () => now,
      environment: 'dev',
      firmeConfigured: true,
      logger: { error() {} }
    })
  await h.service.resendLink(h.db.tables.firme_signing[0].id)
  const expiry = RESEND_AT.getTime() + 10 * 24 * HOUR

  assert.deepEqual(await make(new Date(expiry - 100 * HOUR)).sendExpiryAlerts(), { avisos: 0, contratos: 0 })
  await make(new Date(expiry - 40 * HOUR)).sendExpiryAlerts()
  await make(new Date(expiry - 20 * HOUR)).sendExpiryAlerts()
  assert.deepEqual(sent, [48, 24])
})
