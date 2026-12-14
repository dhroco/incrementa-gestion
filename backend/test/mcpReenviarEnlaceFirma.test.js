const test = require('node:test')
const assert = require('node:assert/strict')

const DRAFT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function createMockServer() {
  const tools = new Map()
  return {
    tool(name, description, schema, handler) {
      tools.set(name, { description, schema, handler })
    },
    getTool(name) {
      return tools.get(name)
    }
  }
}

async function setup(firme) {
  const { registerMcpTools } = await import('../mcpTools.mjs')
  const server = createMockServer()
  registerMcpTools(server, {
    db: () => ({ select() { return this }, orderBy() { return this }, then(r) { return Promise.resolve(r([])) } }),
    supplierService: {},
    clientService: {},
    standardTemplatesService: {},
    documentBuilderService: {},
    contractsQueryService: {},
    contractSigningService: {},
    storageService: {},
    getUserProfileIdByUserId: async () => 'profile-1',
    firmeSigningService: firme
  })
  return server
}

async function call(server, name, args) {
  const raw = await server.getTool(name).handler(args)
  return JSON.parse(raw.content[0].text)
}

test('reenviar_enlace_firma reenvía por borrador y dice que se reactivan los 10 días con la fecha', async () => {
  let received = null
  const server = await setup({
    resendLinkForDraft: async (id) => {
      received = id
      return {
        ok: true,
        data: {
          id: 's1',
          status: 'pending_signature',
          signee_email: 'ana@ejemplo.cl',
          valid_days: 10,
          expires_at: '2026-12-12T16:07:00.000Z'
        }
      }
    }
  })
  const out = await call(server, 'reenviar_enlace_firma', { draftDocumentId: DRAFT_ID })
  assert.equal(received, DRAFT_ID)
  assert.equal(out.ok, true)
  assert.equal(out.data.sent_to, 'ana@ejemplo.cl')
  assert.equal(out.data.valid_days, 10)
  assert.match(out.data.expires_at_text, /diciembre/)
  assert.match(out.data.mensaje, /ana@ejemplo\.cl/)
  assert.match(out.data.mensaje, /se reactivan los 10 días/)
  assert.match(out.data.mensaje, /vence el/)
  assert.match(out.data.mensaje, /no-reply@mail\.firme\.cl/)
})

test('la descripción obliga a confirmar y a informar los 10 días, y estado_firma la referencia', async () => {
  const server = await setup({ resendLinkForDraft: async () => ({ ok: true, data: {} }) })
  const { description } = server.getTool('reenviar_enlace_firma')
  assert.match(description, /REACTIVAN los 10 días/)
  assert.match(description, /confirma explícitamente/)
  assert.match(description, /enlace anterior deja de funcionar/)
  assert.match(server.getTool('estado_firma').description, /reenviar_enlace_firma/)
})

test('si el servicio rechaza el reenvío devuelve el error, sin mensaje de éxito', async () => {
  const server = await setup({
    resendLinkForDraft: async () => ({ ok: false, status: 409, code: 'ENLACE_NO_RENOVABLE', message: 'No se puede renovar.' })
  })
  const out = await call(server, 'reenviar_enlace_firma', { draftDocumentId: DRAFT_ID })
  assert.equal(out.ok, false)
  assert.equal(out.error?.code ?? out.code, 'ENLACE_NO_RENOVABLE')
  assert.equal(JSON.stringify(out).includes('se reactivan'), false)
})

test('sin Firme disponible responde FIRME_NO_DISPONIBLE', async () => {
  const server = await setup(null)
  const out = await call(server, 'reenviar_enlace_firma', { draftDocumentId: DRAFT_ID })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'FIRME_NO_DISPONIBLE')
})

test('estado_firma incluye link_expires_at', async () => {
  const server = await setup({
    refreshForDraft: async () => ({ ok: true, data: { status: 'pending_signature' } }),
    listInSignature: async () => [
      { id: DRAFT_ID, status: 'pending_signature', signee_email: 'a@x.cl', link_expires_at: '2026-12-12T16:07:00.000Z' }
    ]
  })
  const out = await call(server, 'estado_firma', { draftDocumentId: DRAFT_ID })
  assert.equal(out.data.link_expires_at, '2026-12-12T16:07:00.000Z')
})
