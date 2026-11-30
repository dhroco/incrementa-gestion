const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('crypto')

const { createSigningHarness, attemptRow, sha256Hex } = require('./firmeMemoryDb')
const { createFirmeSigningService } = require('../services/firmeSigningService')
const { createMemoryDb } = require('./firmeMemoryDb')

// Firme no vence el documento: tras nuestros 10 días el firmante puede pedir un enlace nuevo y firmar.
// Esos intentos («vencidos» en nuestra base) se siguen revisando y, si Firme dice SIGNED, se registran.

const APPROVED = new Date('2026-10-26T15:00:00.000Z')
const NOW = new Date('2026-11-30T15:00:00.000Z') // 35 días después
const STAMPED = Buffer.from('PDF-ESTAMPADO-ORIGINAL')
const SIGNED = Buffer.concat([STAMPED, Buffer.from('\n/ByteRange [0 10 20 30]\n%%EOF')])
const REMOTE_SIGNED = {
  status: 'SIGNED',
  signedOn: '2026-11-30T14:00:00.000Z',
  signees: [{ signedOn: '2026-11-30T14:00:00.000Z' }]
}

function harness({ remote, status = 'expired', checked = null, approved = APPROVED } = {}) {
  return createSigningHarness({
    now: NOW,
    originalPdf: Buffer.from('PDF-ORIGINAL'),
    rows: {
      draft: { status: 'in_signature' },
      attempts: [
        attemptRow({
          status,
          approved_at: approved,
          last_checked_at: checked,
          stamped_sha256: sha256Hex(STAMPED),
          stamped_byte_length: STAMPED.length
        })
      ]
    },
    getDocument: () => remote,
    downloadSignedPdf: () => SIGNED,
    evidence: { logs: [], signees: [] }
  })
}

test('refrescar un vencido que Firme ya tiene firmado lo registra y manda el correo', async () => {
  const h = harness({ remote: REMOTE_SIGNED })
  const id = h.db.tables.firme_signing[0].id
  const result = await h.service.refresh(id, { reviewExpired: true })
  assert.equal(result.data.status, 'signed')
  assert.equal(h.db.tables.document.length, 1)
  assert.equal(h.db.tables.draft_document[0].status, 'signed')
  assert.equal(h.emails.length, 1)
})

test('un vencido que sigue pendiente en Firme sigue vencido y no crea documento', async () => {
  const h = harness({ remote: { status: 'PENDING_SIGNATURE', signedOn: null, signees: [{ signedOn: null }] } })
  const id = h.db.tables.firme_signing[0].id
  const result = await h.service.refresh(id, { reviewExpired: true })
  assert.equal(result.data.status, 'expired')
  assert.equal(h.db.tables.document.length, 0)
  assert.equal(h.emails.length, 0)
})

test('sin la opción de revisar vencidos, un vencido no se toca ni se consulta a Firme', async () => {
  const h = harness({ remote: REMOTE_SIGNED })
  const id = h.db.tables.firme_signing[0].id
  const result = await h.service.refresh(id)
  assert.equal(result.data.status, 'expired')
  assert.equal(h.calls.getDocument.length, 0)
})

test('el botón de actualizar el contrato (refreshForDraft) también revisa un vencido', async () => {
  const h = harness({ remote: REMOTE_SIGNED })
  const result = await h.service.refreshForDraft(h.db.tables.firme_signing[0].draft_document_id)
  assert.equal(result.data.status, 'signed')
})

test('el barrido revisa los vencidos sin revisar hace más de una hora y cuenta los rescatados', async () => {
  const h = harness({ remote: REMOTE_SIGNED, checked: new Date(NOW.getTime() - 2 * 3600 * 1000) })
  const summary = await h.service.sweepPending()
  assert.equal(summary.rescatados, 1)
  assert.equal(summary.finalizados, 1)
  assert.equal(h.db.tables.firme_signing[0].status, 'signed')
})

test('el barrido no vuelve a consultar un vencido revisado hace menos de una hora', async () => {
  const h = harness({ remote: REMOTE_SIGNED, checked: new Date(NOW.getTime() - 10 * 60 * 1000) })
  const summary = await h.service.sweepPending()
  assert.equal(summary.rescatados, 0)
  assert.equal(h.calls.getDocument.length, 0)
  assert.equal(h.db.tables.firme_signing[0].status, 'expired')
})

test('el barrido deja de consultar vencidos de más de 90 días', async () => {
  const old = new Date(NOW.getTime() - 100 * 24 * 3600 * 1000)
  const h = harness({ remote: REMOTE_SIGNED, approved: old })
  await h.service.sweepPending()
  assert.equal(h.calls.getDocument.length, 0)
  assert.equal(h.db.tables.firme_signing[0].status, 'expired')
})

test('un vencido rechazado en Firme pasa a rechazado', async () => {
  const h = harness({ remote: { status: 'REJECTED', signees: [{ rejectionDetail: 'no quiero' }] } })
  const result = await h.service.refresh(h.db.tables.firme_signing[0].id, { reviewExpired: true })
  assert.equal(result.data.status, 'rejected')
})

// --- Webhook: el aviso de Firme de un intento vencido también lo procesa ---
const PAIR = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
})
const CODE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

function signedNotification(message) {
  const base = {
    Type: 'Notification',
    MessageId: 'msg-venc-1',
    TopicArn: 'arn:aws:sns:sa-east-1:1:topic',
    Message: JSON.stringify(message),
    Timestamp: '2026-11-30T15:00:00.000Z'
  }
  const fields = ['Message', 'MessageId', 'Timestamp', 'TopicArn', 'Type']
  const signer = crypto.createSign('RSA-SHA256')
  signer.update(fields.map((k) => `${k}\n${base[k]}\n`).join(''))
  return {
    ...base,
    Signature: signer.sign(PAIR.privateKey, 'base64'),
    SignatureVersion: '2',
    SigningCertURL: 'https://sns.sa-east-1.amazonaws.com/SimpleNotificationService.pem'
  }
}

test('el webhook de un intento vencido consulta a Firme y lo registra', async () => {
  const consulted = []
  const db = createMemoryDb({
    firme_signing: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        draft_document_id: '11111111-1111-4111-8111-111111111111',
        attempt: 1,
        status: 'expired',
        document_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        approved_at: APPROVED.toISOString(),
        firme_document_code: CODE,
        firme_signee_private_code: 'priv-1'
      }
    ],
    firme_webhook_event: [],
    draft_document: []
  })
  const service = createFirmeSigningService({
    db,
    firmeClient: {
      async getDocument(code) {
        consulted.push(code)
        return { status: 'PENDING_SIGNATURE', signees: [{}] }
      },
      async getQuota() {
        return { simple: 1 }
      }
    },
    storageService: {},
    emailService: {},
    fetchImpl: async (url) =>
      String(url).endsWith('.pem') ? { ok: true, text: async () => PAIR.publicKey } : { ok: true, text: async () => '' },
    firmeConfigured: true,
    environment: 'dev',
    now: () => NOW,
    logger: { error() {} }
  })
  const message = signedNotification({ type: 'document.signed', data: { document_code: CODE } })
  const result = await service.handleWebhook({ rawBody: JSON.stringify(message), headers: {} })
  assert.deepEqual(result, { ok: true })
  assert.deepEqual(consulted, [CODE])
  assert.equal(db.tables.firme_webhook_event[0].firme_signing_id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
})
