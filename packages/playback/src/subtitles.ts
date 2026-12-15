export function subtitleToVtt(input: string): string {
  if (input.length > 1024 * 1024 || input.includes('\0'))
    throw new Error('Subtítulo inválido o demasiado grande');
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const safe = text.replace(/<[^>]*>/g, '').replace(/-->/g, '-->');
  if (safe.startsWith('WEBVTT')) return safe;
  if (!/\d{2}:\d{2}:\d{2},\d{3}\s+-->/.test(safe))
    throw new Error('Se esperaba WebVTT o SRT');
  return 'WEBVTT\n\n' + safe.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}
