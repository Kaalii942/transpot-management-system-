/**
 * Configurable university campus transit routes, stop coordinates,
 * and initial fleet definitions.
 *
 * No database is required: edit coordinates, dwell times, speeds,
 * or fleet assignments directly in this file.
 */

const ROUTES = [
  {
    id: 'red-loop',
    code: 'R1',
    name: 'Red Line — Main Campus Loop',
    color: '#ef4444',
    description: 'High-frequency circular shuttle linking academic quads, library, and residence halls.',
    nominalSpeedKmh: 24,
    frequencyMinutes: 10,
    isLoop: true,
    stops: [
      {
        id: 'stop-main-gate',
        code: 'MG',
        name: 'Main Campus Gate',
        lat: 37.4242,
        lng: -122.1705,
        dwellSeconds: 20,
        scheduledOffsetMinutes: 0
      },
      {
        id: 'stop-eng-quad',
        code: 'EQ',
        name: 'Engineering Quad',
        lat: 37.4278,
        lng: -122.1738,
        dwellSeconds: 25,
        scheduledOffsetMinutes: 2.5
      },
      {
        id: 'stop-library',
        code: 'CL',
        name: 'Central Library',
        lat: 37.4306,
        lng: -122.1702,
        dwellSeconds: 30,
        scheduledOffsetMinutes: 5.0
      },
      {
        id: 'stop-student-union',
        code: 'SU',
        name: 'Student Union Plaza',
        lat: 37.4314,
        lng: -122.1649,
        dwellSeconds: 30,
        scheduledOffsetMinutes: 7.5
      },
      {
        id: 'stop-science',
        code: 'SC',
        name: 'Science & Research Complex',
        lat: 37.4282,
        lng: -122.1618,
        dwellSeconds: 20,
        scheduledOffsetMinutes: 10.0
      },
      {
        id: 'stop-res-halls',
        code: 'RH',
        name: 'West Residence Halls',
        lat: 37.4246,
        lng: -122.1642,
        dwellSeconds: 25,
        scheduledOffsetMinutes: 12.5
      },
      {
        id: 'stop-athletics',
        code: 'AC',
        name: 'Athletic & Recreation Center',
        lat: 37.4228,
        lng: -122.1676,
        dwellSeconds: 20,
        scheduledOffsetMinutes: 14.5
      }
    ]
  },
  {
    id: 'blue-express',
    code: 'B2',
    name: 'Blue Line — North & Medical Express',
    color: '#3b82f6',
    description: 'Express corridor connecting North Parking, Innovation Labs, and Medical Center.',
    nominalSpeedKmh: 28,
    frequencyMinutes: 12,
    isLoop: false,
    stops: [
      {
        id: 'stop-north-park',
        code: 'NP',
        name: 'North Commuter Hub',
        lat: 37.4368,
        lng: -122.1745,
        dwellSeconds: 25,
        scheduledOffsetMinutes: 0
      },
      {
        id: 'stop-innovation',
        code: 'IL',
        name: 'Innovation Labs',
        lat: 37.4352,
        lng: -122.1695,
        dwellSeconds: 20,
        scheduledOffsetMinutes: 2.2
      },
      {
        id: 'stop-med-center',
        code: 'MC',
        name: 'University Medical Center',
        lat: 37.4335,
        lng: -122.1632,
        dwellSeconds: 30,
        scheduledOffsetMinutes: 4.8
      },
      {
        id: 'stop-biotech',
        code: 'BT',
        name: 'Biotech Pavilion',
        lat: 37.4318,
        lng: -122.1668,
        dwellSeconds: 20,
        scheduledOffsetMinutes: 6.8
      },
      {
        id: 'stop-grad-housing',
        code: 'GH',
        name: 'Graduate Housing Commons',
        lat: 37.4298,
        lng: -122.1726,
        dwellSeconds: 25,
        scheduledOffsetMinutes: 9.2
      },
      {
        id: 'stop-library-b',
        code: 'CL',
        name: 'Central Library',
        lat: 37.4306,
        lng: -122.1702,
        dwellSeconds: 20,
        scheduledOffsetMinutes: 11.0
      }
    ]
  },
  {
    id: 'emerald-shuttle',
    code: 'E3',
    name: 'Emerald Line — East Dorms & Transit',
    color: '#10b981',
    description: 'Connects Downtown Rail Station with East Dorms, Arts District, and Research Park.',
    nominalSpeedKmh: 22,
    frequencyMinutes: 15,
    isLoop: false,
    stops: [
      {
        id: 'stop-rail-station',
        code: 'TS',
        name: 'Downtown Transit Station',
        lat: 37.4215,
        lng: -122.1578,
        dwellSeconds: 30,
        scheduledOffsetMinutes: 0
      },
      {
        id: 'stop-east-dorms',
        code: 'ED',
        name: 'East Campus Dormitories',
        lat: 37.4244,
        lng: -122.1592,
        dwellSeconds: 25,
        scheduledOffsetMinutes: 2.5
      },
      {
        id: 'stop-arts',
        code: 'AH',
        name: 'Arts & Humanities Hall',
        lat: 37.4268,
        lng: -122.1624,
        dwellSeconds: 20,
        scheduledOffsetMinutes: 5.0
      },
      {
        id: 'stop-dining',
        code: 'DC',
        name: 'Central Dining Commons',
        lat: 37.4292,
        lng: -122.1658,
        dwellSeconds: 25,
        scheduledOffsetMinutes: 7.5
      },
      {
        id: 'stop-eng-e',
        code: 'EQ',
        name: 'Engineering Quad',
        lat: 37.4278,
        lng: -122.1738,
        dwellSeconds: 20,
        scheduledOffsetMinutes: 10.5
      },
      {
        id: 'stop-research-park',
        code: 'RP',
        name: 'South Research Park',
        lat: 37.4226,
        lng: -122.1742,
        dwellSeconds: 25,
        scheduledOffsetMinutes: 13.5
      }
    ]
  }
];

/**
 * Initial active fleet configuration.
 * Buses start staggered across routes so live monitoring works immediately on startup.
 */
const INITIAL_BUSES = [
  {
    id: 'BUS-101',
    label: 'Shuttle 101',
    plate: 'UNI-101A',
    routeId: 'red-loop',
    capacity: 45,
    initialProgress: 0.14,
    initialPassengers: 18,
    speedFactor: 1.02
  },
  {
    id: 'BUS-102',
    label: 'Shuttle 102',
    plate: 'UNI-102B',
    routeId: 'red-loop',
    capacity: 45,
    initialProgress: 0.62,
    initialPassengers: 34,
    speedFactor: 0.91
  },
  {
    id: 'BUS-201',
    label: 'Express 201',
    plate: 'UNI-201X',
    routeId: 'blue-express',
    capacity: 52,
    initialProgress: 0.28,
    initialPassengers: 27,
    speedFactor: 1.0
  },
  {
    id: 'BUS-202',
    label: 'Express 202',
    plate: 'UNI-202Y',
    routeId: 'blue-express',
    capacity: 52,
    initialProgress: 0.74,
    initialPassengers: 44,
    speedFactor: 0.84
  },
  {
    id: 'BUS-301',
    label: 'Connector 301',
    plate: 'UNI-301E',
    routeId: 'emerald-shuttle',
    capacity: 36,
    initialProgress: 0.42,
    initialPassengers: 12,
    speedFactor: 0.96
  }
];

module.exports = {
  ROUTES,
  INITIAL_BUSES
};
