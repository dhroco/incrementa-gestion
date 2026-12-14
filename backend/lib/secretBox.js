const crypto = require('node:crypto')

const CURRENT_ENV = 'ODOO_CLAVE_CIFRADO'
const PREVIOUS_ENV = 'ODOO_CLAVE_CIFRADO_ANTERIOR'

function codedError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function decodeKey(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return { kind: 'absent' }
  const bytes = Buffer.from(raw, 'base64')
  if (bytes.length !== 32) return { kind: 'invalid' }
  return { kind: 'ok', bytes }
}

function keyId(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 8)
}

function requireKeyPair(env) {
  const current = decodeKey(env[CURRENT_ENV])
  if (current.kind === 'absent') {
    throw codedError('SECRET_KEY_MISSING', 'Falta la clave de cifrado')
  }
  if (current.kind !== 'ok') {
    throw codedError('SECRET_KEY_INVALID', 'La clave de cifrado no es válida')
  }

  const previousRaw = env[PREVIOUS_ENV]
  let previous = null
  if (typeof previousRaw === 'string' && previousRaw.length > 0) {
    const decoded = decodeKey(previousRaw)
    if (decoded.kind !== 'ok') {
      throw codedError('SECRET_KEY_INVALID', 'La clave de cifrado no es válida')
    }
    previous = decoded.bytes
  }

  return { current: current.bytes, previous }
}

function parseToken(token) {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 5 || parts[0] !== 'v1') return null
  const idClave = parts[1]
  const ivPart = parts[2]
  const tagPart = parts[3]
  const dataPart = parts[4]
  if (!/^[0-9a-f]{8}$/.test(idClave) || !ivPart || !tagPart || dataPart == null) return null
  const iv = Buffer.from(ivPart, 'base64url')
  const tag = Buffer.from(tagPart, 'base64url')
  const data = Buffer.from(dataPart, 'base64url')
  if (iv.length !== 12 || tag.length !== 16) return null
  return { idClave, iv, tag, data }
}

function createSecretBox({ env = process.env } = {}) {
  function isConfigured() {
    return decodeKey(env[CURRENT_ENV]).kind === 'ok'
  }

  function encrypt(plaintext) {
    const { current } = requireKeyPair(env)
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', current, iv)
    const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return [
      'v1',
      keyId(current),
      iv.toString('base64url'),
      tag.toString('base64url'),
      encrypted.toString('base64url')
    ].join('.')
  }

  function decrypt(token) {
    const { current, previous } = requireKeyPair(env)
    const parsed = parseToken(token)
    if (!parsed) {
      throw codedError('SECRET_DECRYPT_FAILED', 'No se pudo descifrar el valor')
    }
    const currentId = keyId(current)
    const previousId = previous ? keyId(previous) : null
    let key = null
    if (parsed.idClave === currentId) key = current
    else if (previousId && parsed.idClave === previousId) key = previous
    if (!key) {
      throw codedError('SECRET_DECRYPT_FAILED', 'No se pudo descifrar el valor')
    }
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, parsed.iv)
      decipher.setAuthTag(parsed.tag)
      const plain = Buffer.concat([decipher.update(parsed.data), decipher.final()])
      return plain.toString('utf8')
    } catch (err) {
      if (err && err.code === 'SECRET_DECRYPT_FAILED') throw err
      throw codedError('SECRET_DECRYPT_FAILED', 'No se pudo descifrar el valor')
    }
  }

  return { isConfigured, encrypt, decrypt }
}

module.exports = { createSecretBox }
