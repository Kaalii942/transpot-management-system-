const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { ROUTES, INITIAL_BUSES } = require('../src/config/routes');
const {
  haversineDistanceMeters,
  buildRouteMetrics,
  calculateOccupancy,
  projectBusOntoRoute
} = require('../src/services/transitCalculator');
const { TelemetryManager } = require('../src/services/telemetryManager');
const { createApp } = require('../src/app');

test('haversineDistanceMeters computes accurate campus distances', () => {
  const mg = ROUTES[0].stops[0];
  const eq = ROUTES[0].stops[1];
  const dist = haversineDistanceMeters(mg.lat, mg.lng, eq.lat, eq.lng);
  assert.ok(dist > 400 && dist < 700, `Expected 400-700m, got ${dist}`);
  assert.equal(haversineDistanceMeters(mg.lat, mg.lng, mg.lat, mg.lng), 0);
});

test('calculateOccupancy classifies load levels accurately', () => {
  assert.equal(calculateOccupancy(10, 50).level, 'low');
  assert.equal(calculateOccupancy(25, 50).level, 'moderate');
  assert.equal(calculateOccupancy(38, 50).level, 'high');
  assert.equal(calculateOccupancy(47, 50).level, 'crowded');
  assert.equal(calculateOccupancy(47, 50).availableSeats, 3);
});

test('projectBusOntoRoute computes valid progress and next stop', () => {
  const route = buildRouteMetrics(ROUTES[0]);
  const midLat = (route.stops[0].lat + route.stops[1].lat) / 2;
  const midLng = (route.stops[0].lng + route.stops[1].lng) / 2;

  const proj = projectBusOntoRoute(midLat, midLng, route);
  assert.equal(proj.segmentIndex, 0);
  assert.equal(proj.nextStopIndex, 1);
  assert.ok(proj.progressPercent > 0 && proj.progressPercent < 30);
});

test('TelemetryManager advances simulation and ingests live GPS telemetry', () => {
  const manager = new TelemetryManager({
    routes: ROUTES,
    initialBuses: INITIAL_BUSES,
    startLoop: false
  });

  const before = manager.getBusById('BUS-101');
  assert.ok(before);
  assert.equal(before.telemetrySource, 'simulated');
  assert.ok(before.stopSchedule.length === ROUTES[0].stops.length);

  // Advance simulation manually by 2 seconds
  manager.tick(Date.now() + 2000);
  const afterTick = manager.getBusById('BUS-101');
  assert.equal(manager.tickCount, 1);
  assert.ok(afterTick.progress.distanceTraveledMeters >= 0);

  // Push live GPS telemetry
  const stop2 = ROUTES[0].stops[2];
  const liveUpdated = manager.ingestLiveTelemetry({
    busId: 'BUS-101',
    lat: stop2.lat,
    lng: stop2.lng,
    speedKmh: 28,
    passengerCount: 41
  });

  assert.equal(liveUpdated.telemetrySource, 'live');
  assert.equal(liveUpdated.occupancy.passengers, 41);
  assert.equal(liveUpdated.occupancy.level, 'crowded');
});

test('Express REST API serves health, routes, buses, overview, and handles errors cleanly', async () => {
  const manager = new TelemetryManager({
    routes: ROUTES,
    initialBuses: INITIAL_BUSES,
    startLoop: false
  });
  const { app } = createApp({ telemetryManager: manager });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.activeRoutes, 3);
    assert.equal(health.activeBuses, 5);

    const overviewRes = await fetch(`${baseUrl}/api/overview`);
    assert.equal(overviewRes.status, 200);
    const overview = await overviewRes.json();
    assert.equal(overview.routes.length, 3);
    assert.equal(overview.buses.length, 5);

    const busRes = await fetch(`${baseUrl}/api/buses/BUS-201`);
    assert.equal(busRes.status, 200);
    const busData = await busRes.json();
    assert.equal(busData.bus.id, 'BUS-201');
    assert.ok(busData.bus.stopSchedule.length > 0);

    const missingRes = await fetch(`${baseUrl}/api/buses/DOES-NOT-EXIST`);
    assert.equal(missingRes.status, 404);

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('CampusTransit Live'));
  } finally {
    manager.stop();
    await new Promise((resolve) => server.close(resolve));
  }
});
