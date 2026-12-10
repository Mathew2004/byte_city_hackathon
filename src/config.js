import { LEVELS } from './lib/logger.js';

// Read and validate environment variables once, at startup, so a bad value stops the
// deploy (the container exits) instead of breaking the first request.
export function loadConfig(env = process.env) {
  const rawPort = env.PORT ?? '3000';
  // Number('') is 0 and Number(' 80') is 80, so check the text itself, not just the parsed value.
  if (!/^\d{1,5}$/.test(rawPort) || Number(rawPort) > 65535) {
    throw new Error(`PORT must be an integer from 0 to 65535, got "${rawPort}"`);
  }
  const logLevel = env.LOG_LEVEL ?? 'info';
  if (!Object.hasOwn(LEVELS, logLevel)) {
    throw new Error(`LOG_LEVEL must be one of ${Object.keys(LEVELS).join(', ')}, got "${logLevel}"`);
  }
  // Optional extra copy of the logs in a local file (development). Production logs go to stdout only.
  const logFile = env.LOG_FILE || undefined;
  return { port: Number(rawPort), logLevel, logFile };
}
