import { buildCorsHeaders, RequestHeaderLookup } from './payuCore';

export interface NetlifyEvent {
  httpMethod: string;
  path: string;
  headers: Record<string, string | undefined>;
  queryStringParameters: Record<string, string | undefined> | null;
  body: string | null;
  isBase64Encoded?: boolean;
}

export interface NetlifyResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
}

export function createHeaderLookup(
  headers: Record<string, string | undefined> | undefined
): RequestHeaderLookup {
  const normalized = new Map<string, string>();
  if (headers) {
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string') {
        normalized.set(key.toLowerCase(), value);
      }
    }
  }
  return {
    get(name: string): string | undefined {
      return normalized.get(name.toLowerCase());
    },
  };
}

export function jsonResponse(
  statusCode: number,
  payload: unknown,
  headers: RequestHeaderLookup
): NetlifyResponse {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(headers),
    },
    body: JSON.stringify(payload),
  };
}

export function optionsResponse(headers: RequestHeaderLookup): NetlifyResponse {
  return {
    statusCode: 204,
    headers: buildCorsHeaders(headers),
    body: '',
  };
}

export function redirectResponse(locationPath: string): NetlifyResponse {
  // Strictly allow relative root paths only (prevents open redirects)
  const safeLocation =
    locationPath.startsWith('/') && !locationPath.startsWith('//')
      ? locationPath
      : '/?payu_error=invalid_callback';

  return {
    statusCode: 303,
    headers: {
      Location: safeLocation,
      'Cache-Control': 'no-store',
    },
    body: '',
  };
}
