import express from 'express';
import { errorHandler, notFound, requestLogger } from './lib/http.js';

// Builds the Express app without listening, so tests can start it on a random port.
// Dependencies (logger, and later stores or services) are passed in, never imported as singletons.
export function createApp({ logger }) {
  const app = express();
  app.disable('x-powered-by'); // do not advertise the framework
  app.set('etag', false); // API answers are decisions, not cacheable documents: never answer 304
  app.use(requestLogger(logger));
  // Parse JSON whatever Content-Type the client sends (a missing or wrong header must not turn a
  // valid body into "no body"). 1 MB is far above any real event; 413 only stops abuse.
  app.use(express.json({ limit: '1mb', type: () => true }));

  // Liveness only: it must not check the database. If it did, a short database outage would make
  // the orchestrator restart every API container at once.
  app.get('/health', (req, res) => {
    res.set('Cache-Control', 'no-store').status(200).json({ status: 'ok' });
  });

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
