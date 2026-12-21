/**
 * En CONTRATO_0001 a 0015, 0018 y 0019 elimina la cláusula 2.7 (entrega de los «Comentarios»), renumera las
 * cláusulas siguientes de la cláusula 2 (2.8 pasa a 2.7, etc.) y quita de la cláusula 3.3 solo la condición
 * «y los Comentarios referidos en la cláusula 2.7» (queda la del informe de resultados de la 2.6). Las
 * plantillas de México no se tocan. El contenido anterior queda en template_content_backup. Busca por código, es
 * idempotente y se detiene sin modificar nada si alguna plantilla no coincide con el texto esperado.
 *
 * Es solo datos: no depende de código nuevo. Los contratos ya generados conservan su texto (guardan un
 * `content_snapshot`); solo los nuevos salen sin la cláusula.
 */

const { removeClause27Comentarios, TEMPLATE_CODES } = require('../utils/templateClausula27Comentarios')

const BACKUP_NOTE = 'plantillas-quitar-clausula-2-7-comentarios'

async function up(knex) {
  const rows = await knex('template').select('id', 'code', 'content_json').whereIn('code', TEMPLATE_CODES)
  if (rows.length === 0) {
    throw new Error('No se encontró ninguna de las plantillas CONTRATO_0001 a 0015, 0018 y 0019.')
  }

  const pending = []
  for (const row of rows) {
    const result = removeClause27Comentarios(row.content_json, row.code)
    if (result.removed > 0) pending.push({ id: row.id, previous: row.content_json, next: result.content })
  }

  for (const template of pending) {
    await knex('template_content_backup').insert({
      template_id: template.id,
      content_json: template.previous,
      note: BACKUP_NOTE
    })
    await knex('template').where({ id: template.id }).update({ content_json: template.next })
  }
}

async function down(knex) {
  const backups = await knex('template_content_backup').where({ note: BACKUP_NOTE }).select('*')
  for (const backup of backups) {
    await knex('template').where({ id: backup.template_id }).update({ content_json: backup.content_json })
  }
  await knex('template_content_backup').where({ note: BACKUP_NOTE }).del()
}

module.exports = { up, down }
