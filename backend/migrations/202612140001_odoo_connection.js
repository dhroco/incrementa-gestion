/**
 * Conexión global a Odoo: una sola fila.
 * `singleton` solo puede ser true y es único, así que no cabe una segunda fila.
 * Reversible: down borra únicamente esta tabla.
 */

exports.up = async function up(knex) {
  await knex.schema.createTable('odoo_connection', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    table.boolean('singleton').notNullable().defaultTo(true)
    table.unique(['singleton'])
    table.check('singleton = true', [], 'odoo_connection_singleton_check')
    table.text('base_url').notNullable()
    table.text('database_name').notNullable()
    table.text('login').notNullable()
    table.text('api_key_encrypted').notNullable()
    table.date('api_key_expires_at').nullable()
    table.boolean('is_active').notNullable().defaultTo(false)
    table.timestamp('last_test_at', { useTz: true }).nullable()
    table.boolean('last_test_ok').nullable()
    table.text('last_test_message').nullable()
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    table
      .uuid('updated_by')
      .nullable()
      .references('id')
      .inTable('user_profile')
      .onDelete('SET NULL')
  })
}

exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('odoo_connection')
}
