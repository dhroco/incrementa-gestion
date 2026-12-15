/**
 * Sugerencia de origen del monto a partir del JSON TipTap.
 * Solo cuentan nodos `variable`; el texto plano no.
 * `null` significa que hay `precio_numero` y la persona tiene que decidir.
 */

function suggestAmountSource(contentJson) {
  let hasPago = false
  let hasPrecio = false

  function walk(node) {
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (!node || typeof node !== 'object') return
    if (node.type === 'variable') {
      const variableId = node.attrs && node.attrs.variableId
      if (variableId === 'pago_dinero_numero') hasPago = true
      else if (variableId === 'precio_numero') hasPrecio = true
    }
    if (node.content) walk(node.content)
  }

  walk(contentJson)
  if (hasPago) return 'pago_dinero_numero'
  if (hasPrecio) return null
  return 'none'
}

module.exports = { suggestAmountSource }
