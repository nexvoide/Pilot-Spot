import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleApiRequest } from '../server/http';

type Asset = { data: string; type: string };
export function createHandler(assets: Record<string, Asset>) {
  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/api/')) {
        const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer();
        const input = Readable.from(body ? [Buffer.from(body)] : []);
        Object.assign(input, { method: request.method, url: url.pathname + url.search, headers: Object.fromEntries(request.headers.entries()), socket: { remoteAddress: '127.0.0.1' } });
        const headers = new Headers(); let status = 200; let payload = '';
        const response = {
          setHeader(name: string, value: string | string[]) { if (Array.isArray(value)) value.forEach((v) => headers.append(name, v)); else headers.set(name, String(value)); },
          writeHead(code: number) { status = code; },
          end(value: string) { payload = value; },
        };
        await handleApiRequest(input as IncomingMessage, response as unknown as ServerResponse, { publicAccess: true });
        return new Response(payload, { status, headers });
      }
      let name: string;
      try { name = decodeURIComponent(url.pathname); } catch { return new Response('Invalid path', { status: 400 }); }
      const asset = assets[name] ?? (pathHasExtension(name) ? null : assets['/index.html']);
      if (!asset) return new Response('Not found', { status: 404 });
      const bytes = Uint8Array.from(atob(asset.data), (c) => c.charCodeAt(0));
      return new Response(request.method === 'HEAD' ? null : bytes, { headers: { 'Content-Type': asset.type, 'Cache-Control': name.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' } });
    },
  };
}
function pathHasExtension(pathname: string) { return /\/[^/]+\.[a-zA-Z0-9]+$/.test(pathname); }
