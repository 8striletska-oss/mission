import { MGRS, GridType, GridZones } from '@ngageoint/mgrs-js';
import { Point, Bounds } from '@ngageoint/grid-js';
function format(lat, lon) {
  try {
    const s = MGRS.from(Point.point(lon, lat)).coordinate(GridType.METER);
    const m = /^(\d{1,2}[A-Z])([A-Z]{2})(\d{5})(\d{5})$/.exec(s);
    return m ? `${m[1]} ${m[2]} ${m[3]} ${m[4]}` : s;
  } catch (e) { return lat.toFixed(5) + ', ' + lon.toFixed(5); }
}
function parse(text) {
  try {
    const s = String(text).toUpperCase().replace(/\s+/g, '');
    if (!MGRS.isMGRS(s)) return null;
    const p = MGRS.parse(s).toPoint();
    return [p.getLatitude(), p.getLongitude()];
  } catch (e) { return null; }
}
function gridLines(w, s, e, n, zoom) {
  let type;
  if (zoom >= 12.5) type = GridType.KILOMETER; else if (zoom >= 9) type = GridType.TEN_KILOMETER; else return [];
  const b = Bounds.degrees(w, s, e, n); const out = [];
  try {
    const range = GridZones.getGridRange(b);
    for (const zone of range) {
      const lines = zone.getLines(b, type) || [];
      for (const l of lines) {
        const a = l.getPoint1(), c = l.getPoint2();
        out.push([[a.getLongitude(), a.getLatitude()], [c.getLongitude(), c.getLatitude()]]);
        if (out.length > 3000) return out;
      }
    }
  } catch (e) { console.warn(e); }
  return out;
}
export { format, parse, gridLines };
