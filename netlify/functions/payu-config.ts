import { getPublicPayuConfigResponse } from '../../lib/payuCore';
import {
  createHeaderLookup,
  jsonResponse,
  NetlifyEvent,
  NetlifyResponse,
  optionsResponse,
} from '../../lib/netlifyAdapter';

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

  return jsonResponse(200, getPublicPayuConfigResponse(), headers);
};
