/**
 * Application entry point.
 * Starts the Express HTTP server and real-time in-memory telemetry loop.
 */

const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3000;
const { app, telemetry } = createApp();

const server = app.listen(PORT, () => {
  console.log(`University Transport Monitor running at http://localhost:${PORT}`);
  console.log(`Health endpoint: http://localhost:${PORT}/api/health`);
});

// Graceful shutdown handling
function shutdown(signal) {
  console.log(`\nReceived ${signal}. Shutting down transport monitor...`);
  telemetry.stop();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
