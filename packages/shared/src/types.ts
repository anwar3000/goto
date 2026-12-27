/** Entities that travel through sync. GPS points and media blobs have their own channels. */
export type EntityType = 'poi' | 'category' | 'trip' | 'track' | 'stop' | 'media' | 'nav' | 'settings';
export const ENTITY_TYPES: EntityType[] = ['poi', 'category', 'trip', 'track', 'stop', 'media', 'nav', 'settings'];

export interface LatLon { lat: number; lon: number }

export interface Poi extends LatLon {
  id: string;
  name: string;
  shortName?: string;
  address?: string;
  country?: string;
  region?: string;
  city?: string;
  description?: string;
  notes?: string;
  /** Folders this place appears in. One place, many folders, never a copy. Empty = Uncategorized. */
  categoryIds: string[];
  tags: string[];
  favorite: boolean;
  icon?: string;
  color?: string;
  website?: string;
  phone?: string;
  /** Google's id of the place, the one thing Google allows to be kept. */
  googleId?: string;
  /** GPS accuracy in metres when captured from the device. */
  accuracy?: number;
  source?: 'gps' | 'manual' | 'link' | 'search' | 'map' | 'import' | 'stop';
  order?: number;
  createdAt: number;
}

export interface Category {
  id: string;
  name: string;
  parentId: string | null;
  order: number;
  icon?: string;
  color?: string;
  hidden?: boolean;
}

export interface TripStop extends LatLon { id: string; name: string; poiId?: string; note?: string }

export interface Trip {
  id: string;
  name: string;
  notes?: string;
  stops: TripStop[];
  /** Cached result of the last route calculation; cleared when stops change. */
  route?: { distance: number; duration: number; polyline: string; provider: string; /** metres from each stop to the next */ legs?: number[] };
  createdAt: number;
}

/** One continuous journey. Points are stored separately and are append-only. */
export interface Track {
  id: string;
  name?: string;
  startedAt: number;
  endedAt: number | null;
  /** Minutes east of UTC where the journey started, so "the day" stays the local day forever. */
  tzOffset: number;
  /** recording: live. raw: closed, statistics not derived yet. done: statistics derived. */
  status: 'recording' | 'raw' | 'done';
  source: 'android' | 'web' | 'import';
  distance: number;
  movingMs: number;
  maxSpeed: number;
  pointCount: number;
  bbox?: [number, number, number, number];
  start?: LatLon;
  end?: LatLon;
  startPlace?: string;
  endPlace?: string;
  countries?: string[];
  cities?: string[];
}

export interface TrackPoint extends LatLon {
  t: number;
  /** m/s, null when the receiver did not report one */
  speed: number | null;
  heading: number | null;
  acc: number | null;
  alt: number | null;
}
/** Wire format for points: [t, lat, lon, speed, heading, acc, alt] */
export type PackedPoint = [number, number, number, number | null, number | null, number | null, number | null];
export const packPoint = (p: TrackPoint): PackedPoint => [p.t, p.lat, p.lon, p.speed, p.heading, p.acc, p.alt];
export const unpackPoint = (a: PackedPoint): TrackPoint => ({ t: a[0], lat: a[1], lon: a[2], speed: a[3], heading: a[4], acc: a[5], alt: a[6] });

export interface Stop extends LatLon {
  id: string;
  trackId: string;
  arriveAt: number;
  /** null = still there, or departure was never recorded */
  departAt: number | null;
  tzOffset: number;
  name?: string;
  address?: string;
  city?: string;
  country?: string;
  poiId?: string;
}

export interface Media {
  id: string;
  poiId?: string;
  kind: 'photo' | 'audio';
  mime: string;
  size: number;
  createdAt: number;
}

export interface NavHistory extends LatLon {
  id: string; name: string; poiId?: string; startedAt: number; endedAt?: number; distance?: number; arrived?: boolean;
}

export interface RouteChoice { prefer: 'fastest' | 'wide'; avoidTolls: boolean; avoidNarrow: boolean }

export interface Settings {
  id: 'settings';
  units: 'km' | 'mi';
  stopMinutes: number;
  splitMinutes: number;
  voice: boolean;
  routingProvider: 'osrm' | 'graphhopper' | 'valhalla';
  /** Your own servers, when you run them. Empty = the built-in public ones. */
  endpoints?: { osrm?: string; valhalla?: string; graphhopper?: string; photon?: string; nominatim?: string; overpass?: string };
  /** Keys the user typed in. Stored on their devices and their own server only. */
  keys?: { google?: string; graphhopper?: string };
  /** What a good route is for this driver. Used for planning and whenever the route is worked out again. */
  routeChoice?: RouteChoice;
  /** Where to look for places: 0 = the part of the map in view, otherwise kilometres around the user. */
  searchKm?: 0 | 25 | 100 | 200 | 300;
  /** Look up street addresses for stops (sends each stop's coordinates to the address service). */
  lookupAddresses: boolean;
  /** Show Google's photos of places. Off until the user turns it on, because Google may charge for them. */
  googlePhotos?: boolean;
}
export const DEFAULT_SETTINGS: Settings = { id: 'settings', units: 'km', stopMinutes: 5, splitMinutes: 30, voice: true, lookupAddresses: true, routingProvider: 'osrm' };

export interface EntityMap {
  poi: Poi; category: Category; trip: Trip; track: Track; stop: Stop; media: Media; nav: NavHistory; settings: Settings;
}

export interface Rec<T = unknown> {
  type: EntityType;
  id: string;
  updatedAt: number;
  deleted: boolean;
  data: T;
}
