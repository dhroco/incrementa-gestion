const { sendOk, sendError } = require('../http/responses')

function createOdooConnectionController({ service, getUserProfileIdByUserId } = {}) {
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
    getConnection: async (req, res) => {
      const result = await service.getConnection()
      return respond(res, result)
    },

    putConnection: async (req, res) => {
      const actorUserProfileId = await requireActorUserProfileId(req, res)
      if (actorUserProfileId == null) return
      const result = await service.saveConnection(req.body, actorUserProfileId)
      return respond(res, result)
    },

    postTest: async (req, res) => {
      const actorUserProfileId = await requireActorUserProfileId(req, res)
      if (actorUserProfileId == null) return
      const result = await service.testConnection(actorUserProfileId)
      return respond(res, result)
    },

    putActive: async (req, res) => {
      const actorUserProfileId = await requireActorUserProfileId(req, res)
      if (actorUserProfileId == null) return
      const result = await service.setActive(req.body?.active, actorUserProfileId)
      return respond(res, result)
    }
  }
}

module.exports = { createOdooConnectionController }
