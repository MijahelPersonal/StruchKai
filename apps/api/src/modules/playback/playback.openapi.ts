const uuid = { type: 'string', format: 'uuid' };
const progress = {
  type: 'object',
  additionalProperties: false,
  required: [
    'episodeId',
    'eventId',
    'positionSeconds',
    'durationSeconds',
    'completed',
  ],
  properties: {
    episodeId: uuid,
    eventId: uuid,
    positionSeconds: { type: 'number', minimum: 0 },
    durationSeconds: {
      type: 'number',
      minimum: 0,
      exclusiveMinimum: true,
      maximum: 86400,
    },
    completed: { type: 'boolean' },
  },
};
const preferences = {
  type: 'object',
  additionalProperties: false,
  required: ['volume', 'muted', 'speed', 'subtitleLanguage', 'autoplayNext'],
  properties: {
    volume: { type: 'number', minimum: 0, maximum: 1 },
    muted: { type: 'boolean' },
    speed: { type: 'number', enum: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] },
    subtitleLanguage: {
      type: 'string',
      nullable: true,
      pattern: '^[a-z]{2}(-[a-z]{2})?$',
    },
    autoplayNext: { type: 'boolean' },
  },
};
const parameter = (name: string, schema: unknown) => ({
  name,
  in: 'path',
  required: true,
  schema,
});
const body = (schema: unknown) => ({
  required: true,
  content: { 'application/json': { schema } },
});
const operation = (summary: string, extra: Record<string, unknown> = {}) => ({
  summary,
  tags: ['Reproducción'],
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      description:
        'Resultado del perfil autenticado; JSON null para progreso/preferencias inexistentes',
    },
    400: { description: 'Parámetros inválidos' },
    401: { description: 'Sesión inválida' },
    403: { description: 'Acceso no permitido' },
    404: { description: 'Episodio o ficha no encontrados' },
    500: { description: 'Error interno con requestId' },
  },
  ...extra,
});
export const playbackPaths = {
  '/v1/playback/sources/{id}': {
    get: operation(
      'Resolver variantes directas autorizadas del episodio canónico',
      {
        parameters: [
          parameter('id', uuid),
          {
            name: 'refresh',
            in: 'query',
            schema: { type: 'string', enum: ['true'] },
          },
        ],
        responses: {
          200: {
            description:
              'DirectMediaSource[] con archivo MP4, servidor, idioma, resolución, licencia y subtítulos. Lista vacía si el episodio carece de una fuente autorizada.',
          },
          401: { description: 'Sesión inválida' },
          403: { description: 'Acceso no permitido' },
          503: { description: 'Fuente temporalmente no disponible' },
        },
      },
    ),
  },
  '/v1/playback/progress/{id}': {
    get: operation('Consultar progreso del perfil activo', {
      parameters: [parameter('id', uuid)],
    }),
  },
  '/v1/playback/progress': {
    put: operation(
      'Guardar evento idempotente; el perfil se obtiene del bearer',
      { requestBody: body(progress) },
    ),
  },
  '/v1/playback/history': {
    get: operation(
      'Últimos 100 episodios del perfil con título, número y progreso',
    ),
  },
  '/v1/playback/preferences': {
    get: operation('Consultar preferencias del perfil'),
    put: operation(
      'Guardar preferencias sin reemplazar otras preferencias del perfil',
      { requestBody: body(preferences) },
    ),
  },
  '/v1/playback/episodes/{slug}': {
    get: operation(
      'Resolver slug de episodio a UUID canónico; no concede reproducción',
      {
        parameters: [
          parameter('slug', {
            type: 'string',
            maxLength: 80,
            pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
          }),
        ],
      },
    ),
  },
  '/v1/playback/titles/{slug}': {
    get: operation('Resolver ficha persistida a proveedor e ID externo', {
      parameters: [
        parameter('slug', {
          type: 'string',
          maxLength: 80,
          pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
        }),
      ],
    }),
  },
};
