import type { IncomingMessage, ServerResponse } from 'node:http';

import { getCookie, sendApiSuccess, sendMethodNotAllowed } from '../_lib/http.js';
import { verifyAccessToken } from '../../lib/server/access-token.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendMethodNotAllowed(res, 'GET');
    return;
  }

  const accessCode = process.env.ACCESS_CODE?.trim();
  if (!accessCode) {
    sendApiSuccess(res, { enabled: false, authenticated: true });
    return;
  }

  const token = getCookie(req, 'openmaic_access');
  sendApiSuccess(res, {
    enabled: true,
    authenticated: !!token && verifyAccessToken(token, accessCode),
  });
}
