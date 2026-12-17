import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import type { Session, WebContents } from 'electron';
import {
  isMorevnaMediaUrl,
  isMorevnaSubtitleUrl,
  parseDirectMediaSources,
} from '@struchkai/contracts';
import { publicAddress } from '@struchkai/providers';
import { subtitleToVtt } from '@struchkai/playback';

type Resource = { url: string; kind: 'mp4' | 'subtitle'; lease: Lease };
type Lease = { controller: AbortController; expiresAt: number; active: number };

async function openPublicFile(
  url: URL,
  signal: AbortSignal,
  range?: string,
): Promise<IncomingMessage> {
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  signal.throwIfAborted();
  if (
    !addresses.length ||
    addresses.some((address) => !publicAddress(address.address))
  )
    throw new Error('Destino de medios inválido');
  const address = addresses[0];
  return new Promise((resolve, reject) => {
    const request = httpsRequest(
      url,
      {
        family: address.family,
        lookup: (_host, _options, done) =>
          done(null, address.address, address.family),
        signal,
        headers: {
          'User-Agent':
            'StruchKai/0.1 (+https://github.com/MijahelPersonal/StruchKai)',
          ...(range ? { Range: range } : {}),
        },
      },
      resolve,
    );
    request.setTimeout(15000, () =>
      request.destroy(new Error('La fuente dejó de responder')),
    );
    request.on('error', reject);
    request.end();
  });
}

export class RemoteMedia {
  private readonly resources = new Map<string, Resource>();
  private readonly leases = new Map<number, Lease>();
  private readonly observed = new WeakSet<WebContents>();

  constructor(session: Session) {
    session.protocol.handle('struchkai-media', (request) =>
      this.serve(request),
    );
  }

  revoke(ownerId: number) {
    const lease = this.leases.get(ownerId);
    if (!lease) return;
    lease.controller.abort();
    this.leases.delete(ownerId);
    for (const [id, resource] of this.resources)
      if (resource.lease === lease) this.resources.delete(id);
  }

  attach(owner: WebContents, payload: unknown) {
    const sources = parseDirectMediaSources(payload);
    if (owner.isDestroyed()) return [];
    const ownerId = owner.id;
    this.revoke(ownerId);
    if (!sources.length) return [];
    if (!this.observed.has(owner)) {
      this.observed.add(owner);
      owner.on('did-navigate', () => this.revoke(ownerId));
      owner.once('destroyed', () => this.revoke(ownerId));
    }
    const lease = {
      controller: new AbortController(),
      expiresAt: Date.now() + 4 * 3600000,
      active: 0,
    };
    this.leases.set(ownerId, lease);
    const destinations = new Map<string, string>();
    const local = (url: string, kind: Resource['kind']) => {
      const existing = destinations.get(url);
      if (existing) return existing;
      const id = randomUUID();
      this.resources.set(id, { url, kind, lease });
      const localUrl = `struchkai-media://catalog/${id}`;
      destinations.set(url, localUrl);
      return localUrl;
    };
    return sources.map((source) => ({
      ...source,
      url: local(source.url, 'mp4'),
      subtitles: source.subtitles.map((track) => ({
        language: track.language,
        url: local(track.url, 'subtitle'),
      })),
    }));
  }

  private async serve(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const resource =
      url.hostname === 'catalog' && !url.search && !url.hash
        ? this.resources.get(url.pathname.slice(1))
        : undefined;
    if (!resource || request.method !== 'GET')
      return new Response(null, { status: 404 });
    const { lease, kind } = resource;
    if (lease.controller.signal.aborted || Date.now() >= lease.expiresAt)
      return new Response(null, { status: 410 });
    if (lease.active >= 4) return new Response(null, { status: 429 });
    const range = request.headers.get('range') ?? undefined;
    if (
      range &&
      (!/^bytes=(?:\d{1,12}-\d{0,12}|-\d{1,12})$/.test(range) || kind !== 'mp4')
    )
      return new Response(null, { status: 416 });
    if (
      !(kind === 'mp4'
        ? isMorevnaMediaUrl(resource.url)
        : isMorevnaSubtitleUrl(resource.url))
    )
      return new Response(null, { status: 403 });
    lease.active++;
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        lease.active--;
      }
    };
    try {
      const signal = AbortSignal.any([request.signal, lease.controller.signal]);
      const upstream = await openPublicFile(
        new URL(resource.url),
        signal,
        range,
      );
      upstream.once('close', release);
      upstream.on('error', release);
      const headers = new Headers({
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
      });
      if (kind === 'subtitle' && upstream.statusCode === 200) {
        const chunks: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of upstream) {
          const part = Buffer.from(chunk as Uint8Array);
          bytes += part.length;
          if (bytes > 262144) {
            upstream.destroy();
            throw new Error('Subtítulo demasiado grande');
          }
          chunks.push(part);
        }
        headers.set('Content-Type', 'text/vtt; charset=utf-8');
        return new Response(
          subtitleToVtt(Buffer.concat(chunks).toString('utf8')),
          { headers },
        );
      }
      if (
        kind !== 'mp4' ||
        ![200, 206].includes(upstream.statusCode ?? 0) ||
        upstream.headers['content-type']?.split(';')[0] !== 'video/mp4' ||
        (range && upstream.statusCode !== 206)
      ) {
        upstream.destroy();
        return new Response(null, {
          status: upstream.statusCode === 416 ? 416 : 502,
        });
      }
      headers.set('Content-Type', 'video/mp4');
      for (const name of ['content-length', 'content-range', 'accept-ranges']) {
        const value = upstream.headers[name];
        if (typeof value === 'string') headers.set(name, value);
      }
      return new Response(
        Readable.toWeb(upstream) as ReadableStream<Uint8Array>,
        { status: upstream.statusCode, headers },
      );
    } catch {
      release();
      return new Response(null, { status: 502 });
    }
  }
}
