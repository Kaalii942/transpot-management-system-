/**
 * Real-time transit calculation engine.
 *
 * Computes geospatial distances, route progress percentages, stop-by-stop
 * dynamic ETAs, delay status relative to schedule, and passenger occupancy metrics.
 */

const EARTH_RADIUS_METERS = 6371000;

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance between two GPS coordinates in meters.
 */
function haversineDistanceMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Precomputes polyline segment lengths, cumulative stop distances, and
 * total route distance for a configured route.
 * For loop routes, adds a closing leg from the last stop back to stop 0.
 */
function buildRouteMetrics(route) {
  const stops = route.stops || [];
  const pathPoints = route.isLoop && stops.length > 1 ? [...stops, stops[0]] : [...stops];
  const segments = [];
  const cumulativeStopDistances = [0];

  let totalDistanceMeters = 0;

  for (let i = 0; i < pathPoints.length - 1; i++) {
    const from = pathPoints[i];
    const to = pathPoints[i + 1];
    const lengthMeters = haversineDistanceMeters(from.lat, from.lng, to.lat, to.lng);

    segments.push({
      index: i,
      fromStopIndex: i,
      toStopIndex: i + 1 < stops.length ? i + 1 : 0,
      from,
      to,
      lengthMeters,
      startDistanceMeters: totalDistanceMeters,
      endDistanceMeters: totalDistanceMeters + lengthMeters
    });

    totalDistanceMeters += lengthMeters;
    if (i + 1 < stops.length) {
      cumulativeStopDistances.push(totalDistanceMeters);
    }
  }

  const totalScheduledMinutes =
    stops.length > 0
      ? stops[stops.length - 1].scheduledOffsetMinutes +
        (route.isLoop ? 2.5 : 0)
      : 0;

  return {
    ...route,
    segments,
    cumulativeStopDistances,
    totalDistanceMeters,
    totalDistanceKm: Number((totalDistanceMeters / 1000).toFixed(2)),
    totalScheduledSeconds: Math.round(totalScheduledMinutes * 60)
  };
}

/**
 * Interpolates a GPS position along a route polyline given a distance in meters.
 */
function getPositionAtDistance(routeMetrics, distanceMeters) {
  const { segments, totalDistanceMeters, stops } = routeMetrics;
  if (!segments.length) {
    const fallback = stops[0] || { lat: 0, lng: 0 };
    return {
      lat: fallback.lat,
      lng: fallback.lng,
      segmentIndex: 0,
      segmentFraction: 0,
      distanceMeters: 0,
      bearingDegrees: 0
    };
  }

  const clamped = Math.max(0, Math.min(distanceMeters, totalDistanceMeters));

  for (const seg of segments) {
    if (clamped <= seg.endDistanceMeters || seg.index === segments.length - 1) {
      const fraction =
        seg.lengthMeters > 0
          ? Math.max(0, Math.min(1, (clamped - seg.startDistanceMeters) / seg.lengthMeters))
          : 0;

      const lat = seg.from.lat + (seg.to.lat - seg.from.lat) * fraction;
      const lng = seg.from.lng + (seg.to.lng - seg.from.lng) * fraction;
      const bearingDegrees = computeBearing(seg.from.lat, seg.from.lng, seg.to.lat, seg.to.lng);

      return {
        lat,
        lng,
        segmentIndex: seg.index,
        segmentFraction: fraction,
        distanceMeters: clamped,
        bearingDegrees
      };
    }
  }

  const last = segments[segments.length - 1];
  return {
    lat: last.to.lat,
    lng: last.to.lng,
    segmentIndex: last.index,
    segmentFraction: 1,
    distanceMeters: totalDistanceMeters,
    bearingDegrees: 0
  };
}

function computeBearing(lat1, lng1, lat2, lng2) {
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const dLambda = toRadians(lng2 - lng1);

  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);

  const theta = Math.atan2(y, x);
  return Math.round(((theta * 180) / Math.PI + 360) % 360);
}

/**
 * Projects an arbitrary live GPS coordinate (lat, lng) onto the closest
 * segment of the route polyline to compute traveled distance and progress.
 * Uses local equirectangular projection for accurate segment orthogonal projection.
 */
function projectBusOntoRoute(lat, lng, routeMetrics) {
  const { segments, totalDistanceMeters } = routeMetrics;
  if (!segments.length) {
    return {
      distanceTraveledMeters: 0,
      progressPercent: 0,
      segmentIndex: 0,
      nextStopIndex: 0,
      crossTrackErrorMeters: 0
    };
  }

  let best = {
    distanceSq: Infinity,
    segmentIndex: 0,
    fraction: 0,
    distanceAlongMeters: 0,
    crossTrackErrorMeters: 0
  };

  // Convert degrees to approximate local meters near the route latitude
  const refLatRad = toRadians(lat);
  const metersPerDegLat = 111132.92;
  const metersPerDegLng = 111412.84 * Math.cos(refLatRad);

  const px = lng * metersPerDegLng;
  const py = lat * metersPerDegLat;

  for (const seg of segments) {
    const ax = seg.from.lng * metersPerDegLng;
    const ay = seg.from.lat * metersPerDegLat;
    const bx = seg.to.lng * metersPerDegLng;
    const by = seg.to.lat * metersPerDegLat;

    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;

    let t = 0;
    if (abLenSq > 0) {
      t = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
      t = Math.max(0, Math.min(1, t));
    }

    const projX = ax + t * abx;
    const projY = ay + t * aby;
    const dx = px - projX;
    const dy = py - projY;
    const distSq = dx * dx + dy * dy;

    if (distSq < best.distanceSq) {
      best = {
        distanceSq: distSq,
        segmentIndex: seg.index,
        fraction: t,
        distanceAlongMeters: seg.startDistanceMeters + t * seg.lengthMeters,
        crossTrackErrorMeters: Math.round(Math.sqrt(distSq))
      };
    }
  }

  const progressPercent =
    totalDistanceMeters > 0
      ? Number(((best.distanceAlongMeters / totalDistanceMeters) * 100).toFixed(1))
      : 0;

  const activeSegment = segments[best.segmentIndex];

  return {
    distanceTraveledMeters: Math.round(best.distanceAlongMeters),
    distanceRemainingMeters: Math.max(0, Math.round(totalDistanceMeters - best.distanceAlongMeters)),
    progressPercent: Math.max(0, Math.min(100, progressPercent)),
    segmentIndex: best.segmentIndex,
    segmentFraction: best.fraction,
    currentSegment: activeSegment,
    nextStopIndex: activeSegment.toStopIndex,
    crossTrackErrorMeters: best.crossTrackErrorMeters
  };
}

/**
 * Classifies passenger load into occupancy percentage and operational level.
 */
function calculateOccupancy(passengerCount, capacity) {
  const safeCapacity = Math.max(1, capacity || 40);
  const safePassengers = Math.max(0, Math.min(safeCapacity + 10, Math.round(passengerCount || 0)));
  const percent = Math.min(100, Math.round((safePassengers / safeCapacity) * 100));

  let level = 'low';
  let label = 'Seats Available';

  if (percent >= 90) {
    level = 'crowded';
    label = 'Standing Room Only';
  } else if (percent >= 70) {
    level = 'high';
    label = 'Filling Up';
  } else if (percent >= 40) {
    level = 'moderate';
    label = 'Moderate Load';
  }

  return {
    passengers: safePassengers,
    capacity: safeCapacity,
    availableSeats: Math.max(0, safeCapacity - safePassengers),
    occupancyPercent: percent,
    level,
    label
  };
}

/**
 * Estimates scheduled elapsed seconds for a given distance along the route
 * by interpolating between stop scheduled offsets.
 */
function getScheduledSecondsAtDistance(routeMetrics, distanceMeters) {
  const { segments, stops, totalScheduledSeconds } = routeMetrics;
  if (!segments.length || !stops.length) return 0;

  for (const seg of segments) {
    if (distanceMeters <= seg.endDistanceMeters || seg.index === segments.length - 1) {
      const fraction =
        seg.lengthMeters > 0
          ? Math.max(0, Math.min(1, (distanceMeters - seg.startDistanceMeters) / seg.lengthMeters))
          : 0;

      const startSec = (stops[seg.fromStopIndex]?.scheduledOffsetMinutes || 0) * 60;
      const endSec =
        seg.toStopIndex === 0 && routeMetrics.isLoop
          ? totalScheduledSeconds
          : (stops[seg.toStopIndex]?.scheduledOffsetMinutes || 0) * 60;

      return startSec + (endSec - startSec) * fraction;
    }
  }

  return totalScheduledSeconds;
}

/**
 * Computes schedule adherence / delay status by comparing actual elapsed trip
 * time against the expected schedule time at the bus's current route distance.
 */
function calculateDelayStatus(bus, routeMetrics, projection, nowMs) {
  const actualElapsedSec = Math.max(0, (nowMs - bus.tripStartTimeMs) / 1000);
  const scheduledSecAtPos = getScheduledSecondsAtDistance(
    routeMetrics,
    projection.distanceTraveledMeters
  );

  // Positive delay means running behind schedule; negative means ahead.
  const delaySeconds = Math.round(actualElapsedSec - scheduledSecAtPos + (bus.manualDelaySeconds || 0));
  const delayMinutes = Number((delaySeconds / 60).toFixed(1));

  let status = 'on-time';
  let label = 'On Time';

  if (delaySeconds >= 180) {
    status = 'delayed';
    label = `Delayed ${Math.round(delayMinutes)}m`;
  } else if (delaySeconds >= 60) {
    status = 'minor-delay';
    label = `Minor Delay +${Math.round(delayMinutes)}m`;
  } else if (delaySeconds <= -60) {
    status = 'ahead';
    label = `Ahead ${Math.abs(Math.round(delayMinutes))}m`;
  }

  return {
    delaySeconds,
    delayMinutes,
    status,
    label
  };
}

/**
 * Formats seconds into compact human-readable ETA text (e.g., "Arriving", "45s", "3m 20s").
 */
function formatEtaText(seconds) {
  if (seconds <= 15) return 'Arriving now';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const remSec = Math.round(seconds % 60);
  if (mins >= 10 || remSec === 0) return `${mins} min`;
  return `${mins}m ${remSec}s`;
}

/**
 * Dynamically calculates stop-by-stop schedules, real-time ETAs, distances,
 * and next-stop metrics for a bus along its route.
 */
function calculateDynamicSchedule(bus, routeMetrics, projection, delayInfo, nowMs) {
  const { stops, segments, totalDistanceMeters } = routeMetrics;
  const currentSegIdx = projection.segmentIndex;

  // Use a realistic effective travel speed for ETA projection:
  // if the bus is currently dwelling at a stop (speed < 4 km/h), fall back to
  // the route's nominal speed modulated by traffic/delay factor.
  const liveSpeedKmh = bus.speedKmh || 0;
  const effectiveSpeedKmh =
    liveSpeedKmh >= 6
      ? liveSpeedKmh * 0.65 + routeMetrics.nominalSpeedKmh * 0.35
      : routeMetrics.nominalSpeedKmh * (bus.speedFactor || 1);

  const effectiveSpeedMps = Math.max(2.5, (effectiveSpeedKmh * 1000) / 3600);
  const remainingDwellSec = bus.dwellRemainingSeconds || 0;

  const stopSchedule = stops.map((stop, idx) => {
    const scheduledTimeMs = bus.tripStartTimeMs + stop.scheduledOffsetMinutes * 60 * 1000;
    const stopDistanceMeters = routeMetrics.cumulativeStopDistances[idx] ?? 0;

    // Determine if the bus is currently dwelling right at this stop
    const isAtThisStop =
      bus.isDwelling &&
      bus.dwellingStopIndex === idx;

    // Determine whether this stop is already behind the bus on the current trip
    const hasPassed =
      !isAtThisStop &&
      (idx < currentSegIdx || (idx === currentSegIdx && projection.segmentFraction > 0.03));

    if (isAtThisStop) {
      return {
        stopIndex: idx,
        id: stop.id,
        code: stop.code,
        name: stop.name,
        lat: stop.lat,
        lng: stop.lng,
        status: 'at-stop',
        distanceMeters: 0,
        etaSeconds: 0,
        etaText: `Boarding (${Math.ceil(remainingDwellSec)}s)`,
        scheduledArrival: new Date(scheduledTimeMs).toISOString(),
        estimatedArrival: new Date(nowMs).toISOString(),
        delayMinutes: delayInfo.delayMinutes
      };
    }

    if (hasPassed && !(routeMetrics.isLoop && idx === 0 && currentSegIdx === segments.length - 1)) {
      // Already departed earlier in this trip
      const estimatedPassedMs = scheduledTimeMs + delayInfo.delaySeconds * 1000;
      return {
        stopIndex: idx,
        id: stop.id,
        code: stop.code,
        name: stop.name,
        lat: stop.lat,
        lng: stop.lng,
        status: 'departed',
        distanceMeters: 0,
        etaSeconds: 0,
        etaText: 'Departed',
        scheduledArrival: new Date(scheduledTimeMs).toISOString(),
        estimatedArrival: new Date(estimatedPassedMs).toISOString(),
        delayMinutes: delayInfo.delayMinutes
      };
    }

    // Upcoming stop (or loop return to stop 0 on final leg)
    let distanceToStopMeters = 0;
    let intermediateDwellSec = remainingDwellSec;

    if (routeMetrics.isLoop && idx === 0 && currentSegIdx === segments.length - 1) {
      distanceToStopMeters = Math.max(0, totalDistanceMeters - projection.distanceTraveledMeters);
    } else {
      distanceToStopMeters = Math.max(0, stopDistanceMeters - projection.distanceTraveledMeters);
      // Add expected dwell time for every intermediate stop before this target stop
      const firstIntermediateIdx = currentSegIdx + 1;
      for (let k = firstIntermediateIdx; k < idx; k++) {
        intermediateDwellSec += stops[k]?.dwellSeconds || 20;
      }
    }

    const travelSeconds = distanceToStopMeters / effectiveSpeedMps;
    const etaSeconds = Math.max(0, Math.round(travelSeconds + intermediateDwellSec));
    const etaTimeMs = nowMs + etaSeconds * 1000;
    const stopDelayMin = Number(((etaTimeMs - scheduledTimeMs) / 60000).toFixed(1));

    const isNext = idx === projection.nextStopIndex;

    return {
      stopIndex: idx,
      id: stop.id,
      code: stop.code,
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
      status: isNext ? 'next' : 'upcoming',
      distanceMeters: Math.round(distanceToStopMeters),
      etaSeconds,
      etaText: formatEtaText(etaSeconds),
      scheduledArrival: new Date(scheduledTimeMs).toISOString(),
      estimatedArrival: new Date(etaTimeMs).toISOString(),
      delayMinutes: stopDelayMin
    };
  });

  // Identify the next stop summary card data
  const nextStopEntry =
    stopSchedule.find((s) => s.status === 'at-stop') ||
    stopSchedule.find((s) => s.status === 'next') ||
    stopSchedule.find((s) => s.status === 'upcoming') ||
    stopSchedule[0];

  return {
    stopSchedule,
    nextStop: nextStopEntry
      ? {
          id: nextStopEntry.id,
          code: nextStopEntry.code,
          name: nextStopEntry.name,
          status: nextStopEntry.status,
          distanceMeters: nextStopEntry.distanceMeters,
          etaSeconds: nextStopEntry.etaSeconds,
          etaText: nextStopEntry.etaText,
          estimatedArrival: nextStopEntry.estimatedArrival
        }
      : null
  };
}

/**
 * Produces the complete real-time enriched view of a bus by combining
 * its raw telemetry with route geometry, ETAs, occupancy, and delay status.
 */
function evaluateBusTelemetry(bus, routeMetrics, nowMs = Date.now()) {
  const projection = projectBusOntoRoute(bus.lat, bus.lng, routeMetrics);
  const occupancy = calculateOccupancy(bus.passengerCount, bus.capacity);
  const delay = calculateDelayStatus(bus, routeMetrics, projection, nowMs);
  const schedule = calculateDynamicSchedule(bus, routeMetrics, projection, delay, nowMs);

  return {
    id: bus.id,
    label: bus.label,
    plate: bus.plate,
    routeId: routeMetrics.id,
    routeCode: routeMetrics.code,
    routeName: routeMetrics.name,
    routeColor: routeMetrics.color,
    telemetrySource: bus.telemetrySource || 'simulated',
    lastTelemetryAt: new Date(bus.lastTelemetryMs || nowMs).toISOString(),
    position: {
      lat: Number(bus.lat.toFixed(6)),
      lng: Number(bus.lng.toFixed(6)),
      bearingDegrees: bus.bearingDegrees || 0
    },
    speed: {
      currentKmh: Number((bus.speedKmh || 0).toFixed(1)),
      nominalKmh: routeMetrics.nominalSpeedKmh,
      isDwelling: Boolean(bus.isDwelling),
      dwellRemainingSeconds: Math.ceil(bus.dwellRemainingSeconds || 0)
    },
    progress: {
      percent: projection.progressPercent,
      distanceTraveledMeters: projection.distanceTraveledMeters,
      distanceRemainingMeters: projection.distanceRemainingMeters,
      totalRouteMeters: Math.round(routeMetrics.totalDistanceMeters),
      currentSegmentIndex: projection.segmentIndex,
      crossTrackErrorMeters: projection.crossTrackErrorMeters
    },
    occupancy,
    delay,
    nextStop: schedule.nextStop,
    stopSchedule: schedule.stopSchedule
  };
}

module.exports = {
  haversineDistanceMeters,
  buildRouteMetrics,
  getPositionAtDistance,
  projectBusOntoRoute,
  calculateOccupancy,
  calculateDelayStatus,
  calculateDynamicSchedule,
  evaluateBusTelemetry,
  formatEtaText
};
