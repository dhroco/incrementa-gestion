/**
 * Evita que dos proveedores compartan correo sin que alguien lo decida a propósito.
 *
 * El correo del proveedor es donde Firme manda el enlace de firma: uno repetido puede mandar un
 * contrato a otra persona. Si el correo ya es de otro proveedor, se responde 409 EMAIL_IN_USE con
 * el nombre del dueño. Solo se salta con `allow_shared_email: true` (por ejemplo, una persona que
 * también es representante de una empresa), y quien lo manda tiene que haberlo confirmado.
 *
 * Usa `service.findEmailOwner`; si el servicio no lo trae, no valida (no rompe a quien lo simule).
 */
async function checkSharedEmail({ service, payload, excludeId = null }) {
  if (typeof service?.findEmailOwner !== 'function') return null
  const email = payload?.email
  if (typeof email !== 'string' || email.trim() === '') return null
  if (payload?.allow_shared_email === true) return null
  const owner = await service.findEmailOwner(email, { excludeId })
  if (!owner) return null
  return {
    ok: false,
    status: 409,
    code: 'EMAIL_IN_USE',
    message: `Este correo ya pertenece a ${owner.name}. Revisa que no sea un error de copia.`,
    data: { owner: { id: owner.id, name: owner.name } }
  }
}

module.exports = { checkSharedEmail }
