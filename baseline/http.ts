import { request as httpsRequest } from 'node:https';
import type { HttpFetch, HttpRequest, HttpResponse } from '../src/model';

const allowedHosts = new Set(['api.cloudflare.com', 'api.groq.com']);

/** Validates that an outbound baseline URL targets only the two free model providers over HTTPS. */
export const assertAllowedProviderUrl = (rawUrl: string): URL => {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname)) {
    throw new Error(`Disallowed baseline host: ${parsed.hostname}`);
  }
  return parsed;
};

/** Node `node:https` adapter satisfying `ModelIo['fetch']` without referencing global `fetch`. */
export const nodeHttpsTransport: HttpFetch = (
  rawUrl: string,
  req: HttpRequest,
): Promise<HttpResponse> =>
  new Promise((resolve, reject) => {
    const parsed = assertAllowedProviderUrl(rawUrl);
    const outgoing = httpsRequest(
      parsed,
      {
        method: req.method,
        headers: req.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        });
        res.on('end', () => {
          const textBody = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode ?? 0;
          const headers = {
            get: (name: string): string | null => {
              const found = res.headers[name.toLowerCase()];
              if (found === undefined) return null;
              return Array.isArray(found) ? found.join(', ') : found;
            },
          };
          resolve({
            status,
            headers,
            text: () => Promise.resolve(textBody),
          });
        });
        res.on('error', reject);
      },
    );
    outgoing.on('error', reject);
    outgoing.write(req.body);
    outgoing.end();
  });
