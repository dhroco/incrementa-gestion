const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createSecretBox } = require('../lib/secretBox')

const PLAINTEXT = 'texto-plano-7c2e'

function masterKey() {
  return crypto.randomBytes(32).toString('base64')
}

function keyOfLength(bytes) {
  return Buffer.alloc(bytes, 7).toString('base64')
}

function flipChar(segment) {
  const chars = segment.split('')
  const index = Math.min(1, chars.length - 1)
  chars[index] = chars[index] === 'A' ? 'B' : 'A'
  return chars.join('')
}

function replacePart(token, partIndex) {
  const parts = token.split('.')
  parts[partIndex] = flipChar(parts[partIndex])
  return parts.join('.')
}

test('round trip returns the plaintext and two tokens differ', () => {
  const box = createSecretBox({ env: { ODOO_CLAVE_CIFRADO: masterKey() } })
  assert.equal(box.isConfigured(), true)
  const first = box.encrypt(PLAINTEXT)
  const second = box.encrypt(PLAINTEXT)
  assert.notEqual(first, second)
  assert.equal(box.decrypt(first), PLAINTEXT)
  assert.equal(box.decrypt(second), PLAINTEXT)
  assert.equal(first.split('.').length, 5)
  assert.equal(first.startsWith('v1.'), true)
})

test('tampered ciphertext, tag or IV fails without the plaintext', () => {
  const key = masterKey()
  const box = createSecretBox({ env: { ODOO_CLAVE_CIFRADO: key } })
  const token = box.encrypt(PLAINTEXT)
  for (const partIndex of [2, 3, 4]) {
    const tampered = replacePart(token, partIndex)
    assert.notEqual(tampered, token)
    assert.throws(
      () => box.decrypt(tampered),
      (err) => {
        assert.equal(err.code, 'SECRET_DECRYPT_FAILED')
        assert.equal(err.message.includes(PLAINTEXT), false)
        assert.equal(err.message.includes(token), false)
        assert.equal(err.message.includes(tampered), false)
        assert.equal(err.message.includes(key), false)
        return true
      }
    )
  }
})

test('a token from another key fails closed', () => {
  const keyA = masterKey()
  const issued = createSecretBox({ env: { ODOO_CLAVE_CIFRADO: keyA } })
  const token = issued.encrypt(PLAINTEXT)
  const other = createSecretBox({ env: { ODOO_CLAVE_CIFRADO: masterKey() } })
  assert.throws(
    () => other.decrypt(token),
    (err) => {
      assert.equal(err.code, 'SECRET_DECRYPT_FAILED')
      assert.equal(err.message.includes(PLAINTEXT), false)
      assert.equal(err.message.includes(keyA), false)
      return true
    }
  )
})

test('the previous master key still decrypts', () => {
  const previous = masterKey()
  const current = masterKey()
  const issued = createSecretBox({ env: { ODOO_CLAVE_CIFRADO: previous } })
  const token = issued.encrypt(PLAINTEXT)
  const rotated = createSecretBox({
    env: {
      ODOO_CLAVE_CIFRADO: current,
      ODOO_CLAVE_CIFRADO_ANTERIOR: previous
    }
  })
  assert.equal(rotated.decrypt(token), PLAINTEXT)
  assert.equal(rotated.decrypt(rotated.encrypt(PLAINTEXT)), PLAINTEXT)
})

test('a 31 or 33 byte key is invalid and the message hides the plaintext', () => {
  for (const size of [31, 33]) {
    const box = createSecretBox({ env: { ODOO_CLAVE_CIFRADO: keyOfLength(size) } })
    assert.equal(box.isConfigured(), false)
    assert.throws(
      () => box.encrypt(PLAINTEXT),
      (err) => {
        assert.equal(err.code, 'SECRET_KEY_INVALID')
        assert.equal(err.message.includes(PLAINTEXT), false)
        return true
      }
    )
  }
})

test('missing master key is not configured and encrypt refuses', () => {
  const box = createSecretBox({ env: {} })
  assert.equal(box.isConfigured(), false)
  assert.throws(
    () => box.encrypt(PLAINTEXT),
    (err) => {
      assert.equal(err.code, 'SECRET_KEY_MISSING')
      assert.equal(err.message.includes(PLAINTEXT), false)
      return true
    }
  )
  assert.throws(
    () => box.decrypt('v1.aaaaaaaa.bbbb.cccc.dddd'),
    (err) => {
      assert.equal(err.code, 'SECRET_KEY_MISSING')
      assert.equal(err.message.includes(PLAINTEXT), false)
      return true
    }
  )
})
