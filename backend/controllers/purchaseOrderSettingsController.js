const { sendOk, sendError } = require('../http/responses')

function createPurchaseOrderSettingsController({
  lookup,
  settings,
  getUserProfileIdByUserId
} = {}) {
  async function requireActorUserProfileId(req, res) {
    const userId = req.auth?.userId
    if (!userId) {
      sendError(res, {
        status: 401,
        code: 'AUTH_MISSING_TOKEN',
        message: 'No autorizado. Falta token de acceso.'
      })
      return null
    }
    if (!getUserProfileIdByUserId) return userId
    const userProfileId = await getUserProfileIdByUserId(userId)
    if (!userProfileId) {
      sendError(res, {
        status: 403,
        code: 'PROFILE_NOT_ASSIGNED',
        message: 'No tiene un perfil interno asignado. Contacte al administrador del sistema.'
      })
      return null
    }
    return userProfileId
  }

  function respond(res, result) {
    if (!result.ok) {
      return sendError(res, {
        status: result.status ?? 500,
        code: result.code ?? 'UNEXPECTED_ERROR',
        message: result.message ?? 'Ocurrió un error inesperado.'
      })
    }
    return sendOk(res, result.data)
  }

  return {
    listCompanies: async (req, res) => {
      const result = await lookup.listCompanies()
      return respond(res, result)
    },

    listProducts: async (req, res) => {
      const result = await lookup.listProducts({
        odooCompanyId: req.query?.odooCompanyId,
        search: req.query?.search
      })
      return respond(res, result)
    },

    listPurchaseTaxes: async (req, res) => {
      const result = await lookup.listPurchaseTaxes({
        odooCompanyId: req.query?.odooCompanyId
      })
      return respond(res, result)
    },

    listMailTemplates: async (req, res) => {
      const result = await lookup.listMailTemplates()
      return respond(res, result)
    },

    getSettings: async (req, res) => {
      const result = await settings.getSettings()
      return respond(res, result)
    },

    putCompanySetting: async (req, res) => {
      const actorUserProfileId = await requireActorUserProfileId(req, res)
      if (actorUserProfileId == null) return
      const result = await settings.saveCompanySetting(
        req.params.companyId,
        req.body,
        actorUserProfileId
      )
      return respond(res, result)
    },

    putTemplateRule: async (req, res) => {
      const actorUserProfileId = await requireActorUserProfileId(req, res)
      if (actorUserProfileId == null) return
      const result = await settings.saveTemplateRule(
        req.params.templateId,
        req.body,
        actorUserProfileId
      )
      return respond(res, result)
    },

    deleteTemplateRule: async (req, res) => {
      const result = await settings.deleteTemplateRule(req.params.templateId)
      return respond(res, result)
    }
  }
}

module.exports = { createPurchaseOrderSettingsController }
