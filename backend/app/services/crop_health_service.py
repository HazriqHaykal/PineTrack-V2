"""
Experimental crop health per plot: Sentinel-2 greenness (NDVI) from the
Copernicus Data Space Ecosystem, Sentinel Hub Statistical API (free tier).

Greenness reflects leaf cover and vigour, not fruit ripeness.

To keep within the free monthly quota, nothing is fetched on its own: a plot is
read only when an admin presses Refresh, a plot checked in the last few hours is
not asked again, only dates after the last stored pass are requested, and the
app stops asking once its own count nears the monthly limit. Viewing the map
reads stored values only.

The client secret is read from settings and sent only to the Copernicus login
address. It never appears in a response, a stored message or a log line.
"""

import hashlib
import json
import logging
import math
import ssl
import time
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

import httpx
from shapely.geometry import mapping, shape
from shapely.ops import transform
from sqlalchemy.orm import Session

from app.config import settings
from app.models import AppSetting, Plot, PlotHealth

logger = logging.getLogger(__name__)

TOKEN_URL = "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token"
STATS_URL = "https://sh.dataspace.copernicus.eu/api/v1/statistics"
CRS_3857 = "http://www.opengis.net/def/crs/EPSG/0/3857"
ATTRIBUTION = "Contains modified Copernicus Sentinel data {year}"

SETTINGS_KEY = "crop_health"
INSET_M = 10.0                 # shrink the outline inward to drop edge pixels (paths, neighbours)
MIN_INNER_AREA_M2 = 1000.0     # under ~0.1 ha left after shrinking: too few pixels to mean anything
FIRST_LOOKBACK_DAYS = 180      # history asked for on a plot's first refresh
MIN_CLEAR_SHARE = 0.7          # a pass counts as clear when at least 70% of the plot is clear ...
MIN_CLEAR_PIXELS = 10          # ... and at least 10 pixels are clear
TREND_POINTS = 12
COOLDOWN = timedelta(hours=12)  # Sentinel-2 passes every ~5 days; asking again sooner finds nothing new

# Free tier ("Copernicus General User"): 10,000 processing units and 10,000
# requests a month for the Sentinel Hub APIs. The app stops before the limit,
# counting only its own use (other use of the same account is not seen here).
MONTHLY_PU_LIMIT = 10_000
MONTHLY_REQUEST_LIMIT = 10_000
BUDGET_SHARE = 0.9

EARTH_R = 6378137.0

# Cloud mask from Sentinel-2 L2A scene classification (SCL):
# 3 cloud shadow, 8/9 cloud, 10 cirrus are cloudy; 0 no data and 1 saturated are unusable.
EVALSCRIPT = """//VERSION=3
function setup() {
  return {
    input: [{ bands: ["B04", "B08", "SCL", "dataMask"] }],
    output: [{ id: "stats", bands: 3, sampleType: "FLOAT32" }, { id: "dataMask", bands: 1 }]
  };
}
function evaluatePixel(s) {
  var cloudy = (s.SCL == 3 || s.SCL == 8 || s.SCL == 9 || s.SCL == 10) ? 1 : 0;
  var bad = (s.SCL == 0 || s.SCL == 1) ? 1 : 0;
  var clear = (cloudy || bad) ? 0 : 1;
  var ndvi = (s.B08 + s.B04) > 0 ? (s.B08 - s.B04) / (s.B08 + s.B04) : 0;
  return { stats: [ndvi * clear, clear, cloudy], dataMask: [s.dataMask] };
}"""

# Results of one refresh
OK, CLOUD_ONLY, NO_NEW_DATA, RECENT = "ok", "cloud_only", "no_new_data", "recently_checked"
TOO_SMALL, NO_OUTLINE, NOT_CONFIGURED, FAILED, BUDGET = "too_small", "no_outline", "not_configured", "failed", "budget"

MESSAGES = {
    OK: "New clear reading(s) saved.",
    CLOUD_ONLY: "New satellite passes were all too cloudy to read.",
    NO_NEW_DATA: "No new satellite pass since the last check.",
    RECENT: "Checked less than 12 hours ago; the satellite passes about every 5 days, so nothing new is expected yet.",
    TOO_SMALL: "Too small for a satellite reading once the 10 m edge is left out.",
    NO_OUTLINE: "Draw the plot's outline first.",
    NOT_CONFIGURED: "Crop health is not set up: the Copernicus credentials are missing on the server.",
    BUDGET: "This month's Copernicus allowance is nearly used up; try again next month.",
}


class CropHealthError(Exception):
    """A Copernicus call failed. The message is safe to show: it never holds credentials."""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def configured() -> bool:
    return bool(settings.cdse_client_id and settings.cdse_client_secret)


def outline_key(boundary_geojson: str) -> str:
    return hashlib.sha1(boundary_geojson.encode("utf-8")).hexdigest()[:16]


# ── Geometry ────────────────────────────────────────────────────────────────

def _to_mercator(lng: float, lat: float, z=None) -> Tuple[float, float]:
    x = EARTH_R * math.radians(lng)
    y = EARTH_R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))
    return x, y


def inner_outline(boundary_geojson: str) -> Optional[Dict]:
    """
    The outline shrunk INSET_M metres inward, as a Web Mercator (EPSG:3857) GeoJSON
    geometry, or None when too little is left. Mercator stretches distances by
    1/cos(latitude), so the inset is scaled by that to stay ~10 true metres.
    """
    poly = shape(json.loads(boundary_geojson))
    lat = poly.centroid.y
    scale = 1 / math.cos(math.radians(lat))
    merc = transform(_to_mercator, poly)
    inner = merc.buffer(-INSET_M * scale, join_style=2)  # mitre joins keep straight edges straight
    if inner.is_empty or inner.area / (scale * scale) < MIN_INNER_AREA_M2:
        return None
    return mapping(inner)


# ── Copernicus calls ────────────────────────────────────────────────────────

_token: Dict = {"value": None, "expires": 0.0}
# The operating system's certificate store (verification stays on)
_tls = ssl.create_default_context()


def _post(url: str, **kwargs) -> httpx.Response:
    try:
        return httpx.post(url, verify=_tls, **kwargs)
    except httpx.TimeoutException:
        raise CropHealthError("Copernicus did not answer in time. Saved values are still shown.")
    except httpx.HTTPError:
        raise CropHealthError("Could not reach Copernicus. Saved values are still shown.")


def _access_token() -> str:
    if _token["value"] and time.time() < _token["expires"] - 60:
        return _token["value"]
    res = _post(TOKEN_URL, timeout=20, data={
        "grant_type": "client_credentials",
        "client_id": settings.cdse_client_id,
        "client_secret": settings.cdse_client_secret,
    })
    if res.status_code in (400, 401, 403):
        logger.warning("Copernicus login refused (HTTP %s)", res.status_code)
        raise CropHealthError("Copernicus refused the login. Check CDSE_CLIENT_ID and CDSE_CLIENT_SECRET "
                              "on the server, and that the OAuth client has not expired.")
    if res.status_code != 200:
        logger.warning("Copernicus login failed (HTTP %s)", res.status_code)
        raise CropHealthError(f"Copernicus login failed (HTTP {res.status_code}). Try again later.")
    body = res.json()
    _token["value"] = body["access_token"]
    _token["expires"] = time.time() + float(body.get("expires_in", 300))
    return _token["value"]


def _iso(d: datetime) -> str:
    return d.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def fetch_statistics(geometry: Dict, start: datetime, end: datetime) -> Tuple[List[Dict], float]:
    """One Statistical API request: one result per day with a pass. Returns (intervals, processing units)."""
    body = {
        "input": {
            "bounds": {"geometry": geometry, "properties": {"crs": CRS_3857}},
            "data": [{"type": "sentinel-2-l2a"}],
        },
        "aggregation": {
            "timeRange": {"from": _iso(start), "to": _iso(end)},
            "aggregationInterval": {"of": "P1D"},
            "evalscript": EVALSCRIPT,
            "resx": 10,
            "resy": 10,
        },
        "calculations": {"default": {}},
    }
    res = _post(STATS_URL, json=body, timeout=45, headers={"Authorization": f"Bearer {_access_token()}"})
    if res.status_code == 401:
        _token["value"] = None
        raise CropHealthError("Copernicus refused the request (HTTP 401). Try again; if it repeats, check the credentials.")
    if res.status_code == 403:
        raise CropHealthError("This Copernicus account may not use the Statistical API (HTTP 403).")
    if res.status_code == 429:
        raise CropHealthError("Copernicus usage limit reached for now (HTTP 429). Try again later.")
    if res.status_code != 200:
        logger.warning("Copernicus statistics failed (HTTP %s)", res.status_code)
        raise CropHealthError(f"Copernicus returned an error (HTTP {res.status_code}). Try again later.")
    try:
        units = float(res.headers.get("x-processingunits-spent", 0) or 0)
    except ValueError:
        units = 0.0
    return res.json().get("data", []), units


def parse_interval(item: Dict) -> Optional[Dict]:
    """One day's statistics to a reading, or None when the plot had no data that day."""
    try:
        bands = item["outputs"]["stats"]["bands"]
        s0, s1, s2 = (bands[b]["stats"] for b in ("B0", "B1", "B2"))
        total = int(s0["sampleCount"]) - int(s0["noDataCount"])
        observed = date.fromisoformat(item["interval"]["from"][:10])
    except (KeyError, TypeError, ValueError):
        return None
    if total <= 0:
        return None
    clear_share = float(s1.get("mean") or 0.0)
    clear_pixels = int(round(clear_share * total))
    ndvi = float(s0["mean"]) / clear_share if clear_share > 0 and clear_pixels > 0 else None
    if ndvi is not None and not math.isfinite(ndvi):
        ndvi = None
    return {
        "observed_on": observed,
        "mean_ndvi": None if ndvi is None else round(max(-1.0, min(1.0, ndvi)), 4),
        "cloud_share": round(float(s2.get("mean") or 0.0), 4),
        "clear_pixels": clear_pixels,
        "total_pixels": total,
        "is_clear": clear_share >= MIN_CLEAR_SHARE and clear_pixels >= MIN_CLEAR_PIXELS,
    }


# ── Stored status and usage (app_settings, key "crop_health") ───────────────

def _load_state(db: Session) -> Tuple[Optional[AppSetting], Dict, Dict]:
    row = db.query(AppSetting).first()
    data = json.loads(row.data) if row and row.data else {}
    state = data.get(SETTINGS_KEY) or {}
    state.setdefault("plots", {})
    month = _now().strftime("%Y-%m")
    if (state.get("usage") or {}).get("month") != month:
        state["usage"] = {"month": month, "processing_units": 0.0, "requests": 0}
    return row, data, state


def _save_state(db: Session, row: Optional[AppSetting], data: Dict, state: Dict) -> None:
    data[SETTINGS_KEY] = state
    if row is None:
        row = AppSetting(data=json.dumps(data))
        db.add(row)
    else:
        row.data = json.dumps(data)


def _budget_left(usage: Dict) -> bool:
    return (usage["processing_units"] < MONTHLY_PU_LIMIT * BUDGET_SHARE
            and usage["requests"] < MONTHLY_REQUEST_LIMIT * BUDGET_SHARE)


# ── Reading stored values ───────────────────────────────────────────────────

def _plot_view(plot: Plot, rows: List[PlotHealth], status: Dict) -> Dict:
    key = outline_key(plot.boundary_geojson) if plot.boundary_geojson else None
    current = sorted((r for r in rows if r.outline_key == key), key=lambda r: r.observed_on)
    clear = [r for r in current if r.is_clear and r.mean_ndvi is not None]
    last_clear = clear[-1] if clear else None
    latest = current[-1] if current else None
    status = status if status.get("outline_key") == key else {}
    return {
        "plot_id": plot.id,
        "last_clear": None if not last_clear else {
            "date": last_clear.observed_on.isoformat(),
            "ndvi": last_clear.mean_ndvi,
            "clear_pixels": last_clear.clear_pixels,
            "total_pixels": last_clear.total_pixels,
        },
        "trend": [{"date": r.observed_on.isoformat(), "ndvi": r.mean_ndvi} for r in clear[-TREND_POINTS:]],
        "latest_pass": latest.observed_on.isoformat() if latest else None,
        # Passes after the last clear one were all cloudy
        "cloudy_since_last_clear": bool(latest and (not last_clear or latest.observed_on > last_clear.observed_on)),
        "checked_at": status.get("checked_at"),
        "result": status.get("result"),
        "message": status.get("message"),
    }


class CropHealthService:

    @staticmethod
    def overview(db: Session, include_usage: bool) -> Dict:
        """Stored readings only; never calls Copernicus."""
        _, _, state = _load_state(db)
        plots = db.query(Plot).all()
        rows_by_plot: Dict[int, List[PlotHealth]] = {}
        for r in db.query(PlotHealth).all():
            rows_by_plot.setdefault(r.plot_id, []).append(r)
        out = {
            "configured": configured(),
            "attribution": ATTRIBUTION.format(year=_now().year),
            "plots": [_plot_view(p, rows_by_plot.get(p.id, []), state["plots"].get(str(p.id), {})) for p in plots],
        }
        if include_usage:
            usage = state["usage"]
            out["usage"] = {**usage, "processing_unit_limit": MONTHLY_PU_LIMIT, "request_limit": MONTHLY_REQUEST_LIMIT}
        return out

    @staticmethod
    def refresh(db: Session, plot: Plot, force: bool = False) -> Dict:
        """
        Fetch new passes for one plot. Never raises for Copernicus problems: the
        result says what happened and saved values stay as they were.
        """
        row, data, state = _load_state(db)
        status = state["plots"].get(str(plot.id), {})
        key = outline_key(plot.boundary_geojson) if plot.boundary_geojson else None

        def finish(result: str, message: Optional[str] = None, new_readings: int = 0, units: float = 0.0,
                   remember: bool = True) -> Dict:
            if remember:
                state["plots"][str(plot.id)] = {
                    "checked_at": _iso(_now()), "result": result, "message": message or MESSAGES.get(result, ""),
                    "outline_key": key,
                }
                _save_state(db, row, data, state)
            db.commit()
            rows = db.query(PlotHealth).filter(PlotHealth.plot_id == plot.id).all()
            return {
                "plot_id": plot.id, "result": result, "message": message or MESSAGES.get(result, ""),
                "new_readings": new_readings, "processing_units": round(units, 4),
                "plot": _plot_view(plot, rows, state["plots"].get(str(plot.id), {})),
            }

        if not configured():
            return finish(NOT_CONFIGURED, remember=False)
        if not plot.boundary_geojson:
            return finish(NO_OUTLINE, remember=False)

        # A new outline: readings of the old one no longer apply
        db.query(PlotHealth).filter(PlotHealth.plot_id == plot.id, PlotHealth.outline_key != key) \
            .delete(synchronize_session=False)

        recent = status.get("checked_at") and status.get("outline_key") == key \
            and status.get("result") in (OK, CLOUD_ONLY, NO_NEW_DATA) \
            and _now() - datetime.fromisoformat(status["checked_at"].replace("Z", "+00:00")) < COOLDOWN
        if recent and not force:
            db.commit()
            return finish(RECENT, remember=False)

        geometry = inner_outline(plot.boundary_geojson)
        if geometry is None:
            return finish(TOO_SMALL)
        if not _budget_left(state["usage"]):
            return finish(BUDGET, remember=False)

        last = db.query(PlotHealth.observed_on).filter(PlotHealth.plot_id == plot.id, PlotHealth.outline_key == key) \
            .order_by(PlotHealth.observed_on.desc()).first()
        end = _now()
        start = (datetime.combine(last[0] + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc)
                 if last else end - timedelta(days=FIRST_LOOKBACK_DAYS))
        if start >= end:
            return finish(NO_NEW_DATA)

        try:
            intervals, units = fetch_statistics(geometry, start, end)
        except CropHealthError as e:
            db.rollback()
            row, data, state = _load_state(db)
            return finish(FAILED, str(e))

        state["usage"]["processing_units"] = round(state["usage"]["processing_units"] + units, 4)
        state["usage"]["requests"] += 1

        existing = {d for (d,) in db.query(PlotHealth.observed_on)
                    .filter(PlotHealth.plot_id == plot.id, PlotHealth.outline_key == key)}
        added = clear_added = 0
        for item in intervals:
            reading = parse_interval(item)
            if not reading or reading["observed_on"] in existing:
                continue
            db.add(PlotHealth(plot_id=plot.id, outline_key=key, **reading))
            existing.add(reading["observed_on"])
            added += 1
            clear_added += reading["is_clear"] and reading["mean_ndvi"] is not None
        if not added:
            return finish(NO_NEW_DATA, units=units)
        return finish(OK if clear_added else CLOUD_ONLY, new_readings=added, units=units)

    @staticmethod
    def forget_plot(db: Session, plot_id: int) -> None:
        """Remove a plot's readings and status (before the plot is deleted)."""
        db.query(PlotHealth).filter(PlotHealth.plot_id == plot_id).delete(synchronize_session=False)
        row, data, state = _load_state(db)
        if state["plots"].pop(str(plot_id), None) is not None:
            _save_state(db, row, data, state)
