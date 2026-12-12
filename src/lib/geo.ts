/** Route between two points. Uses openrouteservice (free tier) when a key is set, else a straight line. */
export async function route(from: [number, number], to: [number, number], type: string) {
  const straight = () => {
    const rad = Math.PI / 180;
    const [aLng, aLat] = from, [bLng, bLat] = to;
    const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLng - aLng) * rad) / 2) ** 2;
    return { routeGeometry: null, routeDistanceM: Math.round(12_742_000 * Math.asin(Math.sqrt(h))), estimatedDurationS: null };
  };
  const key = process.env.ORS_API_KEY;
  if (!key) return straight();
  try {
    const profile = type === 'bicycle' ? 'cycling-regular' : 'driving-car';
    const res = await fetch(`https://api.openrouteservice.org/v2/directions/${profile}/geojson`, {
      method: 'POST',
      headers: { authorization: key, 'content-type': 'application/json' },
      body: JSON.stringify({ coordinates: [from, to] }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return straight();
    const data = (await res.json()) as any;
    const f = data.features[0];
    return { routeGeometry: f.geometry, routeDistanceM: Math.round(f.properties.summary.distance), estimatedDurationS: Math.round(f.properties.summary.duration) };
  } catch {
    return straight();
  }
}
