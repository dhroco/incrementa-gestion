## ADDED Requirements

### Requirement: Catalog includes Odoo integration subject

`backend/config/permissionsCatalog.js` and `frontend/src/config/permissionsCatalog.js` SHALL both include subject `OdooIntegration` with label `Integración con Odoo`. `ACTIONS_BY_SUBJECT.OdooIntegration` SHALL equal `['read', 'update']` in both files. `isValidPermissionPair` SHALL accept `{ action: 'read', subject: 'OdooIntegration' }` and `{ action: 'update', subject: 'OdooIntegration' }` and SHALL reject `{ action: 'create', subject: 'OdooIntegration' }`. Existing subjects and their actions SHALL stay unchanged, and `OdooIntegration` SHALL be appended without reordering them. This change SHALL NOT insert `role_permissions` rows for `OdooIntegration`. The frontend permission matrix SHALL show the subject from `SUBJECTS` with actions Ver (`read`) and Editar (`update`) only.

#### Scenario: Backend catalog accepts read and update only

- **WHEN** the backend permissions catalog is loaded
- **THEN** `ACTIONS_BY_SUBJECT.OdooIntegration` equals `['read', 'update']`
- **AND** `isValidPermissionPair({ action: 'read', subject: 'OdooIntegration' })` is true
- **AND** `isValidPermissionPair({ action: 'update', subject: 'OdooIntegration' })` is true
- **AND** `isValidPermissionPair({ action: 'create', subject: 'OdooIntegration' })` is false

#### Scenario: Frontend catalog mirrors the subject

- **WHEN** the frontend permissions catalog is loaded
- **THEN** `SUBJECTS` includes `{ id: 'OdooIntegration', label: 'Integración con Odoo' }`
- **AND** `ACTIONS_BY_SUBJECT.OdooIntegration` equals `['read', 'update']`

#### Scenario: No role receives the permission from this change

- **WHEN** the change is applied
- **THEN** no migration or seed inserts a `role_permissions` row with subject `OdooIntegration`
