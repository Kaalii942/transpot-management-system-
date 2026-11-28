/**
 * In-memory live & simulated telemetry manager (zero database).
 *
 * Maintains live vehicle states, advances simulated campus buses along
 * configurable routes, handles stop dwell/passenger boarding dynamics,
 * and accepts live GPS telemetry overrides via REST.
 */

const { ROUTES, INITIAL_BUSES } = require('../config/routes');
const {
  buildRouteMetrics,
  getPositionAtDistance,
  evaluateBusTelemetry
} = require('./transitCalculator');

class TelemetryManager {
  constructor({ routes = ROUTES, initialBuses = INITIAL_BUSES, startLoop = true } = {}) {
    this.startedAtMs = Date.now();
    this.tickCount = 0;
    this.paused = false;
    this.speedMultiplier = 1;
    this.lastTickMs = Date.now();
    this.timer = null;

    // Precompute geometric route metrics once on startup
    this.routes = routes.map(buildRouteMetrics);
    this.routeMap = new Map(this.routes.map((route) => [route.id, route]));

    // Initialize in-memory bus telemetry states
    this.buses = new Map();
    const nowMs = Date.now();

    for (const cfg of initialBuses) {
      const route = this.routeMap.get(cfg.routeId);
      if (!route) continue;

      const startDistance = Math.max(
        0,
        Math.min(route.totalDistanceMeters, route.totalDistanceMeters * (cfg.initialProgress || 0))
      );
      const pos = getPositionAtDistance(route, startDistance);

      // Set tripStartTimeMs relative to expected scheduled progress so buses begin near On Time
      const expectedElapsedSec = (cfg.initialProgress || 0) * route.totalScheduledSeconds;

      this.buses.set(cfg.id, {
        id: cfg.id,
        label: cfg.label,
        plate: cfg.plate,
        routeId: cfg.routeId,
        capacity: cfg.capacity,
        speedFactor: cfg.speedFactor || 1,
        distanceMeters: startDistance,
        lat: pos.lat,
        lng: pos.lng,
        bearingDegrees: pos.bearingDegrees,
        speedKmh: route.nominalSpeedKmh * (cfg.speedFactor || 1),
        passengerCount: cfg.initialPassengers || 10,
        isDwelling: false,
        dwellingStopIndex: -1,
        dwellRemainingSeconds: 0,
        lastStoppedIndex: pos.segmentIndex,
        tripStartTimeMs: nowMs - expectedElapsedSec * 1000,
        manualDelaySeconds: 0,
        telemetrySource: 'simulated',
        liveOverrideExpiresMs: 0,
        lastTelemetryMs: nowMs
      });
    }

    if (startLoop) {
      this.start();
    }
  }

  /**
   * Starts the 1-second background simulation loop.
   */
  start(intervalMs = 1000) {
    if (this.timer) return;
    this.lastTickMs = Date.now();
    this.timer = setInterval(() => {
      this.tick();
    }, intervalMs);
    // Allow Node process to exit cleanly during tests if unref'd
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  /**
   * Stops the simulation loop.
   */
  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Advances all simulated buses by elapsed wall-clock time * speedMultiplier.
   */
  tick(nowMs = Date.now()) {
    const rawDtSec = Math.max(0.1, Math.min(5, (nowMs - this.lastTickMs) / 1000));
    this.lastTickMs = nowMs;

    if (this.paused) {
      return;
    }

    this.tickCount += 1;
    const dtSec = rawDtSec * this.speedMultiplier;

    for (const bus of this.buses.values()) {
      // If a bus is receiving active live GPS telemetry, pause simulation movement
      // until the live feed expires (30s timeout) so it automatically falls back if lost.
      if (bus.telemetrySource === 'live') {
        if (nowMs < bus.liveOverrideExpiresMs) {
          continue;
        }
        bus.telemetrySource = 'simulated';
      }

      const route = this.routeMap.get(bus.routeId);
      if (!route || route.totalDistanceMeters <= 0) continue;

      this._advanceSimulatedBus(bus, route, dtSec, nowMs);
    }
  }

  _advanceSimulatedBus(bus, route, dtSec, nowMs) {
    // Handle active stop dwell countdown
    if (bus.isDwelling) {
      bus.dwellRemainingSeconds = Math.max(0, bus.dwellRemainingSeconds - dtSec);
      bus.speedKmh = 0;
      bus.lastTelemetryMs = nowMs;

      if (bus.dwellRemainingSeconds <= 0) {
        bus.isDwelling = false;
        bus.dwellingStopIndex = -1;
      }
      return;
    }

    // Smooth speed fluctuation around nominal route speed * bus speedFactor
    const wave = Math.sin((nowMs / 1000 + bus.distanceMeters) * 0.08) * 2.2;
    const targetSpeedKmh = Math.max(
      10,
      route.nominalSpeedKmh * bus.speedFactor + wave
    );
    bus.speedKmh = Number((bus.speedKmh * 0.4 + targetSpeedKmh * 0.6).toFixed(1));

    const speedMps = (bus.speedKmh * 1000) / 3600;
    const prevDistance = bus.distanceMeters;
    let nextDistance = prevDistance + speedMps * dtSec;

    // Check if the bus just crossed a stop coordinate along the route
    const crossedStopIdx = this._findCrossedStop(
      route,
      prevDistance,
      nextDistance,
      bus.lastStoppedIndex
    );

    if (crossedStopIdx !== -1) {
      const stop = route.stops[crossedStopIdx];
      const stopDist = route.cumulativeStopDistances[crossedStopIdx];
      bus.distanceMeters = stopDist;
      bus.isDwelling = true;
      bus.dwellingStopIndex = crossedStopIdx;
      bus.lastStoppedIndex = crossedStopIdx;
      bus.dwellRemainingSeconds = stop.dwellSeconds || 20;
      bus.speedKmh = 0;

      // Simulate realistic boarding and alighting at the stop
      this._updatePassengersAtStop(bus);

      const pos = getPositionAtDistance(route, stopDist);
      bus.lat = pos.lat;
      bus.lng = pos.lng;
      bus.bearingDegrees = pos.bearingDegrees;
      bus.lastTelemetryMs = nowMs;
      return;
    }

    // Handle end-of-route loop wrap or shuttle turnaround reset
    if (nextDistance >= route.totalDistanceMeters) {
      nextDistance = nextDistance % route.totalDistanceMeters;
      bus.lastStoppedIndex = 0;
      bus.tripStartTimeMs = nowMs;
      bus.manualDelaySeconds = 0;
      bus.isDwelling = true;
      bus.dwellingStopIndex = 0;
      bus.dwellRemainingSeconds = route.stops[0]?.dwellSeconds || 20;
      bus.speedKmh = 0;
      this._updatePassengersAtStop(bus);
    }

    bus.distanceMeters = nextDistance;
    const pos = getPositionAtDistance(route, nextDistance);
    bus.lat = pos.lat;
    bus.lng = pos.lng;
    bus.bearingDegrees = pos.bearingDegrees;
    bus.lastTelemetryMs = nowMs;
  }

  _findCrossedStop(route, prevDistance, nextDistance, lastStoppedIndex) {
    for (let i = 1; i < route.cumulativeStopDistances.length; i++) {
      const stopDist = route.cumulativeStopDistances[i];
      if (prevDistance < stopDist && nextDistance >= stopDist && lastStoppedIndex !== i) {
        return i;
      }
    }
    return -1;
  }

  _updatePassengersAtStop(bus) {
    // Deterministic-yet-varied passenger delta based on capacity
    const alighting = Math.floor(Math.random() * Math.min(7, bus.passengerCount + 1));
    const boarding = Math.floor(Math.random() * 9);
    bus.passengerCount = Math.max(
      2,
      Math.min(bus.capacity, bus.passengerCount - alighting + boarding)
    );
  }

  /**
   * Ingests an external live GPS telemetry packet for a bus.
   * Updates position, speed, and passenger load, then returns computed metrics.
   */
  ingestLiveTelemetry(payload) {
    const { busId, lat, lng, speedKmh, passengerCount, bearingDegrees } = payload || {};

    if (!busId || typeof busId !== 'string') {
      throw new Error('busId is required and must be a string.');
    }

    const bus = this.buses.get(busId);
    if (!bus) {
      const error = new Error(`Bus '${busId}' not found.`);
      error.statusCode = 404;
      throw error;
    }

    const parsedLat = Number(lat);
    const parsedLng = Number(lng);
    if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
      throw new Error('Valid numeric lat and lng coordinates are required.');
    }

    const nowMs = Date.now();
    bus.lat = parsedLat;
    bus.lng = parsedLng;
    if (speedKmh !== undefined && Number.isFinite(Number(speedKmh))) {
      bus.speedKmh = Math.max(0, Number(speedKmh));
      bus.isDwelling = bus.speedKmh < 1.5;
    }
    if (passengerCount !== undefined && Number.isFinite(Number(passengerCount))) {
      bus.passengerCount = Math.max(0, Math.min(bus.capacity + 10, Math.round(Number(passengerCount))));
    }
    if (bearingDegrees !== undefined && Number.isFinite(Number(bearingDegrees))) {
      bus.bearingDegrees = Math.round(Number(bearingDegrees)) % 360;
    }

    bus.telemetrySource = 'live';
    bus.liveOverrideExpiresMs = nowMs + 30000;
    bus.lastTelemetryMs = nowMs;

    const route = this.routeMap.get(bus.routeId);
    return evaluateBusTelemetry(bus, route, nowMs);
  }

  /**
   * Adjusts simulation playback controls or injects a traffic delay for testing.
   */
  updateSimulationControl({ paused, speedMultiplier, injectDelayBusId, delaySeconds }) {
    if (typeof paused === 'boolean') {
      this.paused = paused;
    }
    if (speedMultiplier !== undefined) {
      const parsed = Number(speedMultiplier);
      if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 10) {
        this.speedMultiplier = parsed;
      }
    }
    if (injectDelayBusId) {
      const bus = this.buses.get(injectDelayBusId);
      if (!bus) {
        const err = new Error(`Bus '${injectDelayBusId}' not found.`);
        err.statusCode = 404;
        throw err;
      }
      const delta = Number.isFinite(Number(delaySeconds)) ? Number(delaySeconds) : 180;
      bus.manualDelaySeconds = Math.max(-180, (bus.manualDelaySeconds || 0) + delta);
    }

    return this.getSimulationStatus();
  }

  getSimulationStatus() {
    return {
      paused: this.paused,
      speedMultiplier: this.speedMultiplier,
      tickCount: this.tickCount,
      uptimeSeconds: Math.round((Date.now() - this.startedAtMs) / 1000)
    };
  }

  /**
   * Returns all configured routes with active bus counts and stop coordinates.
   */
  getAllRoutes() {
    const activeBuses = this.getAllBuses();
    return this.routes.map((route) => {
      const busesOnRoute = activeBuses.filter((b) => b.routeId === route.id);
      return {
        id: route.id,
        code: route.code,
        name: route.name,
        color: route.color,
        description: route.description,
        nominalSpeedKmh: route.nominalSpeedKmh,
        frequencyMinutes: route.frequencyMinutes,
        isLoop: route.isLoop,
        totalDistanceMeters: Math.round(route.totalDistanceMeters),
        totalDistanceKm: route.totalDistanceKm,
        stopCount: route.stops.length,
        activeBusCount: busesOnRoute.length,
        stops: route.stops
      };
    });
  }

  getRouteById(routeId) {
    const route = this.routeMap.get(routeId);
    if (!route) return null;
    const buses = this.getAllBuses({ routeId });
    return {
      id: route.id,
      code: route.code,
      name: route.name,
      color: route.color,
      description: route.description,
      nominalSpeedKmh: route.nominalSpeedKmh,
      frequencyMinutes: route.frequencyMinutes,
      isLoop: route.isLoop,
      totalDistanceMeters: Math.round(route.totalDistanceMeters),
      totalDistanceKm: route.totalDistanceKm,
      stops: route.stops,
      activeBuses: buses
    };
  }

  /**
   * Evaluates and returns real-time computed telemetry for all active buses.
   */
  getAllBuses({ routeId } = {}) {
    const nowMs = Date.now();
    const list = [];

    for (const bus of this.buses.values()) {
      if (routeId && bus.routeId !== routeId) continue;
      const route = this.routeMap.get(bus.routeId);
      if (!route) continue;
      list.push(evaluateBusTelemetry(bus, route, nowMs));
    }

    return list;
  }

  getBusById(busId) {
    const bus = this.buses.get(busId);
    if (!bus) return null;
    const route = this.routeMap.get(bus.routeId);
    if (!route) return null;
    return evaluateBusTelemetry(bus, route, Date.now());
  }

  /**
   * Returns a full fleet + route + calculation snapshot for the frontend dashboard.
   */
  getOverview({ routeId } = {}) {
    const routes = this.getAllRoutes();
    const buses = this.getAllBuses({ routeId });

    const totalPassengers = buses.reduce((acc, b) => acc + b.occupancy.passengers, 0);
    const totalCapacity = buses.reduce((acc, b) => acc + b.occupancy.capacity, 0);
    const delayedCount = buses.filter(
      (b) => b.delay.status === 'delayed' || b.delay.status === 'minor-delay'
    ).length;
    const avgSpeedKmh =
      buses.length > 0
        ? Number((buses.reduce((acc, b) => acc + b.speed.currentKmh, 0) / buses.length).toFixed(1))
        : 0;

    return {
      timestamp: new Date().toISOString(),
      simulation: this.getSimulationStatus(),
      summary: {
        activeBuses: buses.length,
        activeRoutes: routes.length,
        totalPassengers,
        totalCapacity,
        fleetOccupancyPercent:
          totalCapacity > 0 ? Math.round((totalPassengers / totalCapacity) * 100) : 0,
        delayedBuses: delayedCount,
        averageSpeedKmh: avgSpeedKmh
      },
      routes,
      buses
    };
  }

  getHealth() {
    return {
      status: 'ok',
      service: 'campus-transit-monitor',
      database: 'none (in-memory telemetry)',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round((Date.now() - this.startedAtMs) / 1000),
      activeRoutes: this.routes.length,
      activeBuses: this.buses.size,
      simulation: this.getSimulationStatus(),
      memoryMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1))
    };
  }
}

module.exports = { TelemetryManager };
