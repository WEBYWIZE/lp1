import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  buildCorsHeaders,
  getPublicPayuConfigResponse,
  initiatePayuOrder,
  lookupVerifiedPayuTransaction,
  processPayuFailureCallback,
  processPayuSuccessCallback,
  RequestHeaderLookup,
} from './lib/payuCore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

function toHeaderLookup(req: Request): RequestHeaderLookup {
  return {
    get(name: string): string | undefined {
      return req.get(name) || undefined;
    },
  };
}

function applyCorsHeaders(req: Request, res: Response) {
  const cors = buildCorsHeaders(toHeaderLookup(req));
  for (const [k, v] of Object.entries(cors)) {
    res.setHeader(k, v);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '16kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));

  app.options('/api/payu/*', (req: Request, res: Response) => {
    applyCorsHeaders(req, res);
    res.status(204).end();
  });

  app.get('/api/payu/config', (req: Request, res: Response) => {
    applyCorsHeaders(req, res);
    res.json(getPublicPayuConfigResponse());
  });

  app.post('/api/payu/initiate', (req: Request, res: Response) => {
    applyCorsHeaders(req, res);
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const result = initiatePayuOrder(body, toHeaderLookup(req));

    if (!result.ok) {
      res
        .status(result.status)
        .json(
          result.code
            ? { code: result.code, error: result.error }
            : { error: result.error }
        );
      return;
    }

    res.json(result.data);
  });

  app.post('/api/payu/callback/success', async (req: Request, res: Response) => {
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const { redirectPath } = await processPayuSuccessCallback(body);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, redirectPath);
  });

  app.get('/api/payu/callback/success', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, '/?payu_error=invalid_callback');
  });

  app.post('/api/payu/callback/failure', (req: Request, res: Response) => {
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const { redirectPath } = processPayuFailureCallback(body);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, redirectPath);
  });

  app.get('/api/payu/callback/failure', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, '/?payu_error=payment_cancelled');
  });

  app.get('/api/payu/transaction/:txnid', async (req: Request, res: Response) => {
    applyCorsHeaders(req, res);
    const token =
      typeof req.query.token === 'string' ? req.query.token : undefined;
    const result = await lookupVerifiedPayuTransaction(
      req.params.txnid || '',
      token
    );

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.json(result.data);
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SCALYZE Hiring server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
