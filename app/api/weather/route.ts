import { NextResponse, type NextRequest } from "next/server";
import { ZONES } from "@/lib/zones";

/**
 * The weather where the visitor is. Their place is what their browser said, if
 * it said; else the host's own headers when they agree with their clock, or else
 * their time zone's main city. Only a place rounded to about 10 km is sent to
 * the weather service, never their address, and nothing is stored.
 */
export const dynamic = "force-dynamic";

const KEEP_SECONDS = 900;
const WANTED = [
  "temperature_2m", "precipitation", "rain", "showers", "snowfall", "snow_depth",
  "weather_code", "cloud_cover", "visibility", "wind_speed_10m", "wind_direction_10m",
];

/** Minutes ahead of UTC, right now. */
function offset(zone: string) {
  try {
    const now = new Date();
    const there = new Date(now.toLocaleString("en-US", { timeZone: zone }));
    const utc = new Date(now.toLocaleString("en-US", { timeZone: "UTC" }));
    return Math.round((there.getTime() - utc.getTime()) / 60000);
  } catch {
    return null;
  }
}

function placeOf(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const zone = query.get("tz") ?? "";
  const number = (v: string | null) => (v && v.trim() ? Number(v) : NaN);
  const said = { lat: number(query.get("lat")), lon: number(query.get("lon")) };
  if (Number.isFinite(said.lat) && Number.isFinite(said.lon) && Math.abs(said.lat) <= 90 && Math.abs(said.lon) <= 180)
    return { lat: Math.round(said.lat * 10) / 10, lon: Math.round(said.lon * 10) / 10 };
  const lat = Number(request.headers.get("x-vercel-ip-latitude") ?? NaN);
  const lon = Number(request.headers.get("x-vercel-ip-longitude") ?? NaN);
  const hostZone = request.headers.get("x-vercel-ip-timezone");
  const city = ZONES.get(zone);
  // behind a VPN the two disagree, and then the clock is right
  const agrees = !city || (hostZone !== null && offset(hostZone) === offset(zone));
  if (Number.isFinite(lat) && Number.isFinite(lon) && agrees) return { lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 };
  return city ?? null;
}

export async function GET(request: NextRequest) {
  const place = placeOf(request);
  const reply = (body: object) => NextResponse.json(body, { headers: { "Cache-Control": `private, max-age=${KEEP_SECONDS}` } });
  if (!place) return reply({ place: null, weather: null });
  try {
    const query = new URLSearchParams({
      latitude: String(place.lat),
      longitude: String(place.lon),
      current: WANTED.join(","),
      wind_speed_unit: "ms",
    });
    const answer = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, {
      // Next hands out a kept answer once more however old it is: yesterday's snow. The browser keeps this one.
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!answer.ok) throw new Error(`Weather service: ${answer.status}`);
    const { current } = await answer.json();
    return reply({ place, weather: current });
  } catch (error) {
    console.error("The weather could not be loaded:", error);
    return reply({ place, weather: null });
  }
}
