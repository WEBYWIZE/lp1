import {
  createPayuInitiation,
  getCorsHeaders,
  getPayuPublicStatus,
  handlePayuFailureCallback,
  handlePayuSuccessCallback,
  HeaderReader,
  parseRequestPayload,
  verifyPayuTransactionStatus,
} from '../../server/payu';

const MAX_INITIATE_BYTES = 16_384;
const MAX_CALLBACK_BYTES = 65_536;

function toHeaders(req: Request): HeaderReader {
  return {
    get(name: string): string | undefined {
      const value = req.headers.get(name);
      return value === null ? undefined : value;
    },
  };
}

function jsonRes(
  status: number,
  body: unknown,
  headers: HeaderReader
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...getCorsHeaders(headers),
    },
  });
}

function redirectRes(relativePath: string): Response {
  const safePath =
    relativePath.startsWith('/') && !relativePath.startsWith('//')
      ? relativePath
      : '/?payu_error=invalid_callback';
  return new Response(null, {
    status: 303,
    headers: {
      Location: safePath,
      'Cache-Control': 'no-store',
    },
  });
}

function extractSubRoute(pathname: string): string {
  const cleaned = pathname.replace(/\/+$/, '');
  const apiMatch = cleaned.match(/\/api\/payu\/(.+)$/i);
  if (apiMatch) return apiMatch[1];

  const fnMatch = cleaned.match(/\/\.netlify\/functions\/payu\/(.+)$/i);
  if (fnMatch) return fnMatch[1];

  return '';
}

export default async (req: Request): Promise<Response> => {
  const headers = toHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: getCorsHeaders(headers),
    });
  }

  const url = new URL(req.url);
  const subRoute = extractSubRoute(url.pathname);

  if (subRoute === 'config') {
    if (req.method !== 'GET') {
      return jsonRes(405, { error: 'Method not allowed.' }, headers);
    }
    return jsonRes(200, getPayuPublicStatus(), headers);
  }

  if (subRoute === 'initiate') {
    if (req.method !== 'POST') {
      return jsonRes(405, { error: 'Method not allowed.' }, headers);
    }
    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_INITIATE_BYTES) {
      return jsonRes(413, { error: 'Request payload is too large.' }, headers);
    }
    const payload = parseRequestPayload(
      rawBody,
      headers.get('content-type') || 'application/json'
    );
    const result = createPayuInitiation(payload, headers);
    if (!result.ok) {
      return jsonRes(
        result.status,
        result.code
          ? { code: result.code, error: result.error }
          : { error: result.error },
        headers
      );
    }
    return jsonRes(200, result.data, headers);
  }

  if (subRoute === 'callback/success') {
    if (req.method !== 'POST') {
      return redirectRes('/?payu_error=invalid_callback');
    }
    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_CALLBACK_BYTES) {
      return redirectRes('/?payu_error=invalid_callback');
    }
    const payload = parseRequestPayload(
      rawBody,
      headers.get('content-type') || 'application/x-www-form-urlencoded'
    );
    const redirectPath = await handlePayuSuccessCallback(payload);
    return redirectRes(redirectPath);
  }

  if (subRoute === 'callback/failure') {
    if (req.method !== 'POST') {
      return redirectRes('/?payu_error=payment_cancelled');
    }
    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_CALLBACK_BYTES) {
      return redirectRes('/?payu_error=payment_cancelled');
    }
    const payload = parseRequestPayload(
      rawBody,
      headers.get('content-type') || 'application/x-www-form-urlencoded'
    );
    const redirectPath = handlePayuFailureCallback(payload);
    return redirectRes(redirectPath);
  }

  if (subRoute.startsWith('transaction/')) {
    if (req.method !== 'GET') {
      return jsonRes(405, { error: 'Method not allowed.' }, headers);
    }
    const rawTxnid = subRoute.slice('transaction/'.length);
    let txnid = rawTxnid;
    try {
      txnid = decodeURIComponent(rawTxnid);
    } catch {
      // Keep raw string if malformed encoding
    }
    const token = url.searchParams.get('token') || '';
    const result = await verifyPayuTransactionStatus(txnid, token);
    if (!result.ok) {
      return jsonRes(result.status, { error: result.error }, headers);
    }
    return jsonRes(200, result.data, headers);
  }

  return jsonRes(404, { error: 'PayU endpoint not found.' }, headers);
};
