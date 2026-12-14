const test = require('node:test')
const assert = require('node:assert/strict')
const { pickDueAlerts, HOUR_MS } = require('../utils/firmeExpiryAlerts')

const TTL = 10 * 24 * HOUR_MS
const APPROVED = new Date('2026-11-23T15:00:00.000Z')
const EXPIRES = new Date(APPROVED.getTime() + TTL)
const at = (hoursLeft) => new Date(EXPIRES.getTime() - hoursLeft * HOUR_MS)

test('el aviso de 24 h no pisa la fecha del de 48 h ya registrada', () => {
  const attempt = { id: 'a', status: 'pending_signature', approved_at: APPROVED, expiry_alert_48_sent_at: new Date('2026-12-01T15:20:00Z') }
  const [due] = pickDueAlerts([attempt], at(20), TTL)
  assert.equal(due.hours, 24)
  assert.deepEqual(due.mark, ['expiry_alert_24_sent_at'])
})

test('sin aviso previo, el de 24 h marca ambas (se salteó el de 48 h)', () => {
  const [due] = pickDueAlerts([{ id: 'a', status: 'pending_signature', approved_at: APPROVED }], at(20), TTL)
  assert.deepEqual(due.mark, ['expiry_alert_48_sent_at', 'expiry_alert_24_sent_at'])
})
