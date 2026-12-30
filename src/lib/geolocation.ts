/**
 * geolocation.ts
 * NOT-16: "Use my location" and the places already used, nearest first.
 * The address comes from a reverse geocoder: Nominatim (OpenStreetMap) by
 * default, or NEXT_PUBLIC_GEOCODER_URL (same API) for self-hosters who want
 * another provider. The coordinates are sent to that provider.
 */

export interface Coords { lat: number; lng: number }

/** Great-circle distance in metres. */
export function distanceMeters(a: Coords, b: Coords): number {
  const R = 6_371_000
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Places with coordinates nearest first (with their distance), the rest after, by use. */
export function sortPlacesByDistance<T extends { lat: number | null; lng: number | null; count: number }>(
  places: T[],
  here: Coords | null,
): (T & { distance: number | null })[] {
  const withDistance = places.map((p) => ({
    ...p,
    distance: here && p.lat !== null && p.lng !== null ? distanceMeters(here, { lat: p.lat, lng: p.lng }) : null,
  }))
  return withDistance.sort((a, b) => {
    if (a.distance !== null && b.distance !== null) return a.distance - b.distance
    if (a.distance !== null) return -1
    if (b.distance !== null) return 1
    return b.count - a.count
  })
}

export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`
}

export function getCurrentPosition(): Promise<Coords> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return reject(new Error("unavailable"))
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => reject(e),
      { enableHighAccuracy: true, timeout: 10_000 },
    )
  })
}

/** A short address for coordinates; falls back to "lat, lng". */
export async function reverseGeocode({ lat, lng }: Coords): Promise<string> {
  const base = process.env.NEXT_PUBLIC_GEOCODER_URL || "https://nominatim.openstreetmap.org/reverse"
  try {
    const res = await fetch(`${base}?lat=${lat}&lon=${lng}&format=json&addressdetails=1`, { headers: { "Accept-Language": "pt-PT,pt,en" } })
    if (res.ok) {
      const data = await res.json()
      const a = data.address ?? {}
      const name = data.name || a.amenity || a.shop || a.office
      const parts = [name, a.road && [a.road, a.house_number].filter(Boolean).join(" "), a.city || a.town || a.village].filter(Boolean)
      if (parts.length) return parts.join(", ")
      if (data.display_name) return data.display_name
    }
  } catch {
    // Offline: coordinates are still useful.
  }
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`
}
