/**
 * En CONTRATO_0001 a 0015, 0018 y 0019 (todas las plantillas de Chile) se elimina la cláusula 2.7 (entrega de los
 * «Comentarios») y las cláusulas siguientes de la cláusula 2 suben un número (2.8 pasa a 2.7, y así hasta el final).
 * La cláusula 3.3 (pago) dejaba la condición «y los Comentarios referidos en la cláusula 2.7»: se quita solo esa
 * parte y se mantiene la condición del informe de resultados de la cláusula 2.6. Las plantillas de México
 * (CONTRATO_0016 y 0017) no se tocan.
 *
 * Función pura sobre el `content_json`: verifica el texto exacto de la 2.7 y la numeración correlativa antes de
 * modificar, se niega si queda alguna otra referencia a una cláusula 2.7 o posterior que habría que renumerar,
 * es idempotente y lanza un error si algo no coincide.
 */

const TEMPLATE_CODES = [
  ...Array.from({ length: 15 }, (_, i) => `CONTRATO_${String(i + 1).padStart(4, '0')}`),
  'CONTRATO_0018',
  'CONTRATO_0019'
]

const CLAUSE_2_7 =
  '2.7 El Influencer se obliga a entregar a {{company_nombre_comercial}}, dentro de los 7 días corridos siguientes a la publicación del contenido referido en la cláusula 2.3, la totalidad de los comentarios recibidos en dicha publicación, en formato de descarga o exportación directa desde la plataforma correspondiente, sin edición, supresión ni alteración de ningún tipo (en adelante, los "Comentarios"). Los Comentarios serán utilizados por {{company_nombre_comercial}} exclusivamente para fines de análisis de audiencia, medición de impacto y generación de aprendizajes estratégicos para {{client_product_campaign}} quedando prohibida su comunicación a terceros ajenos a dicha relación. En la medida en que los Comentarios pudieren contener datos personales de terceros, {{company_nombre_comercial}} se compromete a tratarlos con estricta confidencialidad y de conformidad con lo dispuesto en la Ley N° 19.628 sobre Protección de la Vida Privada.'

/** Condición de pago que se quita de la cláusula 3.3 (queda «…cláusula 2.6.»). */
const PAYMENT_CONDITION = ' y los Comentarios referidos en la cláusula 2.7'

const LEADING_NUMBER = /^2\.(\d+)(?=\s|$)/

function paragraphText(node) {
  const parts = Array.isArray(node.content) ? node.content : []
  return parts
    .map((n) => (n.type === 'text' ? n.text ?? '' : n.type === 'variable' ? `{{${n.attrs?.variableId}}}` : ''))
    .join('')
}

/** Párrafos numerados «2.N …» de la cláusula 2, con su posición y número. */
function numberedClause2(content) {
  return content
    .map((node, index) => {
      if (!node || node.type !== 'paragraph') return null
      const match = LEADING_NUMBER.exec(paragraphText(node))
      return match ? { index, number: Number(match[1]) } : null
    })
    .filter(Boolean)
}

function isSequence(items, from, to) {
  return items.length === to - from + 1 && items.every((item, i) => item.number === from + i)
}

/** Cambia el número al inicio del párrafo; el número vive en el primer nodo de texto (en negrita). */
function renumber(node, from, code) {
  const first = node.content?.[0]
  const match = first && first.type === 'text' && typeof first.text === 'string' ? LEADING_NUMBER.exec(first.text) : null
  if (!match || Number(match[1]) !== from) {
    throw new Error(`${code}: la cláusula 2.${from} no empieza con su número en el primer texto.`)
  }
  const next = structuredClone(node)
  next.content[0].text = `2.${from - 1}${first.text.slice(match[0].length)}`
  return next
}

/** Cláusula 3.3: quita la condición de los Comentarios; exige exactamente una aparición. */
function fixPaymentClause(node, code) {
  const hits = []
  node.content.forEach((part, index) => {
    if (part.type === 'text' && typeof part.text === 'string' && part.text.includes(PAYMENT_CONDITION)) hits.push(index)
  })
  if (hits.length !== 1 || node.content[hits[0]].text.split(PAYMENT_CONDITION).length !== 2) {
    throw new Error(`${code}: la cláusula 3.3 no tiene exactamente una condición «${PAYMENT_CONDITION.trim()}».`)
  }
  const next = structuredClone(node)
  next.content[hits[0]].text = next.content[hits[0]].text.replace(PAYMENT_CONDITION, '')
  return next
}

/** Cualquier mención a «2.N» con N ≥ 7 que quede (fuera del número inicial) se tendría que renumerar: se rechaza. */
function assertNoStaleReferences(blocks, code, label) {
  blocks.forEach((node) => {
    if (!node || node.type !== 'paragraph') return
    const text = paragraphText(node).replace(LEADING_NUMBER, '')
    const stale = [...text.matchAll(/(?<![\d.])2\.(\d+)(?![\d])/g)].find((m) => Number(m[1]) >= 7)
    if (stale) {
      throw new Error(`${code}: ${label} queda una referencia a «${stale[0]}» que habría que renumerar: ${paragraphText(node).slice(0, 80)}`)
    }
  })
}

/**
 * @param {object} contentJson
 * @param {string} code
 * @returns {{ content: object, removed: number }} `removed` es 0 si ya estaba aplicado
 */
function removeClause27Comentarios(contentJson, code) {
  if (!TEMPLATE_CODES.includes(code)) {
    throw new Error(`La plantilla ${code} no está en la tabla de plantillas de Chile con la cláusula 2.7 de Comentarios.`)
  }
  const content = structuredClone(contentJson)
  const blocks = content.content ?? []
  const numbered = numberedClause2(blocks)
  const last = numbered.length > 0 ? numbered[numbered.length - 1].number : 0

  const clause27 = numbered.find((item) => item.number === 7)
  const has27 = clause27 && paragraphText(blocks[clause27.index]) === CLAUSE_2_7

  if (!has27) {
    const comentarios = blocks.some((node) => node && node.type === 'paragraph' && paragraphText(node).includes('(en adelante, los "Comentarios")'))
    const payment = blocks.find((node) => node && node.type === 'paragraph' && /^3\.3\s/.test(paragraphText(node)))
    const paymentClean = payment && !paragraphText(payment).includes('Comentarios')
    if (!comentarios && paymentClean && last >= 8 && isSequence(numbered, 1, last)) {
      assertNoStaleReferences(blocks, code, 'ya aplicado, pero')
      return { content, removed: 0 }
    }
    throw new Error(`${code}: la cláusula 2.7 no tiene el texto de entrega de Comentarios esperado.`)
  }
  if (!isSequence(numbered, 1, last) || last < 8) {
    throw new Error(`${code}: la numeración de la cláusula 2 no es correlativa de 2.1 en adelante.`)
  }

  const payment = blocks.findIndex((node) => node && node.type === 'paragraph' && /^3\.3\s/.test(paragraphText(node)))
  if (payment < 0) throw new Error(`${code}: no se encontró la cláusula 3.3.`)

  const renumbered = new Map(
    numbered.filter((item) => item.number > 7).map((item) => [item.index, renumber(blocks[item.index], item.number, code)])
  )
  const fixedPayment = fixPaymentClause(blocks[payment], code)

  content.content = blocks.flatMap((node, index) => {
    if (index === clause27.index) return []
    if (index === payment) return [fixedPayment]
    return [renumbered.get(index) ?? node]
  })

  assertNoStaleReferences(content.content, code, 'después del cambio')
  const stillDefined = content.content.some((node) => node && node.type === 'paragraph' && /(^|[^\p{L}])Comentarios([^\p{L}]|$)/u.test(paragraphText(node)))
  if (stillDefined) throw new Error(`${code}: después del cambio queda el término «Comentarios» en el contrato.`)
  return { content, removed: 1 }
}

module.exports = { removeClause27Comentarios, TEMPLATE_CODES, CLAUSE_2_7, PAYMENT_CONDITION }
