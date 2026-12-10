import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createLogger } from './lib/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000; // keep below the orchestrator's grace period (compose: 15 s)

const config = loadConfig();
const logger = createLogger({ level: config.logLevel, file: config.logFile });

// A crash must leave a structured log line with the stack, not only raw stderr. Then exit: the
// process state can no longer be trusted, and the platform restarts it.
process.on('uncaughtException', (err) => {
  logger.error('uncaught exception', { err });
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  logger.error('unhandled promise rejection', { err });
  process.exit(1);
});

// Express 5 also calls this callback when listening fails (e.g. EADDRINUSE).
const server = createApp({ logger }).listen(config.port, (err) => {
  if (err) {
    logger.error('cannot listen', { err, port: config.port });
    process.exit(1);
  }
  logger.info('API listening', { port: server.address().port, logLevel: config.logLevel });
});

// Load balancers keep idle connections open (AWS ALB: 60 s). If Node closes one first, the
// balancer can send a request into a closing socket and return 502. Stay open longer than them.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000; // must be larger than keepAliveTimeout

// Node is PID 1 in the container, so it must handle stop signals itself, or `docker stop`
// waits for the grace period and then kills it mid-request.
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info('shutting down, finishing open requests', { signal });
  // close() stops accepting connections, closes idle keep-alive ones and waits for in-flight requests.
  server.close((err) => {
    if (err) logger.error('error while closing server', { err });
    else logger.info('stopped');
    process.exit(err ? 1 : 0);
  });
  setTimeout(() => {
    logger.error('shutdown timed out, exiting', { timeoutMs: SHUTDOWN_TIMEOUT_MS });
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
