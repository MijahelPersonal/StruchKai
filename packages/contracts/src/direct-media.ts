export interface DirectSubtitle {
  language: string;
  url: string;
}

export interface DirectMediaSource {
  id: string;
  provider: string;
  server: string;
  format: 'mp4';
  url: string;
  language: string | null;
  height: number | null;
  subtitles: DirectSubtitle[];
  attribution: string;
  licenseUrl: string;
}

function permittedUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 512) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash
      ? url
      : null;
  } catch {
    return null;
  }
}

export function isMorevnaMediaUrl(value: unknown): value is string {
  const url = permittedUrl(value);
  return Boolean(
    url &&
    /^(?:dn|ia)\d{5,8}\.us\.archive\.org$/.test(url.hostname) &&
    /^\/\d{1,3}\/items\/morevna-ep[1-9]\d{0,3}\/[a-z0-9._-]+\.mp4$/i.test(
      url.pathname,
    ),
  );
}

export function isMorevnaSubtitleUrl(value: unknown): value is string {
  const url = permittedUrl(value);
  return Boolean(
    url &&
    url.hostname === 'raw.githubusercontent.com' &&
    /^\/morevnaproject-org\/subtitles-translation\/master\/output\/morevna-ep([1-9]\d{0,3})\/morevna-ep\1-[a-z]{3}\.srt$/.test(
      url.pathname,
    ),
  );
}

export function isMorevnaLicenseUrl(value: unknown): value is string {
  const url = permittedUrl(value);
  return Boolean(
    url &&
    url.hostname === 'creativecommons.org' &&
    /^\/licenses\/by-sa\/(?:3\.0|4\.0)\/$/.test(url.pathname),
  );
}

export function parseDirectMediaSources(input: unknown): DirectMediaSource[] {
  if (!Array.isArray(input) || input.length > 24)
    throw new Error('Fuentes inválidas');
  const seen = new Set<string>();
  return input.map((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      throw new Error('Fuente inválida');
    const source = item as Partial<DirectMediaSource>;
    if (
      typeof source.id !== 'string' ||
      !/^morevna-[0-9a-f]{16}$/.test(source.id) ||
      seen.has(source.id) ||
      source.provider !== 'morevna' ||
      source.format !== 'mp4' ||
      !isMorevnaMediaUrl(source.url) ||
      !isMorevnaLicenseUrl(source.licenseUrl) ||
      typeof source.attribution !== 'string' ||
      source.attribution.length > 150 ||
      typeof source.server !== 'string' ||
      source.server.length > 120 ||
      !(
        source.language === null ||
        (typeof source.language === 'string' &&
          /^[a-z]{2}$/.test(source.language))
      ) ||
      !(
        source.height === null ||
        (Number.isInteger(source.height) &&
          Number(source.height) > 0 &&
          Number(source.height) <= 4320)
      ) ||
      !Array.isArray(source.subtitles) ||
      source.subtitles.length > 16 ||
      !source.subtitles.every(
        (track) =>
          track &&
          typeof track.language === 'string' &&
          /^[a-z]{2}$/.test(track.language) &&
          isMorevnaSubtitleUrl(track.url),
      )
    )
      throw new Error('Fuente directa inválida');
    seen.add(source.id);
    return {
      id: source.id,
      provider: source.provider,
      server: source.server,
      format: source.format,
      url: source.url,
      language: source.language,
      height: source.height ?? null,
      subtitles: source.subtitles.map((track) => ({
        language: track.language,
        url: track.url,
      })),
      attribution: source.attribution,
      licenseUrl: source.licenseUrl,
    };
  });
}
