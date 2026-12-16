const profile = {
  name: 'X-StruchKai-Profile',
  in: 'header',
  required: false,
  schema: { type: 'string', format: 'uuid' },
  description:
    'Perfil propio; omitir usa el perfil predeterminado. Nunca concede autorización.',
};
const version = { type: 'integer', minimum: 0, maximum: 2147483646 };
const param = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const operation = (summary: string, extra: Record<string, unknown> = {}) => ({
  summary,
  tags: ['Sincronización'],
  security: [{ bearerAuth: [] }],
  parameters: [profile],
  responses: {
    200: {
      description:
        'Snapshot {version,value} o recibo {saved,version,replayed}; versión cero si no existe estado',
    },
    400: { description: 'Contrato inválido' },
    401: { description: 'Sesión inválida o vencida' },
    403: { description: 'Perfil ajeno' },
    404: { description: 'Recurso no encontrado' },
    409: {
      description:
        'Versión obsoleta o eventId reutilizado con otros datos; consultar y decidir antes de reintentar',
    },
  },
  ...extra,
});
const body = (properties: Record<string, unknown>) => ({
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: Object.keys(properties),
        properties,
      },
    },
  },
});
const uuid = { type: 'string', format: 'uuid' };
export const syncPaths = {
  '/v1/sync/watch/{id}': {
    get: operation(
      'Leer progreso multimedia central sin consultar al proveedor',
      { parameters: [profile, param] },
    ),
  },
  '/v1/sync/watch': {
    put: operation(
      'Guardar progreso con compare-and-swap y evento idempotente',
      {
        requestBody: body({
          episodeId: uuid,
          eventId: uuid,
          expectedVersion: version,
          positionSeconds: { type: 'number', minimum: 0 },
          durationSeconds: {
            type: 'number',
            minimum: 0,
            exclusiveMinimum: true,
            maximum: 86400,
          },
          completed: { type: 'boolean' },
        }),
      },
    ),
  },
  '/v1/sync/reading/{id}': {
    get: operation(
      'Leer página central por UUID externo MangaDex sin descargar imágenes',
      { parameters: [profile, param] },
    ),
  },
  '/v1/sync/reading': {
    put: operation('Guardar página y capítulo exacto con compare-and-swap', {
      requestBody: body({
        chapterId: uuid,
        eventId: uuid,
        expectedVersion: version,
        page: { type: 'integer', minimum: 0, maximum: 499 },
      }),
    }),
  },
  '/v1/sync/preferences': {
    get: operation('Snapshot de preferencias multimedia'),
    put: operation('Modificar preferencias si coincide su versión', {
      requestBody: body({
        expectedVersion: version,
        value: {
          type: 'object',
          description:
            'PlayerPreferences: volume, muted, speed, subtitleLanguage y autoplayNext',
        },
      }),
    }),
  },
  '/v1/profiles': {
    get: operation('Listar únicamente perfiles de la cuenta autenticada'),
    post: operation('Crear perfil propio, máximo diez; no admite roles', {
      requestBody: body({
        displayName: { type: 'string', minLength: 1, maxLength: 80 },
      }),
      responses: {
        201: { description: 'Perfil creado' },
        400: { description: 'Nombre inválido' },
        401: { description: 'Inicia sesión' },
        409: { description: 'Límite alcanzado' },
      },
    }),
  },
  '/v1/profiles/{id}': {
    patch: operation('Renombrar perfil propio; no asigna permisos', {
      parameters: [param],
      requestBody: body({
        displayName: { type: 'string', minLength: 1, maxLength: 80 },
      }),
    }),
  },
  '/v1/reader/history': {
    get: operation(
      'Continuar leyendo e historial por perfil, capítulo exacto y fecha actualizada',
    ),
  },
  '/v1/reader/chapters/{id}': {
    get: operation('Capítulo MangaDex, créditos, página y versión', {
      parameters: [profile, param],
    }),
  },
  '/v1/reader/chapters/{id}/pages/{page}': {
    get: operation(
      'Imagen validada de una página; bearer nunca se envía al CDN',
      {
        parameters: [
          profile,
          param,
          {
            name: 'page',
            in: 'path',
            required: true,
            schema: { type: 'integer', minimum: 0, maximum: 499 },
          },
        ],
      },
    ),
  },
};
