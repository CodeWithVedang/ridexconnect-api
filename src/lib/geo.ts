/**
 * Road route between two points, called only when a ride is saved. Uses openrouteservice when a key
 * is set, otherwise OpenStreetMap's public server (fair use, light traffic only). Falls back to a
 * straight-line distance if neither answers.
 */
export async function route(from: [number, number], to: [number, number], type: string) {
  const straight = () => {
    const rad = Math.PI / 180;
    const [aLng, aLat] = from, [bLng, bLat] = to;
    const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLng - aLng) * rad) / 2) ** 2;
    return { routeGeometry: null, routeDistanceM: Math.round(12_742_000 * Math.asin(Math.sqrt(h))), estimatedDurationS: null };
  };
  const key = process.env.ORS_API_KEY;
  if (process.env.ROUTING === 'off') return straight();
  try {
    if (!key) {
      const server = type === 'bicycle' ? 'routed-bike' : 'routed-car';
      const res = await fetch(`https://routing.openstreetmap.de/${server}/route/v1/driving/${from.join(',')};${to.join(',')}?overview=full&geometries=geojson`, {
        headers: { 'user-agent': 'RideXConnect' },
        signal: AbortSignal.timeout(6000),
      });
      const found = res.ok ? ((await res.json()) as any).routes?.[0] : null;
      if (!found) console.warn(`Routing failed: OpenStreetMap server answered ${res.status}`);
      return found ? { routeGeometry: found.geometry, routeDistanceM: Math.round(found.distance), estimatedDurationS: Math.round(found.duration) } : straight();
    }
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
  } catch (e) {
    console.warn('Routing failed:', (e as Error).message);
    return straight();
  }
}
