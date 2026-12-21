const test = require('node:test')
const assert = require('node:assert/strict')

const fixtures = require('./fixtures/plantillas-clausula-2-7-comentarios.json')
const { removeClause27Comentarios, TEMPLATE_CODES, CLAUSE_2_7, PAYMENT_CONDITION } = require('../utils/templateClausula27Comentarios')

function text(node) {
  return (node.content ?? [])
    .map((n) => (n.type === 'text' ? n.text ?? '' : n.type === 'variable' ? `{{${n.attrs?.variableId}}}` : ''))
    .join('')
}

const paragraphs = (doc) => doc.content.filter((n) => n.type === 'paragraph')
const clause2 = (doc) => paragraphs(doc).map(text).filter((t) => /^2\.\d+(\s|$)/.test(t))
const numbers = (doc) => clause2(doc).map((t) => Number(/^2\.(\d+)/.exec(t)[1]))

test('hay 17 plantillas de Chile con el mismo texto de 2.7, sin México', () => {
  assert.equal(TEMPLATE_CODES.length, 17)
  assert.ok(!TEMPLATE_CODES.includes('CONTRATO_0016') && !TEMPLATE_CODES.includes('CONTRATO_0017'))
  for (const code of TEMPLATE_CODES) {
    assert.ok(clause2(fixtures[code]).includes(CLAUSE_2_7), `${code} trae la 2.7 esperada`)
  }
})

for (const code of TEMPLATE_CODES) {
  test(`${code}: quita la 2.7, renumera la cláusula 2 y arregla la 3.3, sin tocar nada más`, () => {
    const original = fixtures[code]
    const { content, removed } = removeClause27Comentarios(original, code)
    assert.equal(removed, 1)

    const before = numbers(original)
    const after = numbers(content)
    assert.deepEqual(after, before.slice(0, -1), 'numeración correlativa sin la última')
    assert.equal(after[after.length - 1], before[before.length - 1] - 1)
    assert.ok(!clause2(content).some((t) => t.includes('(en adelante, los "Comentarios")')))
    assert.ok(!paragraphs(content).some((n) => /(^|[^\p{L}])Comentarios([^\p{L}]|$)/u.test(text(n))))

    // el resto del documento queda igual, salvo los números de 2.8 en adelante y la 3.3
    const originalBlocks = original.content.filter((n) => !(n.type === 'paragraph' && text(n) === CLAUSE_2_7))
    assert.equal(content.content.length, originalBlocks.length)
    content.content.forEach((node, i) => {
      const prev = originalBlocks[i]
      const t = prev.type === 'paragraph' ? text(prev) : null
      if (t && /^2\.(\d+)(\s|$)/.test(t) && Number(/^2\.(\d+)/.exec(t)[1]) > 7) {
        assert.equal(text(node), t.replace(/^2\.(\d+)/, (_, n) => `2.${Number(n) - 1}`))
        assert.deepEqual({ ...node, content: node.content.slice(1) }, { ...prev, content: prev.content.slice(1) })
        assert.deepEqual(node.content[0].marks, prev.content[0].marks)
      } else if (t && /^3\.3\s/.test(t)) {
        assert.equal(text(node), t.replace(PAYMENT_CONDITION, ''))
        assert.match(text(node), /el informe de resultados indicado en la cláusula 2\.6\.\s*$/)
        assert.ok(!text(node).includes('2.7'))
      } else {
        assert.deepEqual(node, prev)
      }
    })
  })
}

test('es idempotente: aplicarlo dos veces deja lo mismo y la segunda no cambia nada', () => {
  for (const code of TEMPLATE_CODES) {
    const first = removeClause27Comentarios(fixtures[code], code)
    const second = removeClause27Comentarios(first.content, code)
    assert.equal(second.removed, 0)
    assert.deepEqual(second.content, first.content)
  }
})

test('no modifica el objeto de entrada', () => {
  const copy = structuredClone(fixtures.CONTRATO_0001)
  removeClause27Comentarios(fixtures.CONTRATO_0001, 'CONTRATO_0001')
  assert.deepEqual(fixtures.CONTRATO_0001, copy)
})

test('rechaza las plantillas de México y las que no están en la lista', () => {
  for (const code of ['CONTRATO_0016', 'CONTRATO_0017', 'PL0001']) {
    assert.throws(() => removeClause27Comentarios(fixtures.CONTRATO_0001, code), /no está en la tabla/)
  }
})

test('se detiene si la 2.7 no es el texto esperado', () => {
  const doc = structuredClone(fixtures.CONTRATO_0001)
  const clause = doc.content.find((n) => n.type === 'paragraph' && text(n) === CLAUSE_2_7)
  clause.content = clause.content.map((n) => (n.text ? { ...n, text: n.text.replace('7 días corridos', '10 días corridos') } : n))
  assert.throws(() => removeClause27Comentarios(doc, 'CONTRATO_0001'), /2\.7/)
})

test('se detiene si la numeración de la cláusula 2 no es correlativa', () => {
  const doc = structuredClone(fixtures.CONTRATO_0003)
  const clause = doc.content.find((n) => n.type === 'paragraph' && /^2\.10\s/.test(text(n)))
  clause.content[0].text = '2.12 '
  assert.throws(() => removeClause27Comentarios(doc, 'CONTRATO_0003'), /correlativa/)
})

test('se detiene si la 3.3 no tiene exactamente la condición de Comentarios', () => {
  const doc = structuredClone(fixtures.CONTRATO_0007)
  const payment = doc.content.find((n) => n.type === 'paragraph' && /^3\.3\s/.test(text(n)))
  payment.content = payment.content.map((n) => (n.text ? { ...n, text: n.text.replace(PAYMENT_CONDITION, '') } : n))
  assert.throws(() => removeClause27Comentarios(doc, 'CONTRATO_0007'), /3\.3/)
})

test('se detiene si queda una referencia a una cláusula 2.7 o posterior que habría que renumerar', () => {
  const doc = structuredClone(fixtures.CONTRATO_0001)
  const clause = doc.content.find((n) => n.type === 'paragraph' && /^2\.9\s/.test(text(n)))
  clause.content.push({ type: 'text', text: ' conforme a la cláusula 2.8.' })
  assert.throws(() => removeClause27Comentarios(doc, 'CONTRATO_0001'), /referencia a «2\.8»/)
})
