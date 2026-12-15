export interface LocalEpisode {
  id: string;
  name: string;
  url: string;
  format: 'mp4' | 'webm' | 'hls';
}
export function openMediaFiles(files: File[]) {
  if (files.length > 500) throw new Error('Máximo 500 archivos por sesión');
  const urls: string[] = [],
    map = new Map<string, string>();
  const revoke = () => urls.forEach((url) => URL.revokeObjectURL(url));
  try {
    for (const file of files) {
      if (map.has(file.name)) throw new Error('Nombres de archivo duplicados');
      if (!/\.(mp4|webm|m3u8|ts|m4s|aac|mp3)$/i.test(file.name)) continue;
      const url = URL.createObjectURL(file);
      urls.push(url);
      map.set(file.name, url);
    }
    const episodes: LocalEpisode[] = files
      .filter((file) => /\.(mp4|webm)$/i.test(file.name))
      .map((file) => ({
        id: file.name,
        name: file.name,
        url: map.get(file.name)!,
        format: /\.mp4$/i.test(file.name) ? 'mp4' : 'webm',
      }));
    return { episodes, urls, map, revoke };
  } catch (error) {
    revoke();
    throw error;
  }
}
export async function localHls(
  files: File[],
  map: Map<string, string>,
  urls: string[],
) {
  const playlists = files.filter((file) => /\.m3u8$/i.test(file.name));
  const pending = new Set(playlists.map((f) => f.name));
  // Leaf manifests are rewritten first, then masters. No URL from a manifest reaches the network.
  for (let pass = 0; pass < playlists.length; pass++)
    for (const file of playlists) {
      if (!pending.has(file.name)) continue;
      if (file.size > 1024 * 1024) throw new Error('Manifest demasiado grande');
      const original = await file.text();
      if (
        !original.trimStart().startsWith('#EXTM3U') ||
        /#EXT-X-(KEY|SESSION-KEY)/.test(original)
      )
        throw new Error('HLS cifrado o manifest inválido');
      const refs = [
        ...original.matchAll(/URI="([^"]+)"|^([^#\s][^\r\n]*)$/gm),
      ].map((match) => (match[1] ?? match[2]).trim());
      if (refs.some((ref) => /[\\/:?#]/.test(ref) || ref === '..'))
        throw new Error(
          'HLS solo admite archivos locales del mismo directorio',
        );
      if (refs.some((ref) => pending.has(ref))) continue;
      if (refs.some((ref) => !map.has(ref)))
        throw new Error('Faltan segmentos HLS seleccionados');
      const manifest = original.replace(
        /URI="([^"]+)"|^([^#\s][^\r\n]*)$/gm,
        (_match, uri: string | undefined, line: string | undefined) =>
          uri ? 'URI="' + map.get(uri) + '"' : map.get(line!.trim())!,
      );
      const blob = URL.createObjectURL(
        new Blob([manifest], { type: 'application/vnd.apple.mpegurl' }),
      );
      urls.push(blob);
      map.set(file.name, blob);
      pending.delete(file.name);
    }
  if (pending.size) throw new Error('Referencias cíclicas HLS');
  return playlists.map((file) => ({
    id: file.name,
    name: file.name,
    url: map.get(file.name)!,
    format: 'hls' as const,
  }));
}
