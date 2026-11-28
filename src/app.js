/**
 * Express application setup exposing REST endpoints for health checks,
 * routes, active buses, real-time calculations, and live telemetry ingestion,
 * while serving the static vanilla HTML/CSS/JS frontend.
 */

const path = require('path');
const express = require('express');
const { TelemetryManager } = require('./services/telemetryManager');

function createApp(options = {}) {
  const app = express();
  const telemetry = options.telemetryManager || new TelemetryManager();

  app.use(express.json());

  // Serve static frontend files from /public
  app.use(express.static(path.join(__dirname, '..', 'public')));

  /**
   * GET /api/health
   * Health check and runtime telemetry engine status.
   */
  app.get('/api/health', (req, res) => {
    res.json(telemetry.getHealth());
  });

  /**
   * GET /api/overview
   * Combined dashboard payload: fleet summary, routes, and real-time bus metrics.
   * Optional query: ?routeId=<id>
   */
  app.get('/api/overview', (req, res) => {
    const { routeId } = req.query;
    if (routeId && !telemetry.routeMap.has(routeId)) {
      return res.status(404).json({
        error: `Route '${routeId}' not found.`
      });
    }
    res.json(telemetry.getOverview({ routeId }));
  });

  /**
   * GET /api/routes
   * Returns all configured routes with stop coordinates and active bus counts.
   */
  app.get('/api/routes', (req, res) => {
    res.json({
      timestamp: new Date().toISOString(),
      routes: telemetry.getAllRoutes()
    });
  });

  /**
   * GET /api/routes/:routeId
   * Returns a single route with stops and real-time buses currently on it.
   */
  app.get('/api/routes/:routeId', (req, res) => {
    const route = telemetry.getRouteById(req.params.routeId);
    if (!route) {
      return res.status(404).json({
        error: `Route '${req.params.routeId}' not found.`
      });
    }
    res.json({
      timestamp: new Date().toISOString(),
      route
    });
  });

  /**
   * GET /api/buses
   * Returns real-time computed state (ETAs, progress, occupancy, delay, schedule)
   * for all active buses. Optional query: ?routeId=<id>
   */
  app.get('/api/buses', (req, res) => {
    const { routeId } = req.query;
    if (routeId && !telemetry.routeMap.has(routeId)) {
      return res.status(404).json({
        error: `Route '${routeId}' not found.`
      });
    }
    res.json({
      timestamp: new Date().toISOString(),
      buses: telemetry.getAllBuses({ routeId })
    });
  });

  /**
   * GET /api/buses/:busId
   * Returns full real-time calculations and stop-by-stop schedule for a single bus.
   */
  app.get('/api/buses/:busId', (req, res) => {
    const bus = telemetry.getBusById(req.params.busId);
    if (!bus) {
      return res.status(404).json({
        error: `Bus '${req.params.busId}' not found.`
      });
    }
    res.json({
      timestamp: new Date().toISOString(),
      bus
    });
  });

  /**
   * POST /api/telemetry
   * Accepts a live GPS telemetry packet for an active bus and immediately
   * returns the recalculated ETAs, progress, occupancy, and stop schedule.
   */
  app.post('/api/telemetry', (req, res) => {
    try {
      const updatedBus = telemetry.ingestLiveTelemetry(req.body);
      res.json({
        status: 'accepted',
        bus: updatedBus
      });
    } catch (err) {
      res.status(err.statusCode || 400).json({
        error: err.message
      });
    }
  });

  /**
   * POST /api/simulation/control
   * Controls simulation speed, pause/resume, or injects a delay event.
   */
  app.post('/api/simulation/control', (req, res) => {
    try {
      const status = telemetry.updateSimulationControl(req.body || {});
      res.json({
        status: 'ok',
        simulation: status
      });
    } catch (err) {
      res.status(err.statusCode || 400).json({
        error: err.message
      });
    }
  });

  // Return JSON 404 for unknown API paths
  app.use('/api', (req, res) => {
    res.status(404).json({ error: `Unknown API endpoint: ${req.method} ${req.originalUrl}` });
  });

  // Fallback to index.html for browser navigation
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
  });

  return { app, telemetry };
}

module.exports = { createApp };
