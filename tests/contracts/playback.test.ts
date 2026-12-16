import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseProgress,
  parsePlayerPreferences,
  parseMediaWindowRequest,
} from '@struchkai/contracts';
import { subtitleToVtt } from '../../packages/playback/src/subtitles.ts';
test('Progreso valida eventos, duración, posición y preferencias sin aceptar HTML en subtítulos', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(
    parseProgress({
      episodeId: id,
      eventId: id,
      positionSeconds: 4.8,
      durationSeconds: 10,
      completed: false,
    }).positionSeconds,
    4,
  );
  assert.throws(() =>
    parseProgress({
      episodeId: id,
      eventId: id,
      positionSeconds: Infinity,
      durationSeconds: 10,
      completed: false,
    }),
  );
  assert.throws(() => parsePlayerPreferences({ volume: 2 }));
  const vtt = subtitleToVtt('1\n00:00:00,000 --> 00:00:01,000\n<b>Texto</b>');
  assert.match(vtt, /WEBVTT/);
  assert.equal(vtt.includes('<b>'), false);
  assert.throws(() => subtitleToVtt('invalid'));
});

test('Ventanas privadas rechazan URLs, rutas, identidades arbitrarias y campos desconocidos', () => {
  assert.equal(
    parseMediaWindowRequest({ kind: 'player', title: ' Anime ' }).title,
    'Anime',
  );
  for (const input of [
    { kind: 'admin', title: 'A' },
    { kind: { toString: () => 'player' }, title: 'A' },
    { kind: 'player', title: 'A', url: 'https://example.org/video.mp4' },
    { kind: 'reader', title: 'A', profileId: 'another' },
    { kind: 'player', title: 'A', episodeId: 'not-a-uuid' },
    { kind: 'player', title: 'A', number: NaN },
    { kind: 'player', title: 'A', language: '../../x' },
  ])
    assert.throws(() => parseMediaWindowRequest(input));
});

test('Versiones y lectura compartida validan sincronización sin campos de autorización', async () => {
  const { parseVersion, parseReadingProgress } =
    await import('@struchkai/contracts');
  assert.equal(parseVersion(0), 0);
  for (const v of [-1, 1.2, '1', Infinity])
    assert.throws(() => parseVersion(v));
  assert.throws(() =>
    parseReadingProgress(
      { chapterId: '11111111-1111-4111-8111-111111111111', page: 0 },
      true,
    ),
  );
  assert.throws(() =>
    parseReadingProgress({
      chapterId: '11111111-1111-4111-8111-111111111111',
      page: 0,
      profileId: 'forged',
    }),
  );
});
