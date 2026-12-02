# backend-mcp-server Specification

## Purpose
TBD - created by archiving change backend-mcp-server. Update Purpose after archive.
## Requirements
### Requirement: MCP stdio server process

The backend SHALL provide a standalone MCP server entrypoint at `backend/mcp.mjs` that uses `@modelcontextprotocol/sdk` with `StdioServerTransport`. The process MUST NOT share the Express HTTP port or lifecycle with `index.js` / `app.js`. The server name SHALL be `incrementa-gestion-mcp`. Server construction and tool registration SHALL be delegated to `createMcpServer()` from `backend/mcpServer.mjs`.

#### Scenario: Claude Desktop launches MCP process

- **WHEN** Claude Desktop starts the configured MCP server command `node backend/mcp.mjs`
- **THEN** the process connects via stdio and registers MCP tools without starting Express

#### Scenario: Stdio uses shared factory

- **WHEN** `backend/mcp.mjs` is loaded
- **THEN** it imports `createMcpServer` from `backend/mcpServer.mjs` rather than inlining service bootstrap

### Requirement: Fixed MCP technical actor

All MCP tool handlers SHALL use `userId = '00000000-0000-0000-0000-000000000001'` (`MCP_USER_ID`). The MCP process MUST NOT perform OIDC authentication or JWT validation.

#### Scenario: Service calls use MCP user id

- **WHEN** an MCP tool invokes `createSupplier` or `generateAndPersist`
- **THEN** the `userId` argument equals `MCP_USER_ID`

#### Scenario: MCP user profile resolves for audit

- **WHEN** `getUserProfileIdByUserId(MCP_USER_ID)` is called against a database with migration 019 applied
- **THEN** a non-null `user_profile.id` is returned

### Requirement: Direct service reuse without HTTP

The MCP server SHALL import and instantiate the same backend services used by Express: `supplierService` (default export), `createStandardTemplatesService({ db })`, `createDocumentBuilderService({ db, gcsService, getUserProfileIdByUserId })`, and Knex `db` from `./db/knex`. Handlers MUST NOT call internal HTTP endpoints.

#### Scenario: Supplier list uses supplierService

- **WHEN** the `listar_proveedores` tool is invoked
- **THEN** `supplierService.listSuppliers` is called directly

### Requirement: JSON tool response format

Every MCP tool handler SHALL return MCP content of type `text` whose body is pretty-printed JSON (`JSON.stringify(..., null, 2)`). Success responses MUST include `ok: true` and relevant `data`. Service failures MUST include `ok: false`, `code`, and `message` in Spanish when provided by the service. Messages MUST NOT include the submitted document identifier, email, or phone.

#### Scenario: Successful supplier list

- **WHEN** `listar_proveedores` succeeds
- **THEN** the tool returns text JSON with `ok: true` and supplier items

#### Scenario: Validation error from service

- **WHEN** `crear_proveedor` receives an invalid document identifier
- **THEN** the tool returns text JSON with `ok: false` and a Spanish `message`
- **AND** the message does not contain the submitted identifier

### Requirement: MCP tool listar_plantillas

The server SHALL expose tool `listar_plantillas` that calls `standardTemplatesService.listStandardTemplates({ search?, supplier_type?, status: 'active' })`. The tool MUST return only templates with status `'active'` so Claude does not offer inactive templates in conversational flows. The tool description MUST explain that it lists active standard contract templates available for document generation and returns id, name, code, and status. The tool description MUST instruct Claude to pass `supplier_type` once the supplier's type is known (from `listar_proveedores` or `obtener_proveedor`) to return only compatible templates. Optional parameter `supplier_type` SHALL accept `'persona_natural'` or `'empresa'`.

#### Scenario: List templates without filter returns only active

- **WHEN** Claude invokes `listar_plantillas` with no search term and no supplier_type
- **THEN** every returned template has `status` equal to `'active'`
- **AND** inactive templates are not included

#### Scenario: List templates filtered by supplier type returns only active

- **WHEN** Claude invokes `listar_plantillas` with `supplier_type: 'empresa'`
- **THEN** every returned template has `supplier_type` equal to `'empresa'`
- **AND** every returned template has `status` equal to `'active'`

### Requirement: MCP tool obtener_plantilla

The server SHALL expose tool `obtener_plantilla` with required parameter `id` (UUID of a standard template). The handler SHALL call `standardTemplatesService.getStandardTemplateById(id)`. When the service returns `{ ok: false, notFound: true }` or `ok` is not true, the tool MUST return `{ ok: false, code: 'NOT_FOUND', message }` with a Spanish message indicating the template was not found. When the service returns `{ ok: true, template }`, the handler SHALL convert `template.content_json` to plain text using injected `tipTapDocToPlainTextAsync`, rendering variable nodes as `{{variableId}}` without resolving values. The success response MUST return `{ ok: true, data: { id, name, code, supplier_type, status, description, content } }` where `content` is the plain-text string.

The tool description MUST be in Spanish and MUST explain that the tool is for viewing the readable text content of a standard template; that the `id` is obtained from `listar_plantillas`; and that template variables appear as `{{...}}` placeholders without filled values.

`registerMcpTools` SHALL accept `tipTapDocToPlainTextAsync` in its dependencies object. `backend/mcpServer.mjs` SHALL import it from `./utils/tipTapPlainText` via `createRequire` and pass it to `registerMcpTools`.

#### Scenario: Get existing template content

- **WHEN** Claude invokes `obtener_plantilla` with a valid template id
- **THEN** the tool returns `ok: true` with `data.content` as plain text
- **AND** variable nodes in the template appear as `{{variableId}}` tokens in `data.content`
- **AND** `data` includes `id`, `name`, `code`, `supplier_type`, `status`, and `description`

#### Scenario: Template not found

- **WHEN** Claude invokes `obtener_plantilla` with a UUID that does not exist
- **THEN** the tool returns `ok: false` with code `NOT_FOUND`
- **AND** the message is in Spanish indicating the template was not found

#### Scenario: Tool listed in MCP catalog

- **WHEN** a client calls MCP `tools/list` on the incrementa-gestion MCP server
- **THEN** the response includes tool name `obtener_plantilla`

#### Scenario: obtener_plantilla uses injected tipTapDocToPlainTextAsync

- **WHEN** the `obtener_plantilla` handler converts template content
- **THEN** it calls the `tipTapDocToPlainTextAsync` function from deps rather than importing the utility directly inside the handler

### Requirement: MCP tool listar_proveedores

The server SHALL expose tool `listar_proveedores` that calls `supplierService.listSuppliers({ search? })`. Each returned supplier MUST include `email`, `phone`, `country_code`, and the formatted document identifier (`document_display` or alias `rut`). The tool description MUST state that Claude should call this tool before creating a supplier to check for existing matches by name or tax identifier (RUT or RFC, not RUT only), and MUST state that the listing includes contact fields `email` and `phone` and `country_code`.

#### Scenario: Search suppliers

- **WHEN** Claude invokes `listar_proveedores` with a search string matching a RUT or RFC fragment
- **THEN** matching suppliers are returned in the JSON response

#### Scenario: List includes contact fields

- **WHEN** Claude invokes `listar_proveedores`
- **THEN** each supplier in the JSON includes `email` and `phone`

#### Scenario: List includes country and document

- **WHEN** Claude invokes `listar_proveedores`
- **THEN** each supplier in the JSON includes `country_code` and a formatted document identifier

### Requirement: MCP tool obtener_proveedor

The server SHALL expose tool `obtener_proveedor` with required parameter `id` (UUID). It SHALL call `supplierService.getSupplierById(id)` and return the full supplier record including social networks, `email`, `phone`, `country_code`, and document identifier fields. The tool description MUST mention that the detail includes email, phone, country, and tax identifier.

#### Scenario: Get existing supplier

- **WHEN** Claude invokes `obtener_proveedor` with a valid supplier id
- **THEN** the tool returns `ok: true` with supplier details including `email`, `phone`, `country_code`, and `document_display`

#### Scenario: Supplier not found

- **WHEN** Claude invokes `obtener_proveedor` with an unknown id
- **THEN** the tool returns `ok: false` with code `NOT_FOUND`

### Requirement: MCP tool crear_proveedor

The server SHALL expose tool `crear_proveedor` accepting a supplier payload matching `supplierService.createSupplier` expectations (`supplier_type`, `country_code`, type-specific fields including `document_number` or aliases `rut` / `rut_empresa`, required `email`, optional `phone`, optional `social_networks`, optional `rep_document_number` or alias `rut_rep_legal`). It SHALL pass `userId: MCP_USER_ID`. Validation of email, phone, country, and document SHALL be performed by `supplierService` (same rules as `POST /api/suppliers`); the tool MUST NOT add a separate validation path. The tool description MUST document that `country_code` is required (`CL` or `MX` as seeded; further countries from the catalog), that `document_number` is the canonical tax identifier (Chilean RUT or Mexican RFC according to country and supplier type), that `email` is required (valid mailbox, stored lowercase), that optional `phone` is stored as typed, and that optional `social_networks` is an array of objects with `catalog_id` (UUID from `social_network_catalog`) and `account_name` (handle, e.g. `@miempresa`). The description MUST instruct Claude to call `listar_catalogo_redes` before setting social networks to obtain valid `catalog_id` values. Error messages MUST be in Spanish and MUST NOT include the submitted email, phone, or document values.

#### Scenario: Create persona natural supplier

- **WHEN** Claude invokes `crear_proveedor` with valid persona natural fields including a valid `email`, `country_code` `CL`, and a valid RUT
- **THEN** the tool returns `ok: true` with the created supplier including formatted RUT and the normalized `email`

#### Scenario: Create Mexican persona natural

- **WHEN** Claude invokes `crear_proveedor` with `country_code` `MX`, a valid 13-character RFC, and a valid `email`
- **THEN** the tool returns `ok: true` with the created supplier including `document_display` equal to that RFC in uppercase

#### Scenario: Create without email rejected

- **WHEN** Claude invokes `crear_proveedor` with valid type fields but without `email`
- **THEN** the tool returns `ok: false` with a Spanish `message` stating that email is required
- **AND** no supplier row is inserted

#### Scenario: Create supplier with catalog social networks

- **WHEN** Claude invokes `crear_proveedor` with a valid `email` and `social_networks` containing valid `catalog_id` and `account_name` obtained from `listar_catalogo_redes`
- **THEN** the tool returns `ok: true` with the created supplier including the social networks

### Requirement: MCP tool actualizar_proveedor

The server SHALL expose tool `actualizar_proveedor` with required `id` and partial `payload`. It SHALL call `supplierService.updateSupplier(id, { payload, userId: MCP_USER_ID })`. The payload MAY include `email` and `phone` with the same optional-on-update rules as `PUT /api/suppliers/:id` (omitted leaves the column unchanged; a supplier that already has NULL email can be updated without sending `email`). The payload MAY include `country_code` and `document_number` (or aliases `rut` / `rut_empresa`) with the same validation as create when those keys are present. The tool description MUST document that when `social_networks` is sent it replaces the full list and each entry MUST include `catalog_id` (UUID from catalog) and `account_name`, MUST document optional `email` and `phone`, and MUST document `country_code` and the tax identifier. The description MUST instruct Claude to call `listar_catalogo_redes` before updating social networks.

#### Scenario: Update supplier social networks

- **WHEN** Claude invokes `actualizar_proveedor` with a new `social_networks` array using valid `catalog_id` values
- **THEN** the tool returns the updated supplier with replaced social networks

#### Scenario: Update email on existing supplier

- **WHEN** Claude invokes `actualizar_proveedor` with `{ email: "contacto@agencia.cl" }` for an existing id
- **THEN** the tool returns `ok: true` with the supplier `email` equal to `contacto@agencia.cl`

#### Scenario: Update without email on legacy supplier

- **WHEN** Claude invokes `actualizar_proveedor` with a payload that omits `email` for a supplier whose email is NULL
- **THEN** the tool returns `ok: true`
- **AND** `email` remains NULL

### Requirement: MCP tool listar_empresas

The server SHALL expose tool `listar_empresas` that queries the `company` table directly via Knex, returning at minimum `id`, `business_name`, `short_name`, and display RUT fields needed to select a company for contract generation.

#### Scenario: List companies for contract context

- **WHEN** Claude invokes `listar_empresas`
- **THEN** the tool returns `ok: true` with an array of companies each including `id`, `business_name`, `short_name`, and formatted `rut`

### Requirement: MCP tool validar_contrato

The server SHALL expose tool `validar_contrato` that calls `documentBuilderService.generateAndPersist` with `body.dryRun: true`. Parameters MUST include `companyId`, `supplierId`, and `template: { kind: 'standard', id }`; optional `missingFieldOverrides`; optional `clientId` as UUID string. When `clientId` is provided, it MUST be forwarded in the generate body so client variables participate in placeholder resolution.

The tool description MUST state clearly that this tool does NOT generate a PDF or persist any document—it only checks whether template variables can be resolved. The tool description MUST explain that when `ok` is false and `code` is `MISSING_PLACEHOLDERS`, the field `data.missingFields` contains missing fields with their `type`, optional `options`, optional `pairField`, and `source`.

The tool description MUST further explain:

- Source rules: `supplier` → update supplier in DB first; `client` → update client first; `company` → inform user; `contract` → pass in `missingFieldOverrides`.
- For `type: 'select'` with **more than one** option: it is **forbidden** to choose on the agent's own. The agent MUST list the options numbered and wait for an explicit user reply. The agent MUST NOT infer the choice from conversation context (including a product, brand, or campaign mentioned earlier). If the user's reply does not match an option **exactly**, the agent MUST ask again. Mapping to the closest option is forbidden (`Dryoff` and `DRYOFF` are distinct; the backend treats them as such). If the field has **exactly one** option, the agent MAY use it without asking.
- For `type: 'select'` with object options containing a `values` property, the agent MUST add ALL entries from `values` to `missingFieldOverrides` (the full pair), not only the field key.
- The `pairField` property indicates which secondary variable is auto-filled together with the primary; secondary fields never appear in `missingFields`.
- For `type: 'number'`, ask for a non-negative integer; backend formats thousands and may auto-generate paired text fields (e.g. `precio_texto` from `precio_numero`).

These description rules are a **prompt mitigation, not a control**. The backend receives a value, not a conversation, and MUST NOT be specified as verifying that the agent asked. The effective defense against a valid-but-wrong catalog choice remains draft → human signature. This MUST NOT replace catalog validation in `generateAndPersist`.

The handler MUST NOT add Zod or service-side checks that the conversation occurred. Schema and `generateAndPersist` behavior are unchanged by this description.

#### Scenario: Validation succeeds

- **WHEN** all template placeholders resolve for the given supplier, company, and optional client
- **THEN** the tool returns `ok: true` with `valid: true` and no GCS or database writes occur

#### Scenario: Validation with clientId

- **WHEN** Claude invokes `validar_contrato` with valid `clientId` and templates reference `client_brand`
- **THEN** client fields are loaded and included in substitution checks

#### Scenario: Missing placeholders reported with enriched fields

- **WHEN** template variables cannot be resolved
- **THEN** the tool returns `ok: false` with code `MISSING_PLACEHOLDERS` and `data.missingFields` as an array of `{ key, label, type, source, options?, pairField? }`
- **AND** the response does NOT include `missingFieldKeys`

#### Scenario: Tool description mentions values options

- **WHEN** the MCP server registers `validar_contrato`
- **THEN** the tool description instructs Claude to spread all `values` entries into `missingFieldOverrides` when a select option includes a `values` object

#### Scenario: Tool description forbids choosing a multi-option select

- **WHEN** the MCP server registers `validar_contrato`
- **THEN** the tool description forbids choosing a `type='select'` with more than one option on the agent's own
- **AND** it requires numbered options and an explicit user reply
- **AND** it forbids inferring the choice from conversation context
- **AND** it forbids mapping a non-exact reply to the closest option

### Requirement: MCP tool generar_contrato

The server SHALL expose tool `generar_contrato` that calls `documentBuilderService.generateAndPersist` without `dryRun`. Parameters MUST match the HTTP generate body (`companyId` as `requestedCompanyId`, `supplierId`, `template`, optional `missingFieldOverrides`, optional `overwrite`, optional `clientId` as UUID). When `clientId` is omitted, generation MUST proceed without client context.

The tool description MUST require, as a prerequisite before calling the tool, that the agent list to the user **all** values that will be used (`missingFieldOverrides`) and wait for explicit confirmation. The description MUST state that this is the last chance to catch a wrong value before it is printed on a PDF with legal effects.

This confirmation instruction is a **prompt mitigation, not a control**. The handler MUST NOT verify that confirmation occurred. Schema and `generateAndPersist` behavior are unchanged by this description. Catalog validation of select overrides remains the service's responsibility (Part 1).

#### Scenario: Generate contract PDF

- **WHEN** Claude invokes `generar_contrato` with valid company, supplier, and standard template
- **THEN** the tool returns `ok: true` with generated document metadata including draft id and file name

#### Scenario: Generate with clientId

- **WHEN** Claude invokes `generar_contrato` with valid `clientId` in addition to company, supplier, and template
- **THEN** the draft is persisted with `client_id` set and client variables substituted in the PDF

#### Scenario: Duplicate draft without overwrite

- **WHEN** an active duplicate draft exists for the same supplier, template, and month and `overwrite` is not true
- **THEN** the tool returns `ok: false` with code `DUPLICATE_DRAFT` and existing draft info
- **AND** duplicate detection does not vary by `clientId`

#### Scenario: Tool description requires confirmation of overrides

- **WHEN** the MCP server registers `generar_contrato`
- **THEN** the tool description requires listing all `missingFieldOverrides` values to the user and waiting for explicit confirmation before calling the tool

### Requirement: Claude Desktop configuration merge

Implementation tasks SHALL merge (not replace) the user's `claude_desktop_config.json` to add server key `incrementa-gestion-mcp` while preserving existing servers such as `contratos-mcp`. The entry MUST inject env vars `DATABASE_URL`, `PGSSLMODE`, `GCS_BUCKET`, and `GOOGLE_APPLICATION_CREDENTIALS`.

#### Scenario: Existing MCP servers preserved

- **WHEN** the operator applies Claude Desktop configuration
- **THEN** previously configured `mcpServers` entries remain present alongside `incrementa-gestion-mcp`

### Requirement: npm script to run MCP server

`backend/package.json` SHALL include scripts `"mcp": "node mcp.mjs"` and `"mcp:http": "node mcp-http.mjs"` for local smoke testing outside Claude Desktop.

#### Scenario: Run MCP via npm

- **WHEN** the developer runs `npm run mcp` in the backend directory with required env vars set
- **THEN** the MCP server starts on stdio without errors

#### Scenario: Run MCP HTTP via npm

- **WHEN** the developer runs `npm run mcp:http` in the backend directory with required env vars set
- **THEN** the MCP HTTP server starts and listens on the configured port

### Requirement: MCP tool obtener_url_contrato

The server SHALL expose tool `obtener_url_contrato` that accepts required parameter `documentId` (UUID of a `draft_document` row). The handler SHALL query `draft_document` for `id`, `file_name`, and `gcs_path`; if found with a non-empty `gcs_path`, it SHALL call `gcsService.getSignedUrl({ gcsPath, expiresInMinutes: 60 })` and return a browser-openable signed URL. The tool description MUST instruct Claude to call this tool immediately after `generar_contrato` when the user wants to view the PDF, or when the user asks to open a previously generated draft; it MUST state the URL is valid for 60 minutes. The handler MUST NOT query the `document` table.

#### Scenario: Signed URL after contract generation

- **WHEN** Claude invokes `obtener_url_contrato` with `documentId` equal to the id returned by a successful `generar_contrato` call
- **THEN** the tool returns `ok: true` with `data.signedUrl`, `data.file_name`, `data.documentId`, `data.expiresInMinutes` equal to 60, and `data.expiresAt` as ISO 8601 timestamp

#### Scenario: Draft not found

- **WHEN** Claude invokes `obtener_url_contrato` with a UUID that does not exist in `draft_document`
- **THEN** the tool returns `ok: false` with code `NOT_FOUND` and a Spanish message indicating the draft was not found

#### Scenario: Draft missing gcs_path

- **WHEN** Claude invokes `obtener_url_contrato` for a row where `gcs_path` is null or empty
- **THEN** the tool returns `ok: false` with code `GCS_PATH_MISSING` and a Spanish message indicating no storage file is associated

### Requirement: MCP tools receive gcsService dependency

`registerMcpTools` SHALL accept `gcsService` in its dependencies object. `createMcpServer()` in `backend/mcpServer.mjs` SHALL pass the same `gcsService` instance used by `createDocumentBuilderService`.

#### Scenario: obtener_url_contrato uses injected gcsService

- **WHEN** the `obtener_url_contrato` handler resolves a draft with `gcs_path`
- **THEN** it calls `gcsService.getSignedUrl` on the injected instance rather than importing a global module

### Requirement: MCP tool listar_catalogo_redes

The server SHALL expose tool `listar_catalogo_redes` that calls `supplierService.listSocialNetworkCatalog()` directly (without internal HTTP). The tool description MUST state that Claude should call this tool before creating or updating supplier social networks to obtain valid `catalog_id` UUIDs. The response MUST return `ok: true` with `data.items` where each item includes at least `id`, `code`, and `name`.

#### Scenario: List social network catalog

- **WHEN** Claude invokes `listar_catalogo_redes`
- **THEN** the tool returns `ok: true` with catalog entries including `id`, `code`, and `name` for each network

#### Scenario: Catalog used before create

- **WHEN** Claude needs to set social networks on `crear_proveedor`
- **THEN** the tool description directs Claude to invoke `listar_catalogo_redes` first to resolve `catalog_id` values

### Requirement: MCP tool listar_clientes

The server SHALL expose tool `listar_clientes` that calls `clientService.listClients({ search? })`. The tool description MUST state that it lists clients registered in the Incrementa back office, returns `id`, `name`, `brand`, `brand_account`, and `product_campaigns`, and SHOULD be used to obtain `clientId` before generating a contract when a brand context is needed. Optional parameter `search` SHALL filter by client `name` or `brand` (case-insensitive).

#### Scenario: List clients without search

- **WHEN** Claude invokes `listar_clientes` with no parameters
- **THEN** the tool returns `ok: true` with all clients and their product campaigns

#### Scenario: List clients with search

- **WHEN** Claude invokes `listar_clientes` with `search` matching a brand name
- **THEN** the tool returns `ok: true` with matching clients only

### Requirement: MCP tools receive clientService dependency

`registerMcpTools` SHALL accept `clientService` in its dependencies object. `createMcpServer()` SHALL instantiate `clientService` and pass it to `registerMcpTools` alongside existing services.

#### Scenario: listar_clientes uses injected service

- **WHEN** the `listar_clientes` tool is invoked
- **THEN** `clientService.listClients` is called directly without HTTP round-trip

### Requirement: MCP tool listar_documentos_pendientes_firma

The server SHALL expose tool `listar_documentos_pendientes_firma` with no parameters. The handler SHALL call `contractSigningService.listPendingSignature({ db })`. The tool description MUST state it lists contracts pending electronic signature (active drafts not signed or rejected) and returns id, supplier, client, template, company, and contract date.

#### Scenario: List pending signature drafts

- **WHEN** Claude invokes `listar_documentos_pendientes_firma`
- **THEN** the tool returns `ok: true` with pending draft items

### Requirement: MCP tool firmar_contrato_electronico

The server SHALL expose tool `firmar_contrato_electronico` with required parameter `draftDocumentId` (UUID). The handler SHALL resolve `signerUserProfileId` via `getUserProfileIdByUserId(MCP_USER_ID)`.

The tool SHALL accept an optional `firmante` object (`first_names`, `last_name`, `maternal_last_name`, `document_number`, `email`); missing fields SHALL be taken from the draft's `signee_suggestion`. When `deps.firmeSigningService` is present and `getSigningMode(draftDocumentId)` is `firme`, the handler SHALL call `firmeSigningService.sendToFirme` (same flow as «Aprobar y enviar a firma») with the MCP profile as approver and SHALL NOT call `signContract`. When the mode is `blocked`, the handler SHALL return the error code `FIRMA_BLOQUEADA` with message «La firma está deshabilitada en producción hasta que se configure Firme.» and SHALL NOT call `signContract`. When `deps.firmeSigningService` is absent, or the mode is `internal`, the handler SHALL call `contractSigningService.signContract` as it does today. `generar_contrato` and `listar_documentos_pendientes_firma` SHALL report `signature_flow` (`firme`, `interna` or `bloqueada`) per document when the Firme service is present.

The tool description MUST require explicit user confirmation before invocation. It MUST explain that signing appends a signature page, uploads to GCS, creates the signed document record, and emails the company.

#### Scenario: Sign contract via MCP

- **WHEN** Claude invokes `firmar_contrato_electronico` with a valid pending draft id after user confirmation and the mode is `internal` or no Firme service is injected
- **THEN** the tool returns `ok: true` with document id and file name

#### Scenario: MCP signer uses service profile

- **WHEN** `firmar_contrato_electronico` completes successfully
- **THEN** `signed_by` on the document reflects the MCP service user profile name

#### Scenario: Firme mode sends to Firme

- **WHEN** `firmar_contrato_electronico` is invoked with `deps.firmeSigningService` and the mode is `firme`
- **THEN** `sendToFirme` is called with the signee (suggestion plus overrides) and the tool returns `signingId`, `status` and the email sent to
- **AND** `signContract` is not called

#### Scenario: Blocked mode blocks the MCP tool

- **WHEN** `firmar_contrato_electronico` is invoked with `deps.firmeSigningService` and the mode is `blocked`, including a supplier without a Chilean RUT
- **THEN** the tool returns code `FIRMA_BLOQUEADA`
- **AND** `signContract` is not called

#### Scenario: Missing Firme dependency keeps today's tool

- **WHEN** `firmar_contrato_electronico` is invoked without `deps.firmeSigningService`
- **THEN** the handler calls `signContract`

### Requirement: MCP tool estado_firma

The server SHALL expose read-only tool `estado_firma` with required parameter `draftDocumentId` (UUID). It SHALL call `firmeSigningService.refreshForDraft` and return the latest signing `status` (`pending_signature`, `signed`, `rejected`, `expired`, `failed`) with the signee data, or the service error (for example `NOT_FOUND` when the contract was never sent). Without the Firme service it SHALL return `FIRME_NO_DISPONIBLE`.

#### Scenario: Signee has not signed yet

- **WHEN** `estado_firma` is invoked for a contract sent to Firme and not yet signed
- **THEN** the tool returns `status: pending_signature` and the signee email

### Requirement: MCP tools receive contractSigningService dependency

`registerMcpTools` SHALL accept `contractSigningService` and `emailService` in its dependencies object. `createMcpServer()` in `backend/mcpServer.mjs` SHALL instantiate both and pass them to `registerMcpTools`.

#### Scenario: Signing tool uses injected service

- **WHEN** `firmar_contrato_electronico` is invoked
- **THEN** `contractSigningService.signContract` is called directly without HTTP

### Requirement: Shared MCP server factory

The backend SHALL provide `backend/mcpServer.mjs` exporting `createMcpServer()` that constructs an `McpServer` named `incrementa-gestion-mcp`, instantiates the same service dependencies as the stdio entrypoint (`db`, `supplierService`, `clientService`, `standardTemplatesService`, `documentBuilderService`, `contractsQueryService`, `contractSigningService`, `gcsService`, `getUserProfileIdByUserId`) plus the real `firmeSigningService` from `createFirmeSigningService()`, using a singleton Knex pool at module scope, and calls `registerMcpTools(server, deps)` with that `firmeSigningService`. Both `backend/mcp.mjs` and `backend/mcp-http.mjs` MUST use this factory. The factory SHALL NOT start a timer.

#### Scenario: Factory registers all existing tools

- **WHEN** `createMcpServer()` is invoked
- **THEN** the returned server exposes the same MCP tools as the pre-refactor stdio server

#### Scenario: Factory reuses singleton db

- **WHEN** `createMcpServer()` is called multiple times in the same process
- **THEN** each call returns a distinct `McpServer` instance sharing the same Knex `db` singleton

#### Scenario: Factory passes the Firme signing service

- **WHEN** `createMcpServer()` registers tools
- **THEN** `registerMcpTools` receives a `firmeSigningService`
- **AND** no interval or background sweep is started

### Requirement: MCP HTTP entrypoint with Streamable HTTP transport

The backend SHALL provide `backend/mcp-http.mjs` as a standalone Express process (not mounted on `app.js`) that exposes MCP at path `/mcp` using `StreamableHTTPServerTransport` from `@modelcontextprotocol/sdk/server/streamableHttp.js` in **stateless** mode (`sessionIdGenerator: undefined`). Each `POST /mcp` request SHALL create a new `McpServer` and `StreamableHTTPServerTransport`, connect them, delegate via `transport.handleRequest(req, res, req.body)` with `express.json()` parsing, and close both on `res.on('close')`. In stateless mode, `GET /mcp` and `DELETE /mcp` SHALL return HTTP 405 Method Not Allowed. The process SHALL listen on `process.env.PORT` (default 8080) and host `0.0.0.0`.

#### Scenario: MCP Inspector connects locally

- **WHEN** a developer runs `node mcp-http.mjs` with required env vars and connects an MCP Streamable HTTP client to `http://localhost:<PORT>/mcp`
- **THEN** the client completes initialization and can list tools

#### Scenario: Stateless per-request lifecycle

- **WHEN** two consecutive MCP HTTP POST requests arrive at `/mcp`
- **THEN** each request uses a newly created `McpServer` and `StreamableHTTPServerTransport` without shared in-memory session state

#### Scenario: Stateless GET and DELETE return 405

- **WHEN** a client sends `GET /mcp` or `DELETE /mcp` to the stateless MCP HTTP process
- **THEN** the response status is 405 Method Not Allowed

### Requirement: MCP HTTP health check endpoint

`backend/mcp-http.mjs` SHALL expose `GET /health` returning HTTP 200 with JSON body `{ "status": "ok" }`.

#### Scenario: Health check success

- **WHEN** a client sends `GET /health` to the MCP HTTP process
- **THEN** the response status is 200 and the body is `{ "status": "ok" }`

### Requirement: MCP HTTP process has no authentication middleware

The MCP HTTP entrypoint SHALL NOT validate JWT, API keys, or OIDC tokens on `/mcp` requests in this change. Access control is deferred to a future OAuth phase.

#### Scenario: Unauthenticated MCP request accepted

- **WHEN** a client sends a valid Streamable HTTP MCP POST request to `/mcp` without an Authorization header
- **THEN** the request is processed by the MCP transport

### Requirement: MCP HTTP anti-production safeguard

At startup, `backend/mcp-http.mjs` SHALL read `ENVIRONMENT` from `config.js`. If `ENVIRONMENT === 'prod'`, the process MUST log a clear error message to stderr (Spanish) stating that open MCP HTTP mode is not allowed in production, and exit with code 1 without binding to a port.

#### Scenario: Production environment blocks startup

- **WHEN** `ENVIRONMENT=prod node mcp-http.mjs` is executed
- **THEN** the process exits with code 1 and does not listen on any port

#### Scenario: Dev environment allows startup

- **WHEN** `ENVIRONMENT=dev node mcp-http.mjs` is executed with valid database configuration
- **THEN** the process starts and listens on the configured port

### Requirement: MCP stdio entrypoint behavior unchanged

Refactoring to `createMcpServer()` MUST NOT change the stdio MCP behavior: `backend/mcp.mjs` SHALL still use `StdioServerTransport`, the npm script `"mcp": "node mcp.mjs"` SHALL remain, and Claude Desktop stdio configuration SHALL continue to work without modification.

#### Scenario: npm run mcp still works

- **WHEN** a developer runs `npm run mcp` in the backend directory with required env vars
- **THEN** the MCP server starts on stdio without errors

### Requirement: validar_contrato describes dynamic text

The `validar_contrato` tool description MUST include `dynamic_text` in the existing type list, which MUST read `type (text/date/select/number/dynamic_text)`. No other existing sentence of that description MUST change. The description of `generar_contrato` MUST NOT change.

The `validar_contrato` description MUST end with a paragraph that states all of the following:

- a `dynamic_text` field brings `instruccion`, `ejemplos`, and `contexto`
- the agent shows the person the instruction, the examples, and the context, and asks for the literal text
- the agent is forbidden to draft, complete, correct, or infer that text on its own, even when the conversation suggests it
- if the person asks for help, the agent may propose a text and MUST use it only after the person approves it explicitly
- the approved text is passed in `missingFieldOverrides` as approved

That paragraph MUST include the exact phrase `PROHIBIDO redactarlo, completarlo, corregirlo o inferirlo por cuenta propia`.

This description is a prompt mitigation, not a control. The handler MUST NOT verify that the person dictated or approved the text.

#### Scenario: Description lists dynamic text and forbids drafting it

- **WHEN** the MCP server registers `validar_contrato`
- **THEN** the tool description includes `dynamic_text` and the phrase `PROHIBIDO redactarlo, completarlo, corregirlo o inferirlo por cuenta propia`

#### Scenario: Existing validation phrases remain

- **WHEN** the MCP server registers `validar_contrato`
- **THEN** the description still includes `NO genera PDF`, `PROHIBIDO elegir por cuenta propia`, and `pairField`

#### Scenario: generar_contrato description is untouched

- **WHEN** the MCP server registers `generar_contrato`
- **THEN** its description still includes `confirmación explícita` and does not add a dynamic-text rule

### Requirement: MCP supplier tools accept name parts

`crear_proveedor` and `actualizar_proveedor` MUST accept optional `first_names`, `last_name`, `maternal_last_name`, `rep_first_names`, `rep_last_name`, and `rep_maternal_last_name` and MUST pass them through to `supplierService` with no separate validation path. The tool descriptions MUST state that the six keys are optional. When the keys are omitted, create and update MUST behave as they do today, including create and update with only `full_name` or `nombre_rep_legal`. When any part key is present, the service name-part rules apply, including Spanish errors and parts winning over a composed name in the same payload.

#### Scenario: Create supplier from name parts

- **WHEN** a client invokes `crear_proveedor` with valid persona natural fields and `first_names`, `last_name`, and `maternal_last_name`
- **THEN** the tool returns `ok: true`
- **AND** the created supplier `full_name` is the composition of those parts

#### Scenario: Create supplier with only the full name

- **WHEN** a client invokes `crear_proveedor` with `full_name` and without the part keys
- **THEN** the tool returns `ok: true`
- **AND** the created supplier keeps that full name
- **AND** the stored parts are derived from it

#### Scenario: Update supplier last name

- **WHEN** a client invokes `actualizar_proveedor` with only `last_name` for an existing persona natural
- **THEN** the tool returns `ok: true`
- **AND** the supplier `full_name` is recomposed from the merged parts

#### Scenario: Incomplete parts return the service error

- **WHEN** a client invokes `crear_proveedor` with `first_names` and without `last_name`
- **THEN** the tool returns `ok: false` with message `El apellido paterno es obligatorio.`
- **AND** no supplier row is inserted



### Requirement: Resend the signature link from MCP

The MCP server SHALL expose `reenviar_enlace_firma({ draftDocumentId })`, which calls `firmeSigningService.resendLinkForDraft` and resends Firme's invitation email for a contract in `pending_signature` or `expired`. The tool description SHALL require explicit user confirmation of the signee before calling it and SHALL tell the assistant to inform the user that (1) the previous link stops working, (2) the 10-day term restarts from the resend, with the exact new expiry date, and (3) the email comes from Firme (`no-reply@mail.firme.cl`, subject «Solicitud de firma de documento»). A successful response SHALL include `sent_to`, `valid_days`, `expires_at`, `expires_at_text` (Santiago time) and a `mensaje` stating that the 10 days are reactivated until that date. `estado_firma` SHALL include `link_expires_at`. The web «Reenviar enlace»/«Renovar enlace» action SHALL show the same information after a successful resend.

#### Scenario: Resend informs the new term

- **WHEN** the tool resends the link of a pending contract
- **THEN** the response `mensaje` names the recipient, says the 10 days are reactivated and gives the new expiry date
