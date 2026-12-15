const id = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const operation = (summary: string, extra: Record<string, unknown> = {}) => ({
  summary,
  tags: ['Bot de episodios'],
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: 'Resultado del perfil autenticado' },
    401: { description: 'Inicia sesión' },
    404: { description: 'Recurso no encontrado para este perfil' },
    409: { description: 'Capacidad de seguimiento alcanzada' },
  },
  ...extra,
});
export const automationPaths = {
  '/v1/automation/subscriptions': {
    get: operation('Seguimientos del perfil; baseline, próximo ciclo y error'),
    post: operation('Seguir anime Kitsu explícitamente', {
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['provider', 'externalId'],
              properties: {
                provider: { type: 'string', enum: ['kitsu'] },
                externalId: { type: 'string', pattern: '^[1-9][0-9]{0,9}$' },
              },
            },
            example: { provider: 'kitsu', externalId: '1' },
          },
        },
      },
    }),
  },
  '/v1/automation/subscriptions/{id}': {
    delete: operation('Dejar de seguir sin borrar catálogo', {
      parameters: [id],
    }),
  },
  '/v1/automation/notifications': {
    get: operation('Avisos internos del perfil, sin derechos de reproducción', {
      parameters: [
        {
          name: 'page',
          in: 'query',
          schema: { type: 'integer', minimum: 1, maximum: 1000, default: 1 },
        },
      ],
    }),
  },
  '/v1/automation/notifications/{id}/read': {
    patch: operation('Marcar aviso propio como leído', { parameters: [id] }),
  },
};
