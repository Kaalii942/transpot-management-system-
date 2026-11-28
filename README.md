# CampusTransit Live — University Transport Monitor

A real-time university shuttle & transport monitoring web application built with **vanilla HTML, CSS, and JavaScript** on the frontend and an **Express.js** backend with **zero database usage**. All ETAs, route progress percentages, occupancy/load estimates, delay statuses, and stop-by-stop schedules are computed dynamically in memory from live or simulated telemetry feeds and configurable route/stop coordinates.

---

## Quick Start

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Start the application**
   ```bash
   npm start
   ```

3. **Open in browser**
   Visit [http://localhost:3000](http://localhost:3000)

4. **Run automated tests**
   ```bash
   npm test
   ```

*(Optional)* Set a custom port with `PORT=4000 npm start`.

---

## Project Structure

```text
.
├── server.js                         # Express entry point & graceful shutdown
├── package.json                      # Dependencies & npm scripts
├── README.md                         # Setup & API documentation
├── src/
│   ├── app.js                        # Express app & REST API routes
│   ├── config/
│   │   └── routes.js                 # Configurable routes, stop coordinates, & fleet
│   └── services/
│       ├── transitCalculator.js      # Haversine math, route projection, ETAs, delay, occupancy
│       └── telemetryManager.js       # In-memory simulation engine & live GPS ingestion
├── public/
│   ├── index.html                    # Responsive dashboard layout
│   ├── styles.css                    # Modern dark campus transit theme
│   └── app.js                        # Vanilla JS polling, interactive SVG map, & timeline
└── tests/
    └── transit.test.js               # Unit & REST API integration tests (node:test)
```

---

## Configuring Routes, Stops & Fleet

Edit [src/config/routes.js](src/config/routes.js) to customize:
- **Routes**: `id`, `code`, `name`, `color`, `nominalSpeedKmh`, `frequencyMinutes`, `isLoop`
- **Stops**: `id`, `code`, `name`, `lat`, `lng`, `dwellSeconds`, `scheduledOffsetMinutes`
- **Fleet**: `INITIAL_BUSES` (bus IDs, capacities, initial route progress, passenger counts)

No database migration or build step is needed—restart `npm start` to apply changes.

---

## REST API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service status, uptime, memory usage, active routes/buses |
| `GET` | `/api/overview` | Fleet summary, routes, and real-time buses (`?routeId=` optional) |
| `GET` | `/api/routes` | All configured routes with stop coordinates & active bus counts |
| `GET` | `/api/routes/:routeId` | Detailed route info + active buses on that route |
| `GET` | `/api/buses` | Real-time computed telemetry for all active buses (`?routeId=` optional) |
| `GET` | `/api/buses/:busId` | Full metrics & dynamic stop-by-stop schedule for a single bus |
| `POST` | `/api/telemetry` | Ingest live GPS telemetry (`{ busId, lat, lng, speedKmh, passengerCount }`) |
| `POST` | `/api/simulation/control` | Pause/resume simulation, set `speedMultiplier`, or inject delay |

### Example: Pushing Live GPS Telemetry

```bash
curl -X POST http://localhost:3000/api/telemetry \
  -H "Content-Type: application/json" \
  -d '{
    "busId": "BUS-101",
    "lat": 37.4290,
    "lng": -122.1720,
    "speedKmh": 26.5,
    "passengerCount": 31
  }'
```

The bus automatically switches to `Live GPS` mode for 30 seconds and falls back to simulation if live packets stop arriving.
