const test = require('node:test')
const assert = require('node:assert/strict')
const { suggestAmountSource } = require('../utils/suggestAmountSource')

function variable(variableId) {
  return { type: 'variable', attrs: { variableId } }
}

test('pago_dinero_numero gana aunque también esté precio_numero', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Monto ' }, variable('pago_dinero_numero')]
      },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [variable('precio_numero')] }]
          }
        ]
      }
    ]
  }
  assert.equal(suggestAmountSource(doc), 'pago_dinero_numero')
})

test('documento vacío o sin variables de precio devuelve none', () => {
  assert.equal(suggestAmountSource(null), 'none')
  assert.equal(suggestAmountSource({ type: 'doc', content: [] }), 'none')
  assert.equal(
    suggestAmountSource({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'precio_numero' }, variable('nombre_proveedor')]
        }
      ]
    }),
    'none'
  )
})

test('solo precio_numero anidado en una lista no sugiere', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'orderedList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [variable('precio_numero')] }]
          }
        ]
      }
    ]
  }
  assert.equal(suggestAmountSource(doc), null)
})
