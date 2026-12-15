import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProgress, parsePlayerPreferences } from '@struchkai/contracts';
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
