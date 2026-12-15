const test = require('node:test')
const assert = require('node:assert/strict')

const migration = require('../migrations/202612150001_purchase_order_settings')

function columnChain(spec) {
  const chain = {
    primary() {
      spec.primary = true
      spec.nullable = false
      return chain
    },
    unique() {
      spec.unique = true
      return chain
    },
    nullable() {
      spec.nullable = true
      return chain
    },
    notNullable() {
      spec.nullable = false
      return chain
    },
    defaultTo(value) {
      spec.defaultTo = value
      return chain
    },
    references(column) {
      spec.references = column
      return chain
    },
    inTable(table) {
      spec.inTable = table
      return chain
    },
    onDelete(rule) {
      spec.onDelete = rule
      return chain
    }
  }
  return chain
}

function createSchemaDouble() {
  const tables = []
  const dropped = []

  const knex = {
    fn: { now: () => 'NOW()' },
    raw(sql) {
      return { sql }
    },
    schema: {
      async createTable(name, builderFn) {
        const table = { name, columns: [], checks: [] }
        const builder = {
          uuid(column) {
            const spec = { name: column, type: 'uuid', nullable: true }
            table.columns.push(spec)
            return columnChain(spec)
          },
          integer(column) {
            const spec = { name: column, type: 'integer', nullable: true }
            table.columns.push(spec)
            return columnChain(spec)
          },
          text(column) {
            const spec = { name: column, type: 'text', nullable: true }
            table.columns.push(spec)
            return columnChain(spec)
          },
          jsonb(column) {
            const spec = { name: column, type: 'jsonb', nullable: true }
            table.columns.push(spec)
            return columnChain(spec)
          },
          string(column, length) {
            const spec = { name: column, type: 'varchar', length, nullable: true }
            table.columns.push(spec)
            return columnChain(spec)
          },
          timestamp(column, options) {
            const spec = { name: column, type: 'timestamp', options, nullable: true }
            table.columns.push(spec)
            return columnChain(spec)
          },
          check(predicate, bindings, constraintName) {
            table.checks.push({ predicate, bindings, constraintName })
          }
        }
        builderFn(builder)
        tables.push(table)
      },
      async dropTableIfExists(name) {
        dropped.push(name)
      }
    }
  }

  return { knex, tables, dropped }
}

function column(table, name) {
  return table.columns.find((item) => item.name === name)
}

function defaultSql(spec) {
  if (spec.defaultTo && typeof spec.defaultTo === 'object') return spec.defaultTo.sql
  return spec.defaultTo
}

test('New reversible tables only', async () => {
  assert.equal(typeof migration.up, 'function')
  assert.equal(typeof migration.down, 'function')

  const { knex, tables, dropped } = createSchemaDouble()
  await migration.up(knex)

  assert.deepEqual(
    tables.map((table) => table.name),
    ['purchase_order_company_setting', 'purchase_order_template_rule']
  )

  const company = tables[0]
  assert.deepEqual(
    company.columns.map((item) => item.name),
    [
      'id',
      'company_id',
      'odoo_company_id',
      'odoo_company_name',
      'default_product_id',
      'default_product_name',
      'tax_ids_natural',
      'tax_ids_empresa',
      'mail_template_id',
      'mail_template_name',
      'created_at',
      'updated_at',
      'updated_by'
    ]
  )

  const id = column(company, 'id')
  assert.equal(id.type, 'uuid')
  assert.equal(id.primary, true)
  assert.equal(id.nullable, false)
  assert.equal(defaultSql(id), 'gen_random_uuid()')

  const companyId = column(company, 'company_id')
  assert.equal(companyId.type, 'uuid')
  assert.equal(companyId.nullable, false)
  assert.equal(companyId.unique, true)
  assert.equal(companyId.references, 'id')
  assert.equal(companyId.inTable, 'company')
  assert.equal(companyId.onDelete, 'RESTRICT')

  assert.equal(column(company, 'odoo_company_id').type, 'integer')
  assert.equal(column(company, 'odoo_company_id').nullable, false)
  assert.equal(column(company, 'odoo_company_name').type, 'text')
  assert.equal(column(company, 'odoo_company_name').nullable, false)
  assert.equal(column(company, 'default_product_id').nullable, true)
  assert.equal(column(company, 'default_product_name').nullable, true)
  assert.equal(column(company, 'mail_template_id').nullable, true)
  assert.equal(column(company, 'mail_template_name').nullable, true)

  for (const name of ['tax_ids_natural', 'tax_ids_empresa']) {
    const spec = column(company, name)
    assert.equal(spec.type, 'jsonb')
    assert.equal(spec.nullable, false)
    assert.match(defaultSql(spec), /\[\]/)
  }

  for (const name of ['created_at', 'updated_at']) {
    const spec = column(company, name)
    assert.equal(spec.type, 'timestamp')
    assert.equal(spec.options.useTz, true)
    assert.equal(spec.nullable, false)
    assert.equal(spec.defaultTo, 'NOW()')
  }

  const updatedBy = column(company, 'updated_by')
  assert.equal(updatedBy.type, 'uuid')
  assert.equal(updatedBy.nullable, true)
  assert.equal(updatedBy.references, 'id')
  assert.equal(updatedBy.inTable, 'user_profile')
  assert.equal(updatedBy.onDelete, 'SET NULL')

  const rule = tables[1]
  assert.deepEqual(
    rule.columns.map((item) => item.name),
    [
      'id',
      'template_id',
      'amount_source',
      'product_id',
      'product_name',
      'created_at',
      'updated_at',
      'updated_by'
    ]
  )

  const templateId = column(rule, 'template_id')
  assert.equal(templateId.type, 'uuid')
  assert.equal(templateId.nullable, false)
  assert.equal(templateId.unique, true)
  assert.equal(templateId.references, 'id')
  assert.equal(templateId.inTable, 'template')
  assert.equal(templateId.onDelete, 'CASCADE')

  const amountSource = column(rule, 'amount_source')
  assert.equal(amountSource.type, 'varchar')
  assert.equal(amountSource.length, 24)
  assert.equal(amountSource.nullable, false)
  assert.equal(rule.checks.length, 1)
  assert.match(rule.checks[0].predicate, /precio_numero/)
  assert.match(rule.checks[0].predicate, /pago_dinero_numero/)
  assert.match(rule.checks[0].predicate, /none/)
  assert.equal(column(rule, 'product_id').nullable, true)
  assert.equal(column(rule, 'product_name').nullable, true)
  assert.equal(column(rule, 'updated_by').onDelete, 'SET NULL')
  assert.equal(column(rule, 'updated_by').inTable, 'user_profile')
  assert.equal(company.checks.length, 0)

  await migration.down(knex)
  assert.deepEqual(dropped, ['purchase_order_template_rule', 'purchase_order_company_setting'])
})
