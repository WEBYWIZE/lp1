import { lookupVerifiedPayuTransaction } from '../../lib/payuCore';
import {
  createHeaderLookup,
  jsonResponse,
  NetlifyEvent,
  NetlifyResponse,
  optionsResponse,
} from '../../lib/netlifyAdapter';

function extractTxnid(event: NetlifyEvent): string {
  const fromQuery = event.queryStringParameters?.txnid;
  if (fromQuery && fromQuery.trim()) {
    return fromQuery.trim();
  }

  const match = (event.path || '').match(
    /(?:payu-transaction|transaction)\/([^/?#]+)/i
  );
  if (match && match[1]) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }

  return '';
}

export const handler = async (
  event: NetlifyEvent
): Promise<NetlifyResponse> => {
  const headers = createHeaderLookup(event.headers);

  if (event.httpMethod === 'OPTIONS') {
    return optionsResponse(headers);
  }

  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed.' }, headers);
  }

  const txnid = extractTxnid(event);
  const token = event.queryStringParameters?.token || '';

  const result = await lookupVerifiedPayuTransaction(txnid, token);
  if (!result.ok) {
    return jsonResponse(result.status, { error: result.error }, headers);
  }

  return jsonResponse(200, result.data, headers);
};
