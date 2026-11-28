/**
 * CampusTransit Live — Vanilla JS Frontend Controller
 *
 * Polls the Express REST API (/api/overview, /api/buses/:id) in real time,
 * renders interactive route/bus selectors, an SVG campus map from live GPS
 * coordinates, status cards, and a stop-by-stop dynamic schedule timeline.
 */

(() => {
  const POLL_INTERVAL_MS = 1500;

  const state = {
    selectedRouteId: 'all',
    selectedBusId: null,
    overview: null,
    selectedBusDetail: null,
    isLoading: true,
    pollTimer: null
  };

  // DOM References
  const el = {
    loadingState: document.getElementById('loading-state'),
    dashboard: document.getElementById('dashboard'),
    errorBanner: document.getElementById('error-banner'),
    errorMessage: document.getElementById('error-message'),
    retryBtn: document.getElementById('retry-btn'),
    refreshBtn: document.getElementById('refresh-btn'),
    speedSelect: document.getElementById('speed-select'),
    toggleSimBtn: document.getElementById('toggle-sim-btn'),
    delayBtn: document.getElementById('delay-btn'),
    connectionPill: document.getElementById('connection-pill'),
    connectionText: document.getElementById('connection-text'),
    kpiBuses: document.getElementById('kpi-buses'),
    kpiRoutes: document.getElementById('kpi-routes'),
    kpiOccupancy: document.getElementById('kpi-occupancy'),
    kpiPassengers: document.getElementById('kpi-passengers'),
    kpiSpeed: document.getElementById('kpi-speed'),
    kpiTick: document.getElementById('kpi-tick'),
    kpiDelays: document.getElementById('kpi-delays'),
    kpiUpdated: document.getElementById('kpi-updated'),
    routeTabs: document.getElementById('route-tabs'),
    busCountBadge: document.getElementById('bus-count-badge'),
    busList: document.getElementById('bus-list'),
    campusMap: document.getElementById('campus-map'),
    mapSubtitle: document.getElementById('map-subtitle'),
    cardSourceBadge: document.getElementById('card-source-badge'),
    cardNextStop: document.getElementById('card-next-stop'),
    cardNextEta: document.getElementById('card-next-eta'),
    cardNextDistance: document.getElementById('card-next-distance'),
    cardNextClock: document.getElementById('card-next-clock'),
    cardProgressPct: document.getElementById('card-progress-pct'),
    cardSpeed: document.getElementById('card-speed'),
    cardProgressBar: document.getElementById('card-progress-bar'),
    cardDistanceSummary: document.getElementById('card-distance-summary'),
    cardLoadBadge: document.getElementById('card-load-badge'),
    cardOccupancyPct: document.getElementById('card-occupancy-pct'),
    cardOccupancyBar: document.getElementById('card-occupancy-bar'),
    cardOccupancyDetail: document.getElementById('card-occupancy-detail'),
    cardDelayBadge: document.getElementById('card-delay-badge'),
    cardBusTitle: document.getElementById('card-bus-title'),
    cardRouteName: document.getElementById('card-route-name'),
    cardCoords: document.getElementById('card-coords'),
    timelineSubtitle: document.getElementById('timeline-subtitle'),
    timelineBusPill: document.getElementById('timeline-bus-pill'),
    stopTimeline: document.getElementById('stop-timeline')
  };

  async function fetchJson(url, options) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function setConnectionStatus(status, text) {
    el.connectionPill.className = `status-pill status-${status}`;
    el.connectionText.textContent = text;
  }

  function showError(message) {
    el.errorMessage.textContent = message;
    el.errorBanner.classList.remove('hidden');
    setConnectionStatus('error', 'Disconnected');
  }

  function hideError() {
    el.errorBanner.classList.add('hidden');
  }

  function formatDistance(meters) {
    if (meters >= 1000) {
      return `${(meters / 1000).toFixed(2)} km`;
    }
    return `${Math.round(meters)} m`;
  }

  function formatClock(isoString) {
    if (!isoString) return '--';
    return new Date(isoString).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function getDelayBadgeClass(status) {
    switch (status) {
      case 'delayed':
        return 'badge badge-danger';
      case 'minor-delay':
        return 'badge badge-warning';
      case 'ahead':
        return 'badge badge-info';
      default:
        return 'badge badge-success';
    }
  }

  function getOccupancyColor(level) {
    switch (level) {
      case 'crowded':
        return { badge: 'badge badge-danger', bar: '#ef4444' };
      case 'high':
        return { badge: 'badge badge-warning', bar: '#f59e0b' };
      case 'moderate':
        return { badge: 'badge badge-info', bar: '#38bdf8' };
      default:
        return { badge: 'badge badge-success', bar: '#22c55e' };
    }
  }

  /**
   * Loads fleet overview + currently selected bus details from the backend.
   */
  async function loadDashboardData() {
    try {
      const overviewUrl =
        state.selectedRouteId === 'all'
          ? '/api/overview'
          : `/api/overview?routeId=${encodeURIComponent(state.selectedRouteId)}`;

      const overview = await fetchJson(overviewUrl);
      state.overview = overview;

      // Ensure a valid bus is selected
      const visibleBuses = overview.buses || [];
      if (
        !state.selectedBusId ||
        !visibleBuses.some((bus) => bus.id === state.selectedBusId)
      ) {
        state.selectedBusId = visibleBuses.length > 0 ? visibleBuses[0].id : null;
      }

      if (state.selectedBusId) {
        const busResp = await fetchJson(`/api/buses/${encodeURIComponent(state.selectedBusId)}`);
        state.selectedBusDetail = busResp.bus;
      } else {
        state.selectedBusDetail = null;
      }

      state.isLoading = false;
      hideError();
      setConnectionStatus(
        overview.simulation.paused ? 'loading' : 'live',
        overview.simulation.paused ? 'Sim Paused' : 'Live Feed'
      );

      el.loadingState.classList.add('hidden');
      el.dashboard.classList.remove('hidden');

      renderAll();
    } catch (err) {
      state.isLoading = false;
      el.loadingState.classList.add('hidden');
      showError(err.message || 'Failed to fetch live telemetry.');
    }
  }

  function renderAll() {
    if (!state.overview) return;
    renderSummary();
    renderSimControls();
    renderRouteTabs();
    renderBusList();
    renderCampusMap();
    renderSelectedBusCards();
    renderStopTimeline();
  }

  function renderSummary() {
    const { summary, simulation, timestamp } = state.overview;
    el.kpiBuses.textContent = String(summary.activeBuses);
    el.kpiRoutes.textContent = `${summary.activeRoutes} campus routes`;
    el.kpiOccupancy.textContent = `${summary.fleetOccupancyPercent}%`;
    el.kpiPassengers.textContent = `${summary.totalPassengers} / ${summary.totalCapacity} riders`;
    el.kpiSpeed.textContent = `${summary.averageSpeedKmh} km/h`;
    el.kpiTick.textContent = `Tick #${simulation.tickCount} (${simulation.speedMultiplier}×)`;
    el.kpiDelays.textContent =
      summary.delayedBuses === 0 ? 'All On Time' : `${summary.delayedBuses} Delayed`;
    el.kpiUpdated.textContent = `Updated ${formatClock(timestamp)}`;
  }

  function renderSimControls() {
    const { simulation } = state.overview;
    el.toggleSimBtn.textContent = simulation.paused ? 'Resume Sim' : 'Pause Sim';
    el.speedSelect.value = String(simulation.speedMultiplier);
    el.delayBtn.disabled = !state.selectedBusId;
  }

  function renderRouteTabs() {
    const { routes } = state.overview;
    const totalBuses = routes.reduce((acc, r) => acc + r.activeBusCount, 0);

    const tabsHtml = [
      `
      <button
        type="button"
        class="route-tab ${state.selectedRouteId === 'all' ? 'active' : ''}"
        data-route-id="all"
      >
        <span class="route-swatch" style="background: #38bdf8"></span>
        <span>
          <span class="route-tab-title">All Routes</span>
          <span class="route-tab-meta">${totalBuses} active shuttles</span>
        </span>
      </button>
      `,
      ...routes.map(
        (route) => `
        <button
          type="button"
          class="route-tab ${state.selectedRouteId === route.id ? 'active' : ''}"
          data-route-id="${route.id}"
        >
          <span class="route-swatch" style="background: ${route.color}"></span>
          <span>
            <span class="route-tab-title">${route.code} · ${route.name.split('—')[0].trim()}</span>
            <span class="route-tab-meta">${route.activeBusCount} buses · ${route.totalDistanceKm} km · q${route.frequencyMinutes}m</span>
          </span>
        </button>
      `
      )
    ].join('');

    el.routeTabs.innerHTML = tabsHtml;

    el.routeTabs.querySelectorAll('.route-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedRouteId = btn.dataset.routeId;
        loadDashboardData();
      });
    });
  }

  function renderBusList() {
    const buses = state.overview.buses || [];
    el.busCountBadge.textContent = String(buses.length);

    if (!buses.length) {
      el.busList.innerHTML = '<div class="empty-state">No active vehicles on this route.</div>';
      return;
    }

    el.busList.innerHTML = buses
      .map((bus) => {
        const isActive = bus.id === state.selectedBusId;
        const delayClass = getDelayBadgeClass(bus.delay.status);
        const nextName = bus.nextStop ? bus.nextStop.name : 'End of Route';
        const nextEta = bus.nextStop ? bus.nextStop.etaText : '--';

        return `
          <button type="button" class="bus-item ${isActive ? 'active' : ''}" data-bus-id="${bus.id}">
            <div class="bus-item-top">
              <span class="bus-title-wrap">
                <span class="route-chip" style="background: ${bus.routeColor}">${bus.routeCode}</span>
                <span>${bus.label}</span>
              </span>
              <span class="${delayClass}">${bus.delay.label}</span>
            </div>
            <div class="bus-item-next">
              <span>Next: <strong>${nextName}</strong></span>
              <strong>${nextEta}</strong>
            </div>
            <div class="bus-item-metrics">
              <span>${bus.speed.isDwelling ? 'At Stop' : `${bus.speed.currentKmh} km/h`}</span>
              <span>Progress ${bus.progress.percent}%</span>
              <span>Load ${bus.occupancy.occupancyPercent}%</span>
            </div>
          </button>
        `;
      })
      .join('');

    el.busList.querySelectorAll('.bus-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedBusId = btn.dataset.busId;
        loadDashboardData();
      });
    });
  }

  /**
   * Renders an interactive SVG campus map projecting all configured stop
   * coordinates and live bus positions.
   */
  function renderCampusMap() {
    const { routes, buses } = state.overview;
    const width = 800;
    const height = 420;
    const pad = 48;

    // Collect all stop coordinates to compute bounding box
    const allPoints = routes.flatMap((r) => r.stops);
    if (!allPoints.length) {
      el.campusMap.innerHTML = '';
      return;
    }

    const lats = allPoints.map((p) => p.lat);
    const lngs = allPoints.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);

    const latSpan = Math.max(0.002, maxLat - minLat);
    const lngSpan = Math.max(0.002, maxLng - minLng);

    const project = (lat, lng) => {
      const x = pad + ((lng - minLng) / lngSpan) * (width - pad * 2);
      const y = height - pad - ((lat - minLat) / latSpan) * (height - pad * 2);
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    };

    const parts = [];

    // Subtle background coordinate grid
    for (let x = 80; x < width; x += 80) {
      parts.push(`<line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="#172033" stroke-width="1" />`);
    }
    for (let y = 70; y < height; y += 70) {
      parts.push(`<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#172033" stroke-width="1" />`);
    }

    // Draw route polylines and stops
    routes.forEach((route) => {
      const isFocusedRoute =
        state.selectedRouteId === 'all' || state.selectedRouteId === route.id;
      const opacity = isFocusedRoute ? 0.92 : 0.25;
      const points = route.isLoop ? [...route.stops, route.stops[0]] : route.stops;
      const coordsStr = points
        .map((s) => {
          const p = project(s.lat, s.lng);
          return `${p.x},${p.y}`;
        })
        .join(' ');

      parts.push(
        `<polyline fill="none" stroke="${route.color}" stroke-width="${isFocusedRoute ? 4 : 2.5}" stroke-opacity="${opacity}" stroke-linejoin="round" stroke-linecap="round" points="${coordsStr}" />`
      );

      route.stops.forEach((stop) => {
        const p = project(stop.lat, stop.lng);
        parts.push(`
          <g opacity="${isFocusedRoute ? 1 : 0.35}">
            <circle cx="${p.x}" cy="${p.y}" r="5.5" fill="#e2e8f0" stroke="${route.color}" stroke-width="2.5" />
            <text x="${p.x + 8}" y="${p.y - 7}" fill="#cbd5e1" font-size="10.5" font-weight="600">${stop.code}</text>
            <title>${stop.name} (${route.code})</title>
          </g>
        `);
      });
    });

    // Draw live buses
    buses.forEach((bus) => {
      const p = project(bus.position.lat, bus.position.lng);
      const isSelected = bus.id === state.selectedBusId;

      parts.push(`
        <g class="map-bus-group" data-bus-id="${bus.id}">
          ${
            isSelected
              ? `<circle cx="${p.x}" cy="${p.y}" r="18" fill="${bus.routeColor}" fill-opacity="0.24" stroke="#38bdf8" stroke-width="2" />`
              : ''
          }
          <circle cx="${p.x}" cy="${p.y}" r="10" fill="${bus.routeColor}" stroke="#ffffff" stroke-width="2.2" />
          <text x="${p.x}" y="${p.y + 3.5}" text-anchor="middle" fill="#ffffff" font-size="8.5" font-weight="800">${bus.routeCode}</text>
          <rect x="${p.x - 28}" y="${p.y + 13}" width="56" height="16" rx="4" fill="#0f172a" fill-opacity="0.88" stroke="${isSelected ? '#38bdf8' : '#334155'}" />
          <text x="${p.x}" y="${p.y + 24}" text-anchor="middle" fill="#f8fafc" font-size="9.5" font-weight="700">${bus.id}</text>
          <title>${bus.label} (${bus.routeName}) — ${bus.speed.currentKmh} km/h · ${bus.occupancy.occupancyPercent}% full</title>
        </g>
      `);
    });

    el.campusMap.innerHTML = parts.join('');

    el.campusMap.querySelectorAll('.map-bus-group').forEach((node) => {
      node.addEventListener('click', () => {
        state.selectedBusId = node.dataset.busId;
        loadDashboardData();
      });
    });
  }

  function renderSelectedBusCards() {
    const bus = state.selectedBusDetail;
    if (!bus) {
      el.cardNextStop.textContent = 'No bus selected';
      return;
    }

    // Card 1: Next Stop & ETA
    el.cardSourceBadge.textContent =
      bus.telemetrySource === 'live' ? 'Live GPS' : 'Simulated Feed';
    el.cardSourceBadge.className =
      bus.telemetrySource === 'live' ? 'badge badge-info' : 'badge badge-muted';

    if (bus.nextStop) {
      el.cardNextStop.textContent = `${bus.nextStop.code} · ${bus.nextStop.name}`;
      el.cardNextEta.textContent = bus.nextStop.etaText;
      el.cardNextDistance.textContent = `${formatDistance(bus.nextStop.distanceMeters)} away`;
      el.cardNextClock.textContent = `Est. arrival ${formatClock(bus.nextStop.estimatedArrival)}`;
    }

    // Card 2: Speed & Route Progress
    el.cardProgressPct.textContent = `${bus.progress.percent}%`;
    el.cardSpeed.textContent = bus.speed.isDwelling
      ? `Dwelling (${bus.speed.dwellRemainingSeconds}s)`
      : `${bus.speed.currentKmh} km/h (nom ${bus.speed.nominalKmh})`;
    el.cardProgressBar.style.width = `${bus.progress.percent}%`;
    el.cardProgressBar.style.background = bus.routeColor;
    el.cardDistanceSummary.textContent = `${formatDistance(bus.progress.distanceTraveledMeters)} traveled · ${formatDistance(bus.progress.distanceRemainingMeters)} remaining`;

    // Card 3: Occupancy & Load
    const occStyle = getOccupancyColor(bus.occupancy.level);
    el.cardLoadBadge.className = occStyle.badge;
    el.cardLoadBadge.textContent = bus.occupancy.label;
    el.cardOccupancyPct.textContent = `${bus.occupancy.occupancyPercent}%`;
    el.cardOccupancyBar.style.width = `${bus.occupancy.occupancyPercent}%`;
    el.cardOccupancyBar.style.background = occStyle.bar;
    el.cardOccupancyDetail.textContent = `${bus.occupancy.passengers} / ${bus.occupancy.capacity} passengers · ${bus.occupancy.availableSeats} seats free`;

    // Card 4: Schedule & Telemetry
    el.cardDelayBadge.className = getDelayBadgeClass(bus.delay.status);
    el.cardDelayBadge.textContent = bus.delay.label;
    el.cardBusTitle.textContent = `${bus.label} (${bus.plate})`;
    el.cardRouteName.textContent = bus.routeName;
    el.cardCoords.textContent = `GPS ${bus.position.lat.toFixed(5)}, ${bus.position.lng.toFixed(5)} · Heading ${bus.position.bearingDegrees}°`;
  }

  function renderStopTimeline() {
    const bus = state.selectedBusDetail;
    if (!bus || !bus.stopSchedule.length) {
      el.timelineBusPill.textContent = 'No bus';
      el.stopTimeline.innerHTML = '<div class="empty-state">Select an active bus to view stop-by-stop ETAs.</div>';
      return;
    }

    el.timelineBusPill.textContent = `${bus.id} · ${bus.routeCode}`;
    el.timelineSubtitle.textContent = `Live schedule for ${bus.label} (${bus.stopSchedule.length} stops)`;

    el.stopTimeline.innerHTML = bus.stopSchedule
      .map((stop) => {
        let statusPill = '<span class="badge badge-muted">Upcoming</span>';
        if (stop.status === 'departed') {
          statusPill = '<span class="badge badge-success">Departed</span>';
        } else if (stop.status === 'at-stop') {
          statusPill = '<span class="badge badge-warning">At Stop</span>';
        } else if (stop.status === 'next') {
          statusPill = '<span class="badge badge-info">Next Stop</span>';
        }

        const delayTxt =
          stop.delayMinutes > 0.4
            ? `+${stop.delayMinutes}m`
            : stop.delayMinutes < -0.4
              ? `${stop.delayMinutes}m`
              : 'On time';

        return `
          <div class="timeline-row ${stop.status}">
            <div class="timeline-rail">
              <span class="timeline-node" aria-hidden="true"></span>
            </div>
            <div class="stop-name-wrap">
              <span class="stop-code-badge">${stop.code}</span>
              <div>
                <div class="stop-name">${stop.name}</div>
                <div class="panel-hint">${stop.status === 'departed' ? 'Completed' : `${formatDistance(stop.distanceMeters)} away`}</div>
              </div>
            </div>
            <div class="stop-cell">${statusPill}</div>
            <div class="stop-cell">
              <span class="stop-eta-strong">${stop.etaText}</span>
              <span>Est ${formatClock(stop.estimatedArrival)}</span>
            </div>
            <div class="stop-cell">
              <span>Sched ${formatClock(stop.scheduledArrival)}</span>
              <div>${delayTxt}</div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Event Listeners
  el.refreshBtn.addEventListener('click', loadDashboardData);
  el.retryBtn.addEventListener('click', loadDashboardData);

  el.toggleSimBtn.addEventListener('click', async () => {
    if (!state.overview) return;
    try {
      await fetchJson('/api/simulation/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused: !state.overview.simulation.paused })
      });
      await loadDashboardData();
    } catch (err) {
      showError(err.message);
    }
  });

  el.speedSelect.addEventListener('change', async (e) => {
    try {
      await fetchJson('/api/simulation/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speedMultiplier: Number(e.target.value) })
      });
      await loadDashboardData();
    } catch (err) {
      showError(err.message);
    }
  });

  el.delayBtn.addEventListener('click', async () => {
    if (!state.selectedBusId) return;
    try {
      await fetchJson('/api/simulation/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          injectDelayBusId: state.selectedBusId,
          delaySeconds: 180
        })
      });
      await loadDashboardData();
    } catch (err) {
      showError(err.message);
    }
  });

  // Start initial fetch and live polling loop
  loadDashboardData();
  state.pollTimer = setInterval(loadDashboardData, POLL_INTERVAL_MS);
})();
