import { initiatePayuOrder, parseBodyPayload } from '../../lib/payuCore';
import {
  createHeaderLookup,
  jsonResponse,
  NetlifyEvent,
  NetlifyResponse,
  optionsResponse,
} from '../../lib/netlifyAdapter';

const MAX_INITIATE_BODY_BYTES = 16_384;

export const handler = async (
  event: NetlifyEvent
): Promise<NetlifyResponse> => {
  const headers = createHeaderLookup(event.headers);

  if (event.httpMethod === 'OPTIONS') {
    return optionsResponse(headers);
  }

  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' }, headers);
  }

  if (event.body && Buffer.byteLength(event.body, 'utf8') > MAX_INITIATE_BODY_BYTES) {
    return jsonResponse(413, { error: 'Request payload is too large.' }, headers);
  }

  const contentType = headers.get('content-type') || 'application/json';
  const payload = parseBodyPayload(
    event.body,
    contentType,
    event.isBase64Encoded
  );

  const result = initiatePayuOrder(payload, headers);
  if (!result.ok) {
    return jsonResponse(
      result.status,
      result.code
        ? { code: result.code, error: result.error }
        : { error: result.error },
      headers
    );
  }

  return jsonResponse(200, result.data, headers);
};
