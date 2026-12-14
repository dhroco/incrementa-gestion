/**
 * Tras cambiar herramientas o parámetros MCP, reinicie Claude Desktop para recargar el servidor.
 */
import { z } from 'zod'
import supplierEmailGuard from './services/supplierEmailGuard.js'

const { checkSharedEmail } = supplierEmailGuard

export const MCP_USER_ID = '00000000-0000-0000-0000-000000000001'

export function jsonToolResult(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }]
  }
}

export function mapServiceResult(result) {
  if (result?.ok === true) {
    if (result.data !== undefined) {
      return { ok: true, data: result.data }
    }
    if (Array.isArray(result.items)) {
      return { ok: true, data: { items: result.items } }
    }
    return { ok: true, data: {} }
  }

  return {
    ok: false,
    code: result?.code ?? 'ERROR',
    message: result?.message ?? 'Error desconocido.',
    ...(result?.data ? { data: result.data } : {})
  }
}

/** Modo de firma del servicio de Firme → valor que ve Claude en `signature_flow`. */
function signatureFlowOf(mode) {
  if (mode === 'firme') return 'firme'
  if (mode === 'blocked') return 'bloqueada'
  return 'interna'
}

async function resolveSignatureFlow(firmeSigningService, draftDocumentId) {
  if (!firmeSigningService || typeof firmeSigningService.getSigningMode !== 'function') return null
  try {
    return signatureFlowOf(await firmeSigningService.getSigningMode(draftDocumentId))
  } catch (err) {
    return null
  }
}

async function resolveActorProfileId(getUserProfileIdByUserId) {
  const profileId = await getUserProfileIdByUserId(MCP_USER_ID)
  if (!profileId) {
    return {
      ok: false,
      code: 'PROFILE_NOT_ASSIGNED',
      message: 'Perfil MCP no encontrado. Verifique que la migración 019 esté aplicada.'
    }
  }
  return { ok: true, profileId }
}

function formatCompanyRut(row) {
  if (!row?.rut_body) return null
  const dv = row.rut_dv != null ? String(row.rut_dv).toUpperCase() : ''
  const body = String(row.rut_body)
  if (body.length <= 1) return `${body}-${dv}`
  return `${body.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}.${body.slice(-1)}-${dv}`
}

/**
 * @param {import('@modelcontextprotocol/sdk/server/mcp.js').McpServer} server
 * @param {{
 *   db: import('knex').Knex,
 *   supplierService: object,
 *   clientService: object,
 *   standardTemplatesService: object,
 *   documentBuilderService: object,
 *   contractsQueryService: object,
 *   contractSigningService: object,
 *   storageService: object,
 *   getUserProfileIdByUserId: (userId: string) => Promise<string | null>,
 *   tipTapDocToPlainTextAsync: (doc: unknown) => Promise<string>
 * }} deps
 */
export function registerMcpTools(server, deps) {
  const {
    db,
    supplierService,
    clientService,
    standardTemplatesService,
    documentBuilderService,
    contractsQueryService,
    contractSigningService,
    storageService,
    getUserProfileIdByUserId,
    tipTapDocToPlainTextAsync,
    firmeSigningService = null
  } = deps

  server.tool(
    'listar_plantillas',
    'Lista las plantillas estándar activas disponibles para generar documentos. Solo retorna plantillas con status activo; no incluye plantillas inactivas. Úsala para obtener el id y nombre de la plantilla antes de validar o generar un contrato. Una vez conocido el tipo del proveedor (persona_natural o empresa), pasa supplier_type para ver solo plantillas compatibles. Retorna id, name, code, description, status y supplier_type.',
    {
      search: z
        .string()
        .optional()
        .describe('Texto opcional para filtrar por nombre, código o descripción de la plantilla'),
      supplier_type: z
        .enum(['persona_natural', 'empresa'])
        .optional()
        .describe(
          'Filtrar por tipo de proveedor; usar una vez conocido el supplier_type del proveedor (listar_proveedores u obtener_proveedor)'
        )
    },
    async ({ search, supplier_type }) => {
      const result = await standardTemplatesService.listStandardTemplates({
        search,
        supplier_type,
        status: 'active',
      })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'obtener_plantilla',
    'Obtiene el contenido legible (texto plano) de una plantilla estándar por su id (UUID). Úsala para ver el texto del contrato antes de validar o generar. El id se obtiene con listar_plantillas. Las variables de plantilla aparecen como marcadores {{variableId}} sin valores rellenados. Retorna id, name, code, supplier_type, status, description y content.',
    {
      id: z.string().uuid().describe('UUID de la plantilla estándar (ver listar_plantillas)')
    },
    async ({ id }) => {
      const result = await standardTemplatesService.getStandardTemplateById(id)
      if (!result?.ok || result.notFound) {
        return jsonToolResult({
          ok: false,
          code: 'NOT_FOUND',
          message: 'Plantilla no encontrada.'
        })
      }

      const { template } = result
      const content = await tipTapDocToPlainTextAsync(template.content_json)

      return jsonToolResult({
        ok: true,
        data: {
          id: template.id,
          name: template.name,
          code: template.code,
          supplier_type: template.supplier_type,
          status: template.status,
          description: template.description,
          content
        }
      })
    }
  )

  server.tool(
    'listar_clientes',
    'Lista los clientes registrados en el sistema de back office de Incrementa. Retorna id, name, brand, brand_account y sus product_campaigns. Úsala para obtener el clientId antes de generar un contrato cuando la campaña es para una marca específica.',
    {
      search: z
        .string()
        .optional()
        .describe('Texto opcional para buscar por nombre o marca del cliente')
    },
    async ({ search }) => {
      const result = await clientService.listClients({ search })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'crear_cliente',
    'Crea un nuevo cliente (marca anunciante) en el sistema. Usa listar_clientes primero para verificar que no exista uno con el mismo nombre o marca. Retorna el cliente creado con su id.',
    {
      payload: z
        .object({})
        .passthrough()
        .describe(
          'Datos del cliente: name (obligatorio), brand (obligatorio), brand_account (opcional), product_campaigns opcional: [{ name: "nombre del producto o campaña" }]'
        )
    },
    async ({ payload }) => {
      const actor = await resolveActorProfileId(getUserProfileIdByUserId)
      if (!actor.ok) return jsonToolResult(actor)
      const result = await clientService.createClient({
        payload,
        userId: actor.profileId
      })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'actualizar_cliente',
    'Actualiza un cliente existente por id. Acepta campos parciales; product_campaigns reemplaza la lista completa si se envía. Úsala para agregar o modificar productos/campañas de un cliente existente.',
    {
      id: z.string().uuid().describe('UUID del cliente a actualizar'),
      payload: z
        .object({})
        .passthrough()
        .describe(
          'Campos a actualizar: name, brand, brand_account (todos opcionales). product_campaigns opcional: [{ name: "nombre del producto o campaña" }] — reemplaza la lista completa.'
        )
    },
    async ({ id, payload }) => {
      const actor = await resolveActorProfileId(getUserProfileIdByUserId)
      if (!actor.ok) return jsonToolResult(actor)
      const result = await clientService.updateClient(id, {
        payload,
        userId: actor.profileId
      })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'listar_proveedores',
    'Lista los proveedores registrados en el sistema de back office de Incrementa. Llama esta herramienta ANTES de crear un proveedor nuevo para verificar si ya existe uno con el mismo identificador tributario (RUT chileno o RFC mexicano) o nombre y evitar duplicados. Retorna la lista con id, tipo, nombre/razón social, country_code, identificador formateado, email y phone (null si no hay dato).',
    {
      search: z
        .string()
        .optional()
        .describe('Texto opcional para buscar por nombre, razón social, RUT o RFC')
    },
    async ({ search }) => {
      const result = await supplierService.listSuppliers({ search })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'obtener_proveedor',
    'Obtiene el detalle completo de un proveedor por su id (UUID), incluyendo email, phone, country_code, identificador tributario (RUT o RFC), redes sociales y campos según tipo Persona Natural o Empresa.',
    {
      id: z.string().uuid().describe('UUID del proveedor')
    },
    async ({ id }) => {
      const result = await supplierService.getSupplierById(id)
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'listar_catalogo_redes',
    'Lista el catálogo de redes sociales disponibles en el sistema de back office de Incrementa. Llama ANTES de crear o actualizar redes sociales de un proveedor para obtener los catalog_id (UUID) correctos. Retorna id, code y name de cada red.',
    {},
    async () => {
      const result = await supplierService.listSocialNetworkCatalog()
      if (result?.ok !== true) {
        return jsonToolResult({
          ok: false,
          code: result?.code ?? 'SOCIAL_NETWORK_CATALOG_FAILED',
          message: result?.message ?? 'No se pudo obtener el catálogo de redes sociales.'
        })
      }
      const items = (result.data?.items ?? []).map(({ id, code, name }) => ({ id, code, name }))
      return jsonToolResult({ ok: true, data: { items } })
    }
  )

  server.tool(
    'crear_proveedor',
    'Crea un nuevo proveedor global. Requiere supplier_type (persona_natural o empresa), country_code (ISO-3166-1 alfa-2: CL o MX según el catálogo), document_number (identificador tributario canónico: RUT chileno o RFC mexicano; también se aceptan los alias rut / rut_empresa) y email (correo válido; se guarda en minúsculas). Para supplier_type empresa, email es el correo del representante legal (quien firmará el contrato), no una casilla general de la empresa; rep_document_number o alias rut_rep_legal es opcional. phone es opcional y se guarda como se escribe (sin normalizar a E.164). Las partes del nombre son opcionales: first_names, last_name, maternal_last_name, rep_first_names, rep_last_name y rep_maternal_last_name. Si se omiten, el alta se comporta como hasta ahora (full_name o nombre_rep_legal). Usa listar_proveedores primero para evitar duplicados. Si el correo ya pertenece a OTRO proveedor, la herramienta responde EMAIL_IN_USE con el nombre del dueño: no lo reintentes por tu cuenta; muestra el aviso a la persona y pregúntale si el correo es correcto (suele ser un error de copia, y el correo es donde Firme manda el enlace de firma). Solo si la persona confirma que de verdad es el mismo correo, repite con allow_shared_email: true dentro de payload. Si incluye social_networks, llama listar_catalogo_redes antes para obtener catalog_id válidos. Retorna el proveedor creado con su id.',
    {
      payload: z
        .object({})
        .passthrough()
        .describe(
          'Datos del proveedor: supplier_type, country_code (CL o MX), email (obligatorio), phone (opcional), full_name/document_number o alias rut (persona natural) o razon_social/document_number o alias rut_empresa (empresa). Partes de nombre opcionales: first_names, last_name, maternal_last_name, rep_first_names, rep_last_name y rep_maternal_last_name. RFC persona física 13 caracteres, persona moral 12. social_networks opcional: [{ catalog_id: UUID del catálogo (ver listar_catalogo_redes), account_name: handle ej. @miempresa }]'
        )
    },
    async ({ payload }) => {
      const actor = await resolveActorProfileId(getUserProfileIdByUserId)
      if (!actor.ok) return jsonToolResult(actor)
      const shared = await checkSharedEmail({ service: supplierService, payload })
      if (shared) return jsonToolResult(mapServiceResult(shared))
      const result = await supplierService.createSupplier({
        payload,
        userId: actor.profileId
      })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'actualizar_proveedor',
    'Actualiza un proveedor existente por id. Acepta campos parciales; email y phone son opcionales (omitirlos no cambia el valor; un proveedor sin email se puede actualizar sin enviar email). country_code y document_number (o alias rut / rut_empresa) se revalidan si se envían. Para supplier_type empresa, email es el correo del representante legal (quien firmará el contrato), no una casilla general de la empresa. Las partes del nombre son opcionales: first_names, last_name, maternal_last_name, rep_first_names, rep_last_name y rep_maternal_last_name. Si se omiten, la actualización se comporta como hasta ahora. social_networks reemplaza la lista completa si se envía (llama listar_catalogo_redes antes para obtener catalog_id válidos). No permite cambiar supplier_type. Si el correo ya pertenece a OTRO proveedor, la herramienta responde EMAIL_IN_USE con el nombre del dueño: no lo reintentes por tu cuenta; muestra el aviso a la persona y pregúntale si el correo es correcto (suele ser un error de copia, y el correo es donde Firme manda el enlace de firma). Solo si la persona confirma que de verdad es el mismo correo, repite con allow_shared_email: true dentro de payload.',
    {
      id: z.string().uuid().describe('UUID del proveedor a actualizar'),
      payload: z
        .object({})
        .passthrough()
        .describe(
          'Campos parciales a actualizar. email, phone, country_code y document_number (o alias rut/rut_empresa) opcionales. Partes de nombre opcionales: first_names, last_name, maternal_last_name, rep_first_names, rep_last_name y rep_maternal_last_name. social_networks opcional: [{ catalog_id: UUID del catálogo (ver listar_catalogo_redes), account_name: handle ej. @miempresa }]'
        )
    },
    async ({ id, payload }) => {
      const actor = await resolveActorProfileId(getUserProfileIdByUserId)
      if (!actor.ok) return jsonToolResult(actor)
      const shared = await checkSharedEmail({ service: supplierService, payload, excludeId: id })
      if (shared) return jsonToolResult(mapServiceResult(shared))
      const result = await supplierService.updateSupplier(id, {
        payload,
        userId: actor.profileId
      })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'listar_contratos',
    'Busca y lista contratos existentes (borradores y firmados). Úsala cuando el usuario quiera encontrar un contrato específico, revisar el historial de contratos de un proveedor o cliente, o verificar si ya existe un contrato generado. Retorna proveedor, cliente, plantilla, red social, fecha contrato, mes ejecución, precio y estado. Soporta filtros combinables.',
    {
      page: z.number().int().positive().optional().describe('Página a consultar (default: 1)'),
      supplierSearch: z.string().optional().describe('Buscar por nombre o razón social del proveedor'),
      clientId: z.string().uuid().optional().describe('UUID del cliente para filtrar (ver listar_clientes)'),
      templateId: z.string().uuid().optional().describe('UUID de la plantilla para filtrar (ver listar_plantillas)'),
      redSocialSearch: z.string().optional().describe('Buscar por nombre de red social del proveedor en el contrato (ej: Instagram)'),
      status: z.enum(['all', 'draft', 'signed']).optional().describe('Filtrar por estado: all (todos), draft (en proceso de firma), signed (firmados). Default: all')
    },
    async ({ page, supplierSearch, clientId, templateId, redSocialSearch, status }) => {
      const result = await contractsQueryService.listContracts({
        page: page ?? 1,
        pageSize: 18,
        filters: { supplierSearch, clientId, templateId, redSocialSearch, status: status ?? 'all' }
      })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'listar_documentos_pendientes_firma',
    'Lista los contratos que están pendientes de firma electrónica (borradores activos no firmados ni rechazados). Úsala para que el usuario pueda ver qué contratos necesitan ser firmados. Retorna id, proveedor, cliente, plantilla, empresa, fecha del contrato, signee_suggestion (datos sugeridos del firmante) y signature_flow: «firme» (firmar_contrato_electronico lo envía al firmante por correo), «interna» (firmar_contrato_electronico lo firma internamente) o «bloqueada» (la firma está deshabilitada).',
    {},
    async () => {
      const result = await contractSigningService.listPendingSignature()
      const items = result?.data?.items
      if (result?.ok === true && Array.isArray(items)) {
        const withFlow = await Promise.all(
          items.map(async (item) => {
            const flow = await resolveSignatureFlow(firmeSigningService, item?.id)
            return flow ? { ...item, signature_flow: flow } : item
          })
        )
        return jsonToolResult(mapServiceResult({ ...result, data: { ...result.data, items: withFlow } }))
      }
      return jsonToolResult(mapServiceResult(result))
    }
  )

  async function enviarAFirma({ draftDocumentId, firmante, actor, confirmoEnvioA }) {
    let suggestion = {}
    try {
      const pending = await contractSigningService.listPendingSignature()
      const found = (pending?.data?.items ?? []).find((item) => item?.id === draftDocumentId)
      suggestion = found?.signee_suggestion ?? {}
    } catch (err) {
      suggestion = {}
    }
    const pick = (key) => {
      const given = firmante?.[key]
      return typeof given === 'string' && given.trim() !== '' ? given.trim() : (suggestion[key] ?? '')
    }
    const signee = {
      firstName: pick('first_names'),
      lastName: pick('last_name'),
      maternalLastName: pick('maternal_last_name'),
      documentNumber: pick('document_number'),
      email: pick('email')
    }
    // El enlace de firma sale por correo a un tercero: la herramienta no envía hasta que quien llama
    // repita el correo de destino que la persona vio y confirmó (un error de correo ya mandó un
    // contrato a otra persona).
    const destino = signee.email.trim().toLowerCase()
    const confirmado = typeof confirmoEnvioA === 'string' ? confirmoEnvioA.trim().toLowerCase() : ''
    // Sin correo de destino no hay nada que confirmar: sendToFirme lo rechaza con su propio mensaje.
    if (destino !== '' && (confirmado === '' || confirmado !== destino)) {
      return {
        ok: false,
        code: 'CONFIRMAR_DESTINATARIO',
        message:
          confirmado === ''
            ? 'Todavía no se envió nada. Muestra a la persona a quién se enviará el enlace de firma (nombre, RUT y correo) y pídele que confirme. Con su confirmación, vuelve a llamar con confirmo_envio_a igual al correo de destino.'
            : 'El correo confirmado no coincide con el de destino. Todavía no se envió nada. Muestra de nuevo los datos y confirma el correo exacto.',
        data: {
          destinatario: {
            nombres: [signee.firstName, signee.lastName, signee.maternalLastName]
              .filter(Boolean)
              .join(' '),
            rut: signee.documentNumber,
            correo: signee.email
          }
        }
      }
    }
    const result = await firmeSigningService.sendToFirme({
      draftDocumentId,
      signee,
      approvedByUserProfileId: actor.profileId
    })
    if (result?.ok === true) {
      return {
        ok: true,
        data: {
          ...(result.data ?? {}),
          signature_flow: 'firme',
          sentTo: signee.email,
          signee: {
            first_names: signee.firstName,
            last_name: signee.lastName,
            maternal_last_name: signee.maternalLastName,
            document_number: signee.documentNumber,
            email: signee.email
          }
        }
      }
    }
    return mapServiceResult(result)
  }

  server.tool(
    'firmar_contrato_electronico',
    'Inicia el proceso de firma de un contrato pendiente; la herramienta elige sola el camino según signature_flow. FIRME (proveedor con RUT chileno): equivale a «Aprobar y enviar a firma»: estampa la rúbrica de la empresa, aprueba el contrato y Firme envía un CORREO al firmante con el enlace para firmar; el contrato queda «en firma» (status pending_signature) hasta que el firmante firme, y se descuenta un crédito de Firme al completarse. INTERNA (proveedor sin RUT chileno): agrega la página de firma al PDF, lo guarda, crea el registro de documento firmado y lo envía por email a la Empresa. REQUISITO PREVIO: antes de llamar, muestra al usuario el contrato y, si el flujo es firme, los datos del firmante (nombres, apellidos, RUT y correo; por defecto los de signee_suggestion de listar_documentos_pendientes_firma) y espera su confirmación explícita, porque se envía un correo a un tercero. La herramienta lo exige: la primera llamada, sin confirmo_envio_a, NO envía y devuelve CONFIRMAR_DESTINATARIO con el nombre, el RUT y el correo de destino; muéstraselos a la persona y, solo cuando confirme el correo, vuelve a llamar con confirmo_envio_a igual a ese correo. Si el usuario corrige algún dato del firmante, pásalo en firmante (los campos que no envíes se toman de signee_suggestion). Retorna confirmación de éxito; en flujo firme incluye signingId, status y el correo al que se envió. Para saber después si el firmante ya firmó, usa estado_firma.',
    {
      draftDocumentId: z.string().uuid().describe('UUID del borrador (draft_document) pendiente de firma'),
      firmante: z
        .object({
          first_names: z.string().optional().describe('Nombres del firmante'),
          last_name: z.string().optional().describe('Apellido paterno'),
          maternal_last_name: z.string().optional().describe('Apellido materno (opcional)'),
          document_number: z.string().optional().describe('RUT del firmante, ej. 11.111.111-1'),
          email: z.string().optional().describe('Correo del firmante, donde Firme envía el enlace')
        })
        .optional()
        .describe('Solo flujo firme: datos del firmante; los que falten se toman de signee_suggestion del borrador'),
      confirmo_envio_a: z
        .string()
        .optional()
        .describe(
          'Solo flujo firme: el correo de destino, escrito exactamente, que la persona vio y confirmó. Sin él (o si no coincide) la herramienta NO envía y devuelve CONFIRMAR_DESTINATARIO con los datos para mostrar.'
        )
    },
    async ({ draftDocumentId, firmante, confirmo_envio_a }) => {
      const actor = await resolveActorProfileId(getUserProfileIdByUserId)
      if (!actor.ok) {
        return jsonToolResult(actor)
      }

      if (firmeSigningService) {
        const mode = await firmeSigningService.getSigningMode(draftDocumentId)
        if (mode === 'firme') {
          return jsonToolResult(
            await enviarAFirma({ draftDocumentId, firmante, actor, confirmoEnvioA: confirmo_envio_a })
          )
        }
        if (mode === 'blocked') {
          return jsonToolResult({
            ok: false,
            code: 'FIRMA_BLOQUEADA',
            message: 'La firma está deshabilitada en producción hasta que se configure Firme.'
          })
        }
      }

      const result = await contractSigningService.signContract({
        draftDocumentId,
        signerUserProfileId: actor.profileId
      })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'estado_firma',
    'Consulta si el firmante ya firmó un contrato enviado a firma con Firme. Consulta a Firme en el momento y, si el firmante ya firmó, deja el contrato firmado. Retorna status: «pending_signature» (enviado, el firmante aún no firma), «signed» (firmado), «rejected» (rechazado, con rejection_reason), «expired» (pasaron los 10 días del enlace; el firmante todavía puede pedir uno nuevo y firmar, y se puede reenviar el enlace con reenviar_enlace_firma) o «failed» (el envío falló, con last_error_message). Incluye datos del firmante (signee_*) y link_expires_at (cuándo vence el enlace vigente). Solo lectura: no envía correos. Úsala después de firmar_contrato_electronico en un contrato con signature_flow «firme».',
    {
      draftDocumentId: z.string().uuid().describe('UUID del borrador (draft_document) enviado a firma')
    },
    async ({ draftDocumentId }) => {
      if (
        !firmeSigningService ||
        typeof firmeSigningService.refreshForDraft !== 'function' ||
        typeof firmeSigningService.listInSignature !== 'function'
      ) {
        return jsonToolResult({
          ok: false,
          code: 'FIRME_NO_DISPONIBLE',
          message: 'Firme no está disponible.'
        })
      }
      const refreshed = await firmeSigningService.refreshForDraft(draftDocumentId)
      if (refreshed?.ok !== true) {
        return jsonToolResult(mapServiceResult(refreshed))
      }
      const inSignature = await firmeSigningService.listInSignature()
      const item = inSignature.find((row) => row.id === draftDocumentId)
      if (item) {
        return jsonToolResult({
          ok: true,
          data: {
            draftDocumentId,
            status: item.status,
            supplier_name: item.supplier_name,
            signee_first_name: item.signee_first_name,
            signee_last_name: item.signee_last_name,
            signee_maternal_last_name: item.signee_maternal_last_name,
            signee_rut: item.signee_rut,
            signee_email: item.signee_email,
            approved_at: item.approved_at,
            link_expires_at: item.link_expires_at,
            rejection_reason: item.rejection_reason,
            last_error_code: item.last_error_code,
            last_error_message: item.last_error_message
          }
        })
      }
      return jsonToolResult({
        ok: true,
        data: { draftDocumentId, status: refreshed.data?.status ?? 'unknown' }
      })
    }
  )

  server.tool(
    'reenviar_enlace_firma',
    'Reenvía al firmante de un contrato que ya está en firma (status pending_signature o expired) un correo NUEVO de Firme con el enlace para firmar. Úsala cuando el firmante dice que no le llegó o no encuentra el correo. IMPORTANTE, dile siempre esto al usuario: (1) el enlace anterior deja de funcionar y solo sirve el nuevo; (2) se REACTIVAN los 10 días de plazo desde el reenvío (la respuesta trae la fecha exacta de vencimiento, expires_at_text); (3) el correo llega de «Firme» (no-reply@mail.firme.cl) con el asunto «Solicitud de firma de documento», y conviene pedirle al firmante que revise spam y Promociones. No tiene costo de créditos. REQUISITO PREVIO: antes de llamar, confirma explícitamente con el usuario a qué firmante se le va a enviar (nombre y correo; los obtienes con estado_firma) porque se envía un correo a un tercero. No reenvíes más de una vez seguida a la misma persona: Firme pide no repetirlo para no afectar la entrega en Gmail; si sigue sin llegar, hay que confirmar que su correo esté bien escrito. Retorna status, sent_to, valid_days, expires_at y un mensaje que debes transmitir al usuario.',
    {
      draftDocumentId: z.string().uuid().describe('UUID del borrador (draft_document) enviado a firma')
    },
    async ({ draftDocumentId }) => {
      if (!firmeSigningService || typeof firmeSigningService.resendLinkForDraft !== 'function') {
        return jsonToolResult({
          ok: false,
          code: 'FIRME_NO_DISPONIBLE',
          message: 'Firme no está disponible.'
        })
      }
      const result = await firmeSigningService.resendLinkForDraft(draftDocumentId)
      if (result?.ok !== true) {
        return jsonToolResult(mapServiceResult(result))
      }
      const data = result.data || {}
      const expiresText = data.expires_at
        ? new Intl.DateTimeFormat('es-CL', {
            timeZone: 'America/Santiago',
            dateStyle: 'long',
            timeStyle: 'short'
          }).format(new Date(data.expires_at))
        : null
      const days = data.valid_days ?? 10
      return jsonToolResult({
        ok: true,
        data: {
          draftDocumentId,
          status: data.status,
          sent_to: data.signee_email ?? null,
          valid_days: days,
          expires_at: data.expires_at ?? null,
          expires_at_text: expiresText,
          mensaje:
            `Se reenvió el correo de Firme${data.signee_email ? ` a ${data.signee_email}` : ''}. ` +
            `El enlace anterior dejó de funcionar y se reactivan los ${days} días de plazo` +
            `${expiresText ? `: el nuevo enlace vence el ${expiresText}` : ''}. ` +
            'El correo llega de «Firme» (no-reply@mail.firme.cl), asunto «Solicitud de firma de documento»; si no lo ve, que revise spam y Promociones.'
        }
      })
    }
  )

  server.tool(
    'listar_empresas',
    'Lista las empresas (parte Incrementa/contraparte contractual) disponibles para generar contratos. Retorna id, business_name, short_name (nombre comercial) y RUT formateado. Usa el id como companyId al validar o generar contratos.',
    {},
    async () => {
      try {
        const rows = await db('company')
          .select('id', 'business_name', 'short_name', 'rut_body', 'rut_dv')
          .orderBy('business_name', 'asc')
        return jsonToolResult({
          ok: true,
          data: {
            items: rows.map((row) => ({
              id: row.id,
              business_name: row.business_name,
              short_name: row.short_name,
              rut: formatCompanyRut(row)
            }))
          }
        })
      } catch (err) {
        return jsonToolResult({
          ok: false,
          code: 'COMPANY_LIST_FAILED',
          message: 'No se pudo obtener el listado de empresas.'
        })
      }
    }
  )

  const contractParams = {
    companyId: z.string().uuid().describe('UUID de la empresa (parte Incrementa)'),
    supplierId: z.string().uuid().describe('UUID del proveedor contraparte'),
    templateId: z.string().uuid().describe('UUID de la plantilla estándar (ver listar_plantillas)'),
    missingFieldOverrides: z
      .record(z.string())
      .optional()
      .describe('Valores manuales para variables de plantilla que falten en proveedor/empresa'),
    overwrite: z
      .boolean()
      .optional()
      .describe('Si true, reemplaza un borrador duplicado del mismo mes (solo generar_contrato)'),
    clientId: z
      .string()
      .uuid()
      .optional()
      .describe('UUID opcional del cliente (marca); ver listar_clientes')
  }

  server.tool(
    'validar_contrato',
    'Verifica si un contrato puede generarse con los datos actuales. NO genera PDF. Si ok es false y code es MISSING_PLACEHOLDERS, el campo data.missingFields contiene los campos faltantes. Cada campo tiene: key, label, type (text/date/select/number/dynamic_text), options (si select), pairField (si aplica) y source (supplier/client/company/contract). REGLA CRÍTICA según source: si source=\'supplier\' → pide el dato al usuario y llama actualizar_proveedor ANTES de generar (el dato debe quedar en la BD); si source=\'client\' → pide el dato y llama actualizar_cliente ANTES de generar; si source=\'company\' → informa al usuario que debe completar los datos de la empresa en el sistema; si source=\'contract\' → pide el dato y pásalo en missingFieldOverrides. Para type=\'select\': si hay MÁS DE UNA opción, queda PROHIBIDO elegir por cuenta propia. Muestra las opciones numeradas y espera respuesta explícita del usuario. Prohibido inferir la elección del contexto de la conversación, aunque el usuario haya mencionado antes un producto, una marca o una campaña. Si la respuesta no coincide EXACTAMENTE con una opción, vuelve a preguntar. Prohibido mapear a la más parecida: "Dryoff" y "DRYOFF" son entradas distintas y el backend las trata como tales. Si el campo tiene una sola opción, puedes usarla sin preguntar. Si una opción tiene propiedad values (objeto), agrega TODOS sus entries a missingFieldOverrides (el par completo) en lugar de solo el key del campo. El campo pairField indica qué variable secundaria se llena junto con la primaria (nunca aparece como campo faltante). Para type=\'number\' pide un entero no negativo; el backend formatea miles y puede auto-generar el par (ej. precio_texto desde precio_numero). Solo llama generar_contrato cuando todos los campos estén resueltos. Para type=\'dynamic_text\' el campo trae instruccion, ejemplos y contexto. Muéstrale a la persona la instrucción, los ejemplos y el contexto, y pídele el texto literal. Está PROHIBIDO redactarlo, completarlo, corregirlo o inferirlo por cuenta propia, aunque la conversación lo sugiera. Si la persona pide ayuda, puedes proponer un texto, pero solo lo usas si la persona lo aprueba de forma explícita. El texto se pasa en missingFieldOverrides tal como quedó aprobado.',
    contractParams,
    async ({ companyId, supplierId, templateId, missingFieldOverrides, clientId }) => {
      const result = await documentBuilderService.generateAndPersist({
        userId: MCP_USER_ID,
        requestedCompanyId: companyId,
        body: {
          supplierId,
          template: { kind: 'standard', id: templateId },
          missingFieldOverrides,
          clientId,
          dryRun: true
        }
      })
      return jsonToolResult(mapServiceResult(result))
    }
  )

  server.tool(
    'generar_contrato',
    'Genera el PDF del contrato y lo persiste como borrador en el almacenamiento de documentos y en la base de datos. La respuesta trae signature_flow por documento: «firme» (se envía al firmante con firmar_contrato_electronico), «interna» o «bloqueada». Requiere companyId, supplierId y templateId. Usa validar_contrato antes si no estás seguro de que los datos están completos. REQUISITO PREVIO: antes de llamar a esta tool, lista al usuario TODOS los valores que se van a usar (los de missingFieldOverrides) y espera confirmación explícita. Es la última oportunidad de detectar un valor equivocado antes de que quede impreso en un PDF con efectos legales. Prohibido elegir por cuenta propia un type=\'select\' con más de una opción: el valor debe coincidir EXACTAMENTE con una option.',
    contractParams,
    async ({ companyId, supplierId, templateId, missingFieldOverrides, overwrite, clientId }) => {
      const result = await documentBuilderService.generateAndPersist({
        userId: MCP_USER_ID,
        requestedCompanyId: companyId,
        body: {
          supplierId,
          template: { kind: 'standard', id: templateId },
          missingFieldOverrides,
          overwrite,
          clientId
        }
      })
      const documents = result?.data?.documents
      if (result?.ok === true && Array.isArray(documents)) {
        const withFlow = await Promise.all(
          documents.map(async (doc) => {
            const flow = await resolveSignatureFlow(firmeSigningService, doc?.id)
            return flow ? { ...doc, signature_flow: flow } : doc
          })
        )
        return jsonToolResult(mapServiceResult({ ...result, data: { ...result.data, documents: withFlow } }))
      }
      return jsonToolResult(mapServiceResult(result))
    }
  )

  const SIGNED_URL_EXPIRES_MINUTES = 60

  server.tool(
    'obtener_url_contrato',
    'Genera una URL temporal firmada para abrir el PDF de un borrador de contrato en el navegador. Úsala inmediatamente después de generar_contrato si el usuario quiere ver el PDF, o cuando el usuario pregunte por un contrato ya generado. Requiere documentId (UUID del borrador retornado por generar_contrato en data.documents[0].id). La URL es válida por 60 minutos.',
    {
      documentId: z
        .string()
        .uuid()
        .describe('UUID del borrador (draft_document) retornado por generar_contrato')
    },
    async ({ documentId }) => {
      try {
        const row = await db('draft_document')
          .select('id', 'file_name', 'gcs_path')
          .where({ id: documentId })
          .first()

        if (!row) {
          return jsonToolResult({
            ok: false,
            code: 'NOT_FOUND',
            message: 'Borrador no encontrado.'
          })
        }

        if (!row.gcs_path || String(row.gcs_path).trim() === '') {
          return jsonToolResult({
            ok: false,
            code: 'GCS_PATH_MISSING',
            message: 'El borrador no tiene archivo asociado en almacenamiento.'
          })
        }

        const expiresInMinutes = SIGNED_URL_EXPIRES_MINUTES
        const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000).toISOString()

        let signedUrl
        try {
          signedUrl = await storageService.getSignedUrl({
            gcsPath: row.gcs_path,
            expiresInMinutes
          })
        } catch {
          return jsonToolResult({
            ok: false,
            code: 'SIGNED_URL_FAILED',
            message: 'No se pudo generar la URL de acceso al PDF.'
          })
        }

        return jsonToolResult({
          ok: true,
          data: {
            documentId: row.id,
            file_name: row.file_name,
            signedUrl,
            expiresInMinutes,
            expiresAt
          }
        })
      } catch {
        return jsonToolResult({
          ok: false,
          code: 'SIGNED_URL_FAILED',
          message: 'No se pudo generar la URL de acceso al PDF.'
        })
      }
    }
  )
}
