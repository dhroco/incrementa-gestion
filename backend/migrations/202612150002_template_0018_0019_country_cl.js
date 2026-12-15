/**
 * CONTRATO_0018 y CONTRATO_0019 (Empresa con Canje más Pago con Boost) son contratos de Chile pero se crearon con
 * `country_code` vacío (la migración que puso «CL» a las demás corrió antes). Se les deja «CL».
 *
 * Efecto: el generador de contratos pasa a rechazar un proveedor de otro país con estas plantillas (antes la
 * comprobación se omitía por tener el país vacío) y la pantalla «Parámetros de OC» deja de marcarlas «Fuera de la v1».
 *
 * Respaldo: antes de cambiar, deja una copia del contenido en template_content_backup (nota abajo) como
 * constancia del estado previo. Verifica antes de modificar: deben existir las dos plantillas y no tener otro
 * país que vacío; si no, aborta sin cambiar nada. Idempotente. Reversible: `down` vuelve a dejar el país vacío.
 */
const TEMPLATE_CODES = ['CONTRATO_0018', 'CONTRATO_0019']
const BACKUP_NOTE = 'pais-0018-0019-antes-de-cl'

async function up(knex) {
  const rows = await knex('template')
    .select('id', 'code', 'country_code', 'content_json')
    .whereIn('code', TEMPLATE_CODES)

  if (rows.length !== TEMPLATE_CODES.length) {
    throw new Error('No se encontraron CONTRATO_0018 y CONTRATO_0019: no se cambia nada.')
  }
  const unexpected = rows.filter((row) => row.country_code != null && row.country_code !== 'CL')
  if (unexpected.length > 0) {
    throw new Error(
      `Plantillas con un país distinto de vacío o CL (${unexpected.map((r) => r.code).join(', ')}): no se cambia nada.`
    )
  }

  const pending = rows.filter((row) => row.country_code == null)
  for (const row of pending) {
    await knex('template_content_backup').insert({
      template_id: row.id,
      content_json: row.content_json,
      note: BACKUP_NOTE
    })
    await knex('template').where({ id: row.id }).update({ country_code: 'CL' })
  }
}

async function down(knex) {
  const backups = await knex('template_content_backup').where({ note: BACKUP_NOTE }).select('template_id')
  for (const backup of backups) {
    await knex('template').where({ id: backup.template_id }).update({ country_code: null })
  }
  await knex('template_content_backup').where({ note: BACKUP_NOTE }).del()
}

module.exports = { up, down, TEMPLATE_CODES, BACKUP_NOTE }
