/**
 * Nodos de navegación de «Integración Odoo» bajo Administración global.
 * Idempotente (upsert por code). Misma forma que 202605290004_insert_proveedores_navigation_nodes.js.
 * No asigna el permiso CASL `OdooIntegration` a ningún rol: eso se hace desde la pantalla de roles.
 */

const ODOO_CODES = [
  'NAV_ITEM_ADMIN_GLOBAL_ODOO',
  'NAV_ACTION_ADMIN_GLOBAL_ODOO_READ',
  'NAV_ACTION_ADMIN_GLOBAL_ODOO_UPDATE'
]

async function upsertNode(knex, payload) {
  const [row] = await knex('navigation_node')
    .insert(payload)
    .onConflict('code')
    .merge({
      parent_id: payload.parent_id ?? null,
      label: payload.label,
      route_path: payload.route_path ?? null,
      module_title: payload.module_title ?? null,
      sort_order: payload.sort_order,
      is_active: payload.is_active,
      show_in_main_menu: payload.show_in_main_menu
    })
    .returning('id')
  return row?.id ?? null
}

exports.up = async function up(knex) {
  const parent = await knex('navigation_node').select('id').where({ code: 'NAV_MENU_ADMIN_GLOBAL' }).first()
  if (!parent?.id) return

  const navOdooId = await upsertNode(knex, {
    parent_id: parent.id,
    code: 'NAV_ITEM_ADMIN_GLOBAL_ODOO',
    label: 'Integración Odoo',
    route_path: '/app/admin-global/odoo',
    module_title: 'Integración Odoo',
    sort_order: 260,
    is_active: true,
    show_in_main_menu: true
  })

  await upsertNode(knex, {
    parent_id: navOdooId,
    code: 'NAV_ACTION_ADMIN_GLOBAL_ODOO_READ',
    label: 'Ver integración Odoo',
    route_path: null,
    module_title: null,
    sort_order: 261,
    is_active: true,
    show_in_main_menu: false
  })
  await upsertNode(knex, {
    parent_id: navOdooId,
    code: 'NAV_ACTION_ADMIN_GLOBAL_ODOO_UPDATE',
    label: 'Editar integración Odoo',
    route_path: null,
    module_title: null,
    sort_order: 262,
    is_active: true,
    show_in_main_menu: false
  })

  const adminProfile = await knex('profile').select('id').where({ code: 'ADMINISTRADOR_PLATAFORMA' }).first()
  if (!adminProfile?.id) return

  const nodes = await knex('navigation_node').select('id', 'code').whereIn('code', ODOO_CODES)
  const rows = nodes.map((n) => ({
    profile_id: adminProfile.id,
    navigation_node_id: n.id
  }))
  if (!rows.length) return
  await knex('profile_navigation_grant').insert(rows).onConflict(['profile_id', 'navigation_node_id']).ignore()
}

exports.down = async function down(knex) {
  const nodes = await knex('navigation_node').select('id').whereIn('code', ODOO_CODES)
  const nodeIds = nodes.map((n) => n.id)
  if (!nodeIds.length) return
  await knex('profile_navigation_grant').whereIn('navigation_node_id', nodeIds).del()
  await knex('navigation_node').whereIn('id', nodeIds).del()
}
