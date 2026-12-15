import {
  parseBodyPayload,
  processPayuFailureCallback,
} from '../../lib/payuCore';
import {
  createHeaderLookup,
  NetlifyEvent,
  NetlifyResponse,
  redirectResponse,
} from '../../lib/netlifyAdapter';

const MAX_CALLBACK_BODY_BYTES = 65_536;

export const handler = async (
  event: NetlifyEvent
): Promise<NetlifyResponse> => {
  if (event.httpMethod !== 'POST') {
    return redirectResponse('/?payu_error=payment_cancelled');
  }

  if (event.body && Buffer.byteLength(event.body, 'utf8') > MAX_CALLBACK_BODY_BYTES) {
    return redirectResponse('/?payu_error=payment_cancelled');
  }

  const headers = createHeaderLookup(event.headers);
  const contentType =
    headers.get('content-type') || 'application/x-www-form-urlencoded';
  const payload = parseBodyPayload(
    event.body,
    contentType,
    event.isBase64Encoded
  );

  const { redirectPath } = processPayuFailureCallback(payload);
  return redirectResponse(redirectPath);
};
