/**
 * What it is like outside the visitor's own window: their time of day, where
 * the sun and moon stand for them, the season, and the weather.
 *
 * Where they are comes from the browser, if they let it say (the precise
 * place never leaves the page: the weather is asked for a place rounded to
 * about 10 km). Until then, or if they say no, the host's guess from their
 * address stands in.
 *
 * For trying things out, the address takes ?at=15:30 (or a full date),
 * ?sky=rain, ?tz=Asia/Shanghai and ?place=43.65,-79.38.
 */

export type Place = { lat: number; lon: number };
export type Weather = {
  /** 0 clear to 1 overcast */
  cloud: number;
  /** 0 dry to 1 pouring */
  rain: number;
  snow: number;
  fog: number;
  thunder: boolean;
  /** metres a second, and the direction it blows from */
  wind: number;
  from: number;
  temp: number;
  /** 0 bare ground to 1 covered */
  lying: number;
  wet: number;
  words: string;
};
export type Body = { az: number; up: number };
export type Now = {
  /** Hours on the visitor's clock */
  hours: number;
  sun: Body;
  moon: Body & { lit: number };
  /** Leaves on the trees, and how far they have turned */
  leaf: number;
  autumn: number;
  weather: Weather;
};

/* ------------------------------------------------------------- the weather */

const WORDS: Record<number, string> = {
  0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
  80: "showers", 81: "showers", 82: "heavy showers", 85: "snow showers", 86: "heavy snow showers",
  95: "thunderstorm", 96: "thunderstorm with hail", 99: "thunderstorm with hail",
};
const RAIN: Record<number, number> = {
  51: 0.15, 53: 0.22, 55: 0.32, 56: 0.2, 57: 0.3, 61: 0.35, 63: 0.6, 65: 1, 66: 0.4, 67: 0.7, 80: 0.45, 81: 0.65, 82: 1, 95: 0.85, 96: 0.9, 99: 1,
};
const SNOW: Record<number, number> = { 71: 0.3, 73: 0.6, 75: 1, 77: 0.3, 85: 0.5, 86: 0.9 };

type Report = {
  temperature_2m?: number;
  snow_depth?: number;
  weather_code?: number;
  cloud_cover?: number;
  visibility?: number;
  wind_speed_10m?: number;
  wind_direction_10m?: number;
};

function read(r: Report): Weather {
  const code = r.weather_code ?? 1;
  const rain = RAIN[code] ?? 0;
  const snow = SNOW[code] ?? 0;
  const fog = code === 45 || code === 48 ? 1 : Math.max(0, Math.min(0.32, (5000 - (r.visibility ?? 2e4)) / 9000));
  const least = code === 3 ? 0.9 : rain || snow ? 0.82 : 0;
  const temp = r.temperature_2m ?? 12;
  const depth = r.snow_depth ?? 0;
  const lying = Math.max(depth > 0.004 ? Math.min(1, 0.45 + depth * 8) : 0, snow * 0.6);
  return {
    cloud: Math.max(least, (r.cloud_cover ?? 30) / 100),
    rain, snow, fog,
    thunder: code >= 95,
    wind: r.wind_speed_10m ?? 3,
    from: r.wind_direction_10m ?? 270,
    temp, lying,
    wet: rain ? Math.min(1, 0.55 + rain) : lying && temp > 0 ? 0.5 : fog > 0.6 ? 0.25 : 0,
    words: WORDS[code] ?? "",
  };
}

const SAMPLES: Record<string, Report> = {
  clear: { weather_code: 0, cloud_cover: 3 },
  partly: { weather_code: 2, cloud_cover: 42 },
  cloudy: { weather_code: 3, cloud_cover: 100 },
  fog: { weather_code: 45, cloud_cover: 100, visibility: 300, wind_speed_10m: 1 },
  drizzle: { weather_code: 53, cloud_cover: 100 },
  rain: { weather_code: 63, cloud_cover: 100, wind_speed_10m: 5 },
  storm: { weather_code: 95, cloud_cover: 100, wind_speed_10m: 11 },
  snow: { weather_code: 73, cloud_cover: 100, temperature_2m: -4, snow_depth: 0.06 },
  frost: { weather_code: 0, cloud_cover: 5, temperature_2m: -8, snow_depth: 0.12 },
};

/* ------------------------------------------------------- the sun and moon */

const RAD = Math.PI / 180;
const turn = (deg: number) => ((deg % 360) + 360) % 360;

/** Where a point on the sky stands for someone at `place`, `d` days after noon on 1 January 2000. */
function stand(lon: number, lat: number, d: number, place: Place): Body {
  const e = (23.439 - 0.00000036 * d) * RAD;
  const l = lon * RAD;
  const b = lat * RAD;
  const ra = Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l));
  const dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l));
  const hour = turn(280.46061837 + 360.98564736629 * d + place.lon) * RAD - ra;
  const p = place.lat * RAD;
  const up = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(hour));
  const az = Math.atan2(-Math.sin(hour), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(hour));
  return { az: turn(az / RAD), up: up / RAD };
}

function heavens(at: Date, place: Place) {
  const d = at.getTime() / 86400000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const sunLon = 280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g);
  const m = (134.963 + 13.064993 * d) * RAD;
  const f = (93.272 + 13.22935 * d) * RAD;
  const moonLon = 218.316 + 13.176396 * d + 6.289 * Math.sin(m);
  const moonLat = 5.128 * Math.sin(f);
  const apart = Math.acos(Math.cos(moonLat * RAD) * Math.cos((moonLon - sunLon) * RAD));
  return {
    sun: stand(sunLon, 0, d, place),
    moon: { ...stand(moonLon, moonLat, d, place), lit: (1 - Math.cos(apart)) / 2 },
  };
}

const step = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/** Trees keep their leaves near the equator, and drop them in the local autumn elsewhere. */
function season(at: Date, lat: number) {
  const start = Date.UTC(at.getUTCFullYear(), 0, 1);
  let day = (at.getTime() - start) / 86400000;
  if (lat < 0) day = (day + 182) % 365;
  const cold = step(24, 38, Math.abs(lat));
  const late = (44 - Math.min(60, Math.abs(lat))) * 1.4; // spring comes earlier and autumn later further south
  const leaf = step(108 - late, 132 - late, day) * (1 - step(302 + late, 322 + late, day));
  const autumn = step(272 + late, 300 + late, day) * (day > 200 ? 1 : 0);
  return { leaf: 1 - cold * (1 - leaf), autumn: autumn * cold };
}

/* --------------------------------------------------------- the visitor's now */

function clockIn(zone: string | undefined, at: Date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return get("hour") + get("minute") / 60 + get("second") / 3600;
}

export type Watch = {
  now(): Now;
  /** Just the clock, cheaply, to the second */
  hours(): number;
  /** Ask the browser where they are, if that was to wait */
  locate(): void;
  stop(): void;
};

const KEPT = "visitor-place";
const round = (v: number, step: number) => Math.round(v / step) * step;

/** Follow the time and the weather. `changed` is called when the weather arrives or turns. `later`: the browser is only asked where they are when told to. */
export function watch(changed: () => void, later = false): Watch {
  const query = new URLSearchParams(location.search);
  const asked = query.get("at");
  const sample = SAMPLES[query.get("sky") ?? ""];
  let zone = query.get("tz") ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    clockIn(zone, new Date());
  } catch {
    zone = "UTC";
  }
  let shift = 0;
  if (asked) {
    const now = new Date();
    if (/^\d{1,2}:\d{2}$/.test(asked)) {
      const [h, m] = asked.split(":").map(Number);
      shift = (h + m / 60 - clockIn(zone, now)) * 3600000;
    } else if (!Number.isNaN(Date.parse(asked))) shift = Date.parse(asked) - now.getTime();
  }

  // until the answer comes: where they were last time, or a place on the right meridian, under a few clouds
  let place: Place = { lat: 42, lon: -new Date().getTimezoneOffset() / 4 };
  /** The browser's own word for where they are, better than any guess; `known` also counts its word from last time */
  let found = false;
  let known = false;
  const given = query.get("place")?.split(",").map(Number);
  if (given?.length === 2 && given.every(Number.isFinite)) {
    place = { lat: given[0], lon: given[1] };
    found = known = true;
  } else {
    try {
      const kept = JSON.parse(localStorage.getItem(KEPT) ?? "null") as (Place & { at: number }) | null;
      if (kept && Date.now() - kept.at < 30 * 86400000) {
        place = { lat: kept.lat, lon: kept.lon };
        known = true;
      }
    } catch {
      // nothing kept
    }
  }
  let weather = read(sample ?? { weather_code: 2, cloud_cover: 35 });
  let over = false;
  let questions = 0;
  const ask = async () => {
    // only the latest question's answer counts
    const mine = ++questions;
    try {
      const near = known ? `&lat=${round(place.lat, 0.1).toFixed(1)}&lon=${round(place.lon, 0.1).toFixed(1)}` : "";
      const reply = await fetch(`/api/weather?tz=${encodeURIComponent(zone)}${near}`);
      if (!reply.ok || over || mine !== questions) return;
      const body = (await reply.json()) as { place: Place | null; weather: Report | null };
      if (over || mine !== questions) return;
      // the host's guess only stands until the browser has said
      if (body.place && !known) place = body.place;
      if (body.weather && !sample) weather = read(body.weather);
      changed();
    } catch {
      // the sky stays as it is
    }
  };
  // first ask the browser where they are; the guess from their address meanwhile
  const locate = () => {
    if (found || !("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (over) return;
        place = { lat: p.coords.latitude, lon: p.coords.longitude };
        found = known = true;
        try {
          localStorage.setItem(KEPT, JSON.stringify({ lat: round(place.lat, 0.01), lon: round(place.lon, 0.01), at: Date.now() }));
        } catch {
          // private browsing
        }
        changed();
        ask();
      },
      () => undefined, // they said no, or it could not tell: the guess stays
      { enableHighAccuracy: false, maximumAge: 30 * 60 * 1000, timeout: 20000 }
    );
  };
  if (!later) locate();
  ask();
  const timer = setInterval(() => !document.hidden && ask(), 15 * 60 * 1000);

  return {
    now() {
      const at = new Date(Date.now() + shift);
      return { hours: clockIn(zone, at), ...heavens(at, place), ...season(at, place.lat), weather };
    },
    hours: () => clockIn(zone, new Date(Date.now() + shift)),
    locate,
    stop() {
      over = true;
      clearInterval(timer);
    },
  };
}
