"""
Plot outline checks, area and centre, in plain Python (no GIS library).

One rule set for every way an outline arrives: drawn on the map, edited, or
imported from a KML / GeoJSON file. An outline is one GeoJSON Polygon with a
single outer ring of [longitude, latitude] positions; holes and multi-part
plots are not supported. Areas use the same spherical formula as the map page,
so the figure shown while drawing matches the one saved.
"""

import json
import math
from typing import Any, Dict, List, Tuple

EARTH_RADIUS_M = 6378137.0  # WGS84 semi-major axis, as used by web maps
MAX_POSITIONS = 500
MIN_AREA_M2 = 1.0
# A single farm plot this large is almost certainly a wrong file or swapped coordinates
MAX_AREA_M2 = 10_000_000.0  # 1,000 ha
DECIMALS = 7  # about 1 cm


class InvalidOutline(ValueError):
    """The outline is not a usable plot polygon; the message says why, in plain words"""


def _number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _unwrap(data: Any) -> Dict:
    if isinstance(data, str):
        try:
            data = json.loads(data)
        except ValueError:
            raise InvalidOutline("The outline is not valid JSON.")
    if not isinstance(data, dict):
        raise InvalidOutline("The outline must be a GeoJSON Polygon.")
    kind = data.get("type")
    if kind == "Feature":
        data = data.get("geometry")
        if not isinstance(data, dict):
            raise InvalidOutline("The GeoJSON feature has no geometry.")
        kind = data.get("type")
    if kind == "MultiPolygon":
        parts = data.get("coordinates")
        if isinstance(parts, list) and len(parts) == 1:
            return {"type": "Polygon", "coordinates": parts[0]}
        raise InvalidOutline("A plot must be one single shape, not several separate parts.")
    if kind == "FeatureCollection":
        raise InvalidOutline("Send one plot outline at a time, not a collection.")
    if kind != "Polygon":
        raise InvalidOutline(f"The outline must be a Polygon, not {kind or 'an unknown type'}.")
    return data


def _ring(geometry: Dict) -> List[Tuple[float, float]]:
    rings = geometry.get("coordinates")
    if not isinstance(rings, list) or not rings:
        raise InvalidOutline("The polygon has no coordinates.")
    if len(rings) > 1:
        raise InvalidOutline("Holes inside a plot are not supported; use the outer boundary only.")
    raw = rings[0]
    if not isinstance(raw, list):
        raise InvalidOutline("The polygon's coordinates are not a list of points.")
    if len(raw) > MAX_POSITIONS:
        raise InvalidOutline(f"The outline has {len(raw)} points; the most allowed is {MAX_POSITIONS}.")

    ring: List[Tuple[float, float]] = []
    for position in raw:
        if (not isinstance(position, list) or len(position) not in (2, 3)
                or not all(_number(v) for v in position)):
            raise InvalidOutline("Every point must be [longitude, latitude] numbers.")
        lng, lat = float(position[0]), float(position[1])  # a third value (altitude) is dropped
        if not -180 <= lng <= 180 or not -90 <= lat <= 90:
            raise InvalidOutline(f"Point [{position[0]}, {position[1]}] is outside the valid longitude / latitude range.")
        point = (round(lng, DECIMALS), round(lat, DECIMALS))
        if not ring or ring[-1] != point:  # repeated consecutive points add nothing
            ring.append(point)

    if len(ring) < 2 or ring[0] != ring[-1]:
        raise InvalidOutline("The outline is not closed: its last point must be the same as its first.")
    if len(ring) < 4:
        raise InvalidOutline("An outline needs at least three different corners.")
    if len(set(ring[:-1])) != len(ring) - 1:
        raise InvalidOutline("The outline passes through the same point twice.")
    return ring


def _project(ring: List[Tuple[float, float]]) -> Tuple[List[Tuple[float, float]], float, float]:
    """Flat metres around the ring's first point; accurate enough for checks on a farm-sized shape"""
    lng0, lat0 = ring[0]
    k = math.cos(math.radians(lat0))
    scale = math.pi * EARTH_RADIUS_M / 180
    return [((lng - lng0) * scale * k, (lat - lat0) * scale) for lng, lat in ring], lng0, lat0


def _orient(a, b, c) -> float:
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _on_segment(a, b, p) -> bool:
    return min(a[0], b[0]) <= p[0] <= max(a[0], b[0]) and min(a[1], b[1]) <= p[1] <= max(a[1], b[1])


def _segments_touch(p1, p2, p3, p4) -> bool:
    d1, d2 = _orient(p3, p4, p1), _orient(p3, p4, p2)
    d3, d4 = _orient(p1, p2, p3), _orient(p1, p2, p4)
    if ((d1 > 0) != (d2 > 0)) and ((d3 > 0) != (d4 > 0)) and d1 and d2 and d3 and d4:
        return True
    return ((d1 == 0 and _on_segment(p3, p4, p1)) or (d2 == 0 and _on_segment(p3, p4, p2))
            or (d3 == 0 and _on_segment(p1, p2, p3)) or (d4 == 0 and _on_segment(p1, p2, p4)))


def _check_simple(flat: List[Tuple[float, float]]) -> None:
    edges = len(flat) - 1
    for i in range(edges):
        for j in range(i + 1, edges):
            if j == i + 1 or (i == 0 and j == edges - 1):
                continue  # neighbouring edges share a corner
            if _segments_touch(flat[i], flat[i + 1], flat[j], flat[j + 1]):
                raise InvalidOutline("The outline crosses itself. Redraw it so its edges do not cross.")


def ring_area_m2(ring: List[Tuple[float, float]]) -> float:
    """Spherical polygon area (same formula as the map page)"""
    total = 0.0
    for (lng1, lat1), (lng2, lat2) in zip(ring, ring[1:]):
        total += math.radians(lng2 - lng1) * (2 + math.sin(math.radians(lat1)) + math.sin(math.radians(lat2)))
    return abs(total * EARTH_RADIUS_M * EARTH_RADIUS_M / 2)


def _centre(flat, lng0: float, lat0: float) -> Tuple[float, float]:
    a = cx = cy = 0.0
    for (x1, y1), (x2, y2) in zip(flat, flat[1:]):
        cross = x1 * y2 - x2 * y1
        a += cross
        cx += (x1 + x2) * cross
        cy += (y1 + y2) * cross
    a /= 2
    cx, cy = cx / (6 * a), cy / (6 * a)
    scale = math.pi * EARTH_RADIUS_M / 180
    lat = lat0 + cy / scale
    lng = lng0 + cx / (scale * math.cos(math.radians(lat0)))
    return round(lat, DECIMALS), round(lng, DECIMALS)


def validate_outline(data: Any) -> Dict:
    """
    Check an outline and return what is stored for it:
      geometry (normalised Polygon dict), geojson (its text), area_m2, centre_lat, centre_lng.
    Raises InvalidOutline with a plain reason.
    """
    ring = _ring(_unwrap(data))
    flat, lng0, lat0 = _project(ring)
    _check_simple(flat)
    area = ring_area_m2(ring)
    if area < MIN_AREA_M2:
        raise InvalidOutline("The outline has no area. Check that its corners are not all on one line.")
    if area > MAX_AREA_M2:
        raise InvalidOutline("The outline is larger than 1,000 ha, too large for one plot. "
                             "Check the file, or whether longitude and latitude are swapped.")
    centre_lat, centre_lng = _centre(flat, lng0, lat0)
    geometry = {"type": "Polygon", "coordinates": [[[lng, lat] for lng, lat in ring]]}
    return {
        "geometry": geometry,
        "geojson": json.dumps(geometry, separators=(",", ":")),
        "area_m2": round(area, 1),
        "centre_lat": centre_lat,
        "centre_lng": centre_lng,
    }
