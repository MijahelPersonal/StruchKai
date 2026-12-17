const operation = (summary: string, extra: Record<string, unknown> = {}) => ({
  summary,
  tags: ['Administración'],
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: 'Estado persistente central' },
    400: { description: 'Contrato inválido' },
    401: { description: 'Sesión inválida' },
    403: {
      description:
        'Administrador de StruchKai requerido o proveedor sin autorización/configuración',
    },
    409: { description: 'Versión de configuración obsoleta' },
  },
  ...extra,
});
export const administrationPaths = {
  '/v1/admin/providers': {
    get: operation('Listar controles y versiones de proveedores'),
  },
  '/v1/admin/providers/{id}': {
    patch: operation(
      'Habilitar o deshabilitar un adaptador configurado; no concede autorización externa',
      {
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['expectedVersion'],
                anyOf: [{ required: ['enabled'] }, { required: ['priority'] }],
                properties: {
                  enabled: { type: 'boolean' },
                  priority: { type: 'integer', minimum: 0, maximum: 1000 },
                  expectedVersion: {
                    type: 'integer',
                    minimum: 0,
                    maximum: 2147483646,
                  },
                },
              },
              example: { enabled: false, expectedVersion: 0 },
            },
          },
        },
      },
    ),
  },
  '/v1/admin/operations': {
    get: operation(
      'Consultar colas y cooldowns; workerLiveness no infiere un heartbeat',
    ),
  },
  '/health/ready': {
    get: {
      summary:
        'Disponibilidad PostgreSQL y columnas requeridas por esquema 0008',
      responses: {
        200: { description: 'Listo' },
        503: {
          description: 'Base no configurada, inaccesible o esquema pendiente',
        },
      },
    },
  },
};
