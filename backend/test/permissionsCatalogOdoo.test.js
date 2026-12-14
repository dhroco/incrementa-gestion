const test = require('node:test')
const assert = require('node:assert/strict')
const { ACTIONS_BY_SUBJECT, isValidPermissionPair } = require('../config/permissionsCatalog')

test('OdooIntegration accepts read and update and rejects create', () => {
  assert.deepEqual(ACTIONS_BY_SUBJECT.OdooIntegration, ['read', 'update'])
  assert.equal(isValidPermissionPair({ action: 'read', subject: 'OdooIntegration' }), true)
  assert.equal(isValidPermissionPair({ action: 'update', subject: 'OdooIntegration' }), true)
  assert.equal(isValidPermissionPair({ action: 'create', subject: 'OdooIntegration' }), false)
})
