const test = require('node:test')
const assert = require('node:assert/strict')
const { createOdooClient, OdooError, validateOdooBaseUrl } = require('../lib/odooClient')

const API_KEY = 'clave-api-muy-secreta'
const BASE_URL = 'https://odoo.example.com'
const DATABASE = 'odoo_preprod'

function jsonResponse(status, body) {
  return {
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body)
    }
  }
}

function errorBag(err) {
  return JSON.stringify({
    message: err.message,
    code: err.code,
    status: err.status,
    odooName: err.odooName,
    odooMessage: err.odooMessage,
    debug: err.debug
  })
}

function assertNoSecret(err, extra = '') {
  const bag = errorBag(err)
  assert.equal(bag.includes(API_KEY), false)
  assert.equal(err.message.includes(API_KEY), false)
  if (extra) {
    assert.equal(bag.includes(extra), false)
    assert.equal(err.message.includes(extra), false)
  }
  assert.equal(Object.hasOwn(err, 'debug'), false)
}

test('call posts the exact JSON-2 request and returns the parsed body', async () => {
  let captured
  const client = createOdooClient({
    baseUrl: BASE_URL,
    database: DATABASE,
    apiKey: API_KEY,
    fetchImpl: async (url, init) => {
      captured = { url, method: init.method, headers: init.headers, body: init.body }
      return jsonResponse(200, [{ id: 7, name: 'Ada' }])
    }
  })
  const body = { domain: [['login', '=', 'tech']], limit: 1 }
  const result = await client.call('res.users', 'search_read', body)
  assert.equal(captured.url, `${BASE_URL}/json/2/res.users/search_read`)
  assert.equal(captured.method, 'POST')
  assert.equal(captured.headers.Authorization, `bearer ${API_KEY}`)
  assert.equal(captured.headers['X-Odoo-Database'], DATABASE)
  assert.equal(captured.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(captured.body), body)
  assert.deepEqual(result, [{ id: 7, name: 'Ada' }])
})

test('call passes redirect error so a redirect is not followed', async () => {
  let redirect
  const client = createOdooClient({
    baseUrl: BASE_URL,
    database: DATABASE,
    apiKey: API_KEY,
    fetchImpl: async (_url, init) => {
      redirect = init.redirect
      return jsonResponse(200, [])
    }
  })
  await client.call('res.users', 'search_read', {})
  assert.equal(redirect, 'error')
})

test('HTTP 401 and 403 map to ODOO_AUTH', async () => {
  for (const status of [401, 403]) {
    const client = createOdooClient({
      baseUrl: BASE_URL,
      database: DATABASE,
      apiKey: API_KEY,
      fetchImpl: async () => jsonResponse(status, { message: API_KEY })
    })
    await assert.rejects(
      () => client.call('res.users', 'search_read', {}),
      (err) => {
        assert.ok(err instanceof OdooError)
        assert.equal(err.code, 'ODOO_AUTH')
        assert.equal(err.status, status)
        assert.equal(err.message, 'La clave de API o el usuario no son válidos')
        assertNoSecret(err)
        return true
      }
    )
  }
})

test('HTTP 404 maps to ODOO_NOT_FOUND', async () => {
  const client = createOdooClient({
    baseUrl: BASE_URL,
    database: DATABASE,
    apiKey: API_KEY,
    fetchImpl: async () => jsonResponse(404, 'missing')
  })
  await assert.rejects(
    () => client.call('res.users', 'search_read', {}),
    (err) => {
      assert.equal(err.code, 'ODOO_NOT_FOUND')
      assert.equal(err.message, 'La URL o la base de datos no son correctas')
      assertNoSecret(err)
      return true
    }
  )
})

test('HTTP 500 keeps name and message and drops debug and the API key', async () => {
  const debug = 'TRACEBACK-DEBUG-VALUE'
  const client = createOdooClient({
    baseUrl: BASE_URL,
    database: DATABASE,
    apiKey: API_KEY,
    fetchImpl: async () =>
      jsonResponse(500, {
        name: 'AccessError',
        message: `falló ${API_KEY} al leer`,
        debug
      })
  })
  await assert.rejects(
    () => client.call('res.users', 'search_read', {}),
    (err) => {
      assert.equal(err.code, 'ODOO_API_ERROR')
      assert.equal(err.status, 500)
      assert.equal(err.odooName, 'AccessError')
      assert.equal(err.odooMessage, 'falló  al leer')
      assert.equal(err.message, 'Odoo respondió con error (AccessError): falló  al leer')
      assertNoSecret(err, debug)
      return true
    }
  )
})

test('a non-JSON body is ODOO_BAD_RESPONSE', async () => {
  const client = createOdooClient({
    baseUrl: BASE_URL,
    database: DATABASE,
    apiKey: API_KEY,
    fetchImpl: async () => jsonResponse(200, '<html>no-json</html>')
  })
  await assert.rejects(
    () => client.call('res.users', 'search_read', {}),
    (err) => {
      assert.equal(err.code, 'ODOO_BAD_RESPONSE')
      assert.equal(err.message, 'Odoo devolvió una respuesta que no es JSON')
      assertNoSecret(err)
      return true
    }
  )
})

test('a thrown fetch is ODOO_UNREACHABLE', async () => {
  const client = createOdooClient({
    baseUrl: BASE_URL,
    database: DATABASE,
    apiKey: API_KEY,
    fetchImpl: async () => {
      throw new Error(`connect ${API_KEY}`)
    }
  })
  await assert.rejects(
    () => client.call('res.users', 'search_read', {}),
    (err) => {
      assert.equal(err.code, 'ODOO_UNREACHABLE')
      assert.equal(err.status, null)
      assert.equal(err.message, 'No se pudo conectar con Odoo')
      assertNoSecret(err)
      return true
    }
  )
})

test('an aborted fetch is ODOO_TIMEOUT', { timeout: 5000 }, async () => {
  const client = createOdooClient({
    baseUrl: BASE_URL,
    database: DATABASE,
    apiKey: API_KEY,
    timeoutMs: 30,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        const abort = () => {
          const err = new Error('The operation was aborted')
          err.name = 'AbortError'
          reject(err)
        }
        if (init.signal.aborted) abort()
        else init.signal.addEventListener('abort', abort, { once: true })
      })
  })
  await assert.rejects(
    () => client.call('res.users', 'search_read', {}),
    (err) => {
      assert.equal(err.code, 'ODOO_TIMEOUT')
      assert.equal(err.status, null)
      assert.equal(err.message, 'Odoo no respondió a tiempo')
      assertNoSecret(err)
      return true
    }
  )
})

test('validateOdooBaseUrl accepts pre-prod HTTP outside production', () => {
  assert.deepEqual(validateOdooBaseUrl('http://ca-odoo-preprod', { environment: 'dev' }), {
    ok: true,
    value: 'http://ca-odoo-preprod'
  })
  assert.deepEqual(validateOdooBaseUrl('http://ca-odoo-preprod', { environment: 'local' }), {
    ok: true,
    value: 'http://ca-odoo-preprod'
  })
})

test('validateOdooBaseUrl rejects HTTP in production', () => {
  const result = validateOdooBaseUrl('http://ca-odoo-preprod', { environment: 'prod' })
  assert.equal(result.ok, false)
  assert.equal(result.message, 'En producción la URL debe ser https')
})

test('validateOdooBaseUrl rejects credentials, path, query, fragment and metadata', () => {
  const cases = [
    ['https://usuario:clave@host', 'La URL no debe incluir usuario ni contraseña'],
    ['https://odoo.example.com/xmlrpc', 'La URL no debe incluir una ruta'],
    ['https://odoo.example.com/?db=odoo', 'La URL no debe incluir parámetros ni fragmento'],
    ['https://odoo.example.com/#frag', 'La URL no debe incluir parámetros ni fragmento'],
    ['https://169.254.169.254', 'La URL apunta a un destino no permitido'],
    ['https://metadata.google.internal', 'La URL apunta a un destino no permitido']
  ]
  for (const [url, message] of cases) {
    const result = validateOdooBaseUrl(url, { environment: 'dev' })
    assert.equal(result.ok, false, url)
    assert.equal(result.message, message, url)
  }
})

test('validateOdooBaseUrl strips a trailing slash down to the origin', () => {
  assert.deepEqual(validateOdooBaseUrl('https://odoo.example.com/', { environment: 'prod' }), {
    ok: true,
    value: 'https://odoo.example.com'
  })
})
