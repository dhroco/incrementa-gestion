const test = require('node:test')
const assert = require('node:assert/strict')

const DRAFT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SUPPLIER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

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

const suggestion = {
  first_names: 'JOSE TOMAS',
  last_name: 'GOYCOOLEA',
  maternal_last_name: 'X',
  document_number: '19.891.768-0',
  email: 'goywatches@gmail.com'
}

async function setup({ firme, supplier } = {}) {
  const { registerMcpTools } = await import('../mcpTools.mjs')
  const server = createMockServer()
  registerMcpTools(server, {
    db: () => ({ select() { return this }, orderBy() { return this }, then(r) { return Promise.resolve(r([])) } }),
    supplierService: supplier ?? {},
    clientService: {},
    standardTemplatesService: {},
    documentBuilderService: {},
    contractsQueryService: {},
    contractSigningService: {
      listPendingSignature: async () => ({
        ok: true,
        data: { items: [{ id: DRAFT_ID, signee_suggestion: suggestion }] }
      })
    },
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

function firmeFalso() {
  const state = { enviados: 0, args: null }
  return {
    state,
    getSigningMode: async () => 'firme',
    sendToFirme: async (args) => {
      state.enviados += 1
      state.args = args
      return { ok: true, status: 202, data: { signingId: 's1', status: 'pending_signature' } }
    }
  }
}

// ---- #2 confirmación del destinatario

test('firmar sin confirmo_envio_a NO envía y devuelve el destinatario para mostrar', async () => {
  const firme = firmeFalso()
  const server = await setup({ firme })
  const out = await call(server, 'firmar_contrato_electronico', { draftDocumentId: DRAFT_ID })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'CONFIRMAR_DESTINATARIO')
  assert.equal(firme.state.enviados, 0)
  assert.deepEqual(out.data.destinatario, {
    nombres: 'JOSE TOMAS GOYCOOLEA X',
    rut: '19.891.768-0',
    correo: 'goywatches@gmail.com'
  })
  assert.ok(out.message.includes('confirmo_envio_a'))
})

test('firmar con un correo confirmado distinto del de destino NO envía', async () => {
  const firme = firmeFalso()
  const server = await setup({ firme })
  const out = await call(server, 'firmar_contrato_electronico', {
    draftDocumentId: DRAFT_ID,
    confirmo_envio_a: 'simon.hermosilla.p@gmail.com'
  })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'CONFIRMAR_DESTINATARIO')
  assert.equal(firme.state.enviados, 0)
  assert.ok(out.message.includes('no coincide'))
})

test('firmar con el correo correcto confirmado (sin importar mayúsculas ni espacios) envía', async () => {
  const firme = firmeFalso()
  const server = await setup({ firme })
  const out = await call(server, 'firmar_contrato_electronico', {
    draftDocumentId: DRAFT_ID,
    confirmo_envio_a: '  GoyWatches@Gmail.com '
  })
  assert.equal(out.ok, true)
  assert.equal(firme.state.enviados, 1)
  assert.equal(out.data.sentTo, 'goywatches@gmail.com')
})

test('si la persona corrige el correo, hay que confirmar el corregido', async () => {
  const firme = firmeFalso()
  const server = await setup({ firme })
  const sinConfirmar = await call(server, 'firmar_contrato_electronico', {
    draftDocumentId: DRAFT_ID,
    firmante: { email: 'nuevo@example.com' }
  })
  assert.equal(sinConfirmar.code, 'CONFIRMAR_DESTINATARIO')
  assert.equal(sinConfirmar.data.destinatario.correo, 'nuevo@example.com')
  assert.equal(firme.state.enviados, 0)

  const conViejo = await call(server, 'firmar_contrato_electronico', {
    draftDocumentId: DRAFT_ID,
    firmante: { email: 'nuevo@example.com' },
    confirmo_envio_a: 'goywatches@gmail.com'
  })
  assert.equal(conViejo.code, 'CONFIRMAR_DESTINATARIO')
  assert.equal(firme.state.enviados, 0)

  const ok = await call(server, 'firmar_contrato_electronico', {
    draftDocumentId: DRAFT_ID,
    firmante: { email: 'nuevo@example.com' },
    confirmo_envio_a: 'nuevo@example.com'
  })
  assert.equal(ok.ok, true)
  assert.equal(firme.state.args.signee.email, 'nuevo@example.com')
})

test('la descripción explica la confirmación y el parámetro está en el esquema', async () => {
  const server = await setup({ firme: firmeFalso() })
  const { description, schema } = server.getTool('firmar_contrato_electronico')
  assert.ok(description.includes('CONFIRMAR_DESTINATARIO'))
  assert.ok(description.includes('confirmo_envio_a'))
  assert.ok('confirmo_envio_a' in schema)
})

test('sin correo de destino no hay nada que confirmar: responde el servicio', async () => {
  const { registerMcpTools } = await import('../mcpTools.mjs')
  const server = createMockServer()
  let recibido = null
  registerMcpTools(server, {
    db: () => ({}),
    supplierService: {},
    clientService: {},
    standardTemplatesService: {},
    documentBuilderService: {},
    contractsQueryService: {},
    contractSigningService: { listPendingSignature: async () => ({ ok: true, data: { items: [] } }) },
    storageService: {},
    getUserProfileIdByUserId: async () => 'profile-1',
    firmeSigningService: {
      getSigningMode: async () => 'firme',
      sendToFirme: async (args) => {
        recibido = args
        return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'El campo correo del firmante está incompleto.' }
      }
    }
  })
  const out = await call(server, 'firmar_contrato_electronico', { draftDocumentId: DRAFT_ID })
  assert.equal(out.code, 'VALIDATION_ERROR')
  assert.equal(recibido.signee.email, '')
})

test('el flujo interna no pide correo de destino', async () => {
  const { registerMcpTools } = await import('../mcpTools.mjs')
  const server = createMockServer()
  let signed = 0
  registerMcpTools(server, {
    db: () => ({}),
    supplierService: {},
    clientService: {},
    standardTemplatesService: {},
    documentBuilderService: {},
    contractsQueryService: {},
    contractSigningService: {
      listPendingSignature: async () => ({ ok: true, data: { items: [] } }),
      signContract: async () => {
        signed += 1
        return { ok: true, data: { documentId: 'doc-1' } }
      }
    },
    storageService: {},
    getUserProfileIdByUserId: async () => 'profile-1',
    firmeSigningService: { getSigningMode: async () => 'internal' }
  })
  const out = await call(server, 'firmar_contrato_electronico', { draftDocumentId: DRAFT_ID })
  assert.equal(out.ok, true)
  assert.equal(signed, 1)
})

// ---- #1 correo repetido entre proveedores

test('crear_proveedor con el correo de otro proveedor responde EMAIL_IN_USE y no crea', async () => {
  let creados = 0
  const server = await setup({
    supplier: {
      findEmailOwner: async () => ({ id: 'otro', name: 'Simón Hermosilla' }),
      createSupplier: async () => {
        creados += 1
        return { ok: true, data: {} }
      }
    }
  })
  const out = await call(server, 'crear_proveedor', { payload: { email: 'simon@x.cl' } })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'EMAIL_IN_USE')
  assert.ok(out.message.includes('Simón Hermosilla'))
  assert.equal(creados, 0)
})

test('crear_proveedor con allow_shared_email: true crea', async () => {
  let creados = 0
  const server = await setup({
    supplier: {
      findEmailOwner: async () => ({ id: 'otro', name: 'Simón Hermosilla' }),
      createSupplier: async () => {
        creados += 1
        return { ok: true, data: { id: 'nuevo' } }
      }
    }
  })
  const out = await call(server, 'crear_proveedor', {
    payload: { email: 'simon@x.cl', allow_shared_email: true }
  })
  assert.equal(out.ok, true)
  assert.equal(creados, 1)
})

test('actualizar_proveedor con el correo de otro responde EMAIL_IN_USE y excluye al propio', async () => {
  let opts = null
  let actualizados = 0
  const server = await setup({
    supplier: {
      findEmailOwner: async (_email, o) => {
        opts = o
        return { id: 'otro', name: 'Simón Hermosilla' }
      },
      updateSupplier: async () => {
        actualizados += 1
        return { ok: true, data: {} }
      }
    }
  })
  const out = await call(server, 'actualizar_proveedor', {
    id: SUPPLIER_ID,
    payload: { email: 'simon@x.cl' }
  })
  assert.equal(out.code, 'EMAIL_IN_USE')
  assert.deepEqual(opts, { excludeId: SUPPLIER_ID })
  assert.equal(actualizados, 0)
})

test('actualizar_proveedor sin correo en el payload no consulta', async () => {
  let consultas = 0
  const server = await setup({
    supplier: {
      findEmailOwner: async () => {
        consultas += 1
        return null
      },
      updateSupplier: async () => ({ ok: true, data: {} })
    }
  })
  const out = await call(server, 'actualizar_proveedor', { id: SUPPLIER_ID, payload: { phone: '+56911112222' } })
  assert.equal(out.ok, true)
  assert.equal(consultas, 0)
})

test('las descripciones de crear y actualizar proveedor explican EMAIL_IN_USE y allow_shared_email', async () => {
  const server = await setup()
  for (const name of ['crear_proveedor', 'actualizar_proveedor']) {
    const { description } = server.getTool(name)
    assert.ok(description.includes('EMAIL_IN_USE'), name)
    assert.ok(description.includes('allow_shared_email'), name)
  }
})
