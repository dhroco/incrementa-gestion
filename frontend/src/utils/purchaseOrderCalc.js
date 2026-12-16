/**
 * Cálculo ILUSTRATIVO de una orden de compra, para la simulación de la pantalla «Parámetros de OC».
 *
 * La cifra oficial la calcula el backend (y Odoo, que aplica el impuesto) al generar la OC; esto solo
 * muestra a quien configura cómo se comportará cada tipo de documento:
 *
 * - Factura: el monto del contrato es el neto; la línea lleva el IVA de compras (suma).
 * - Boleta de honorarios (gross-up): la línea se sube para que, descontada la retención, el proveedor reciba
 *   el monto del contrato → línea = contrato ÷ (1 − r), con r = retención. La retención resta.
 *
 * Todo se redondea al peso más cercano (CLP no tiene decimales). `taxPercent` es el porcentaje del impuesto
 * en Odoo; la retención suele venir negativa, por eso se usa su valor absoluto.
 */

function invalid(code, message) {
  return { ok: false, code, message }
}

/**
 * @param {{ documentType: 'factura' | 'boleta_honorarios', contractAmount: number, taxPercent: number }} input
 */
export function calculatePurchaseOrder({ documentType, contractAmount, taxPercent }) {
  if (!Number.isFinite(contractAmount) || contractAmount <= 0) {
    return invalid('MONTO_INVALIDO', 'Ingresa un monto de contrato mayor que cero.')
  }
  if (!Number.isFinite(taxPercent)) {
    return invalid('PORCENTAJE_INVALIDO', 'El impuesto no tiene un porcentaje válido.')
  }

  if (documentType === 'factura') {
    const lineAmount = Math.round(contractAmount)
    const taxAmount = Math.round((lineAmount * taxPercent) / 100)
    return {
      ok: true,
      documentType,
      contractAmount,
      lineAmount,
      taxPercent,
      taxAmount,
      total: lineAmount + taxAmount
    }
  }

  if (documentType === 'boleta_honorarios') {
    const rate = Math.abs(taxPercent) / 100
    if (rate >= 1) return invalid('PORCENTAJE_INVALIDO', 'La retención debe ser menor que 100 %.')
    const lineAmount = Math.round(contractAmount / (1 - rate))
    const retention = Math.round(lineAmount * rate)
    return {
      ok: true,
      documentType,
      contractAmount,
      lineAmount,
      taxPercent: Math.abs(taxPercent),
      taxAmount: -retention,
      total: lineAmount - retention
    }
  }

  return invalid('TIPO_DOCUMENTO_INVALIDO', 'Elige el tipo de documento.')
}
