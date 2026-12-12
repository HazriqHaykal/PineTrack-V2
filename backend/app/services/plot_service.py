"""
Farm map plots: names, outlines, per-plot post-harvest totals and outline import.

Plots are shared with the Sulur module, which does not use them yet. Nothing
here changes Sulur data. No outline is ever invented: a plot has the outline an
admin drew or imported, or none.
"""

import json
import re
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import AppSetting, Harvest, Plot
from app.schemas import FarmMapView, PlotCreate, PlotImportItem, PlotUpdate
from app.services.crop_health_service import CropHealthService
from app.services.plot_geometry import InvalidOutline, validate_outline

FARM_MAP_KEY = "farm_map"
RECENT_BATCHES = 5


class PlotConflict(ValueError):
    """The change clashes with existing data (a duplicate name, or a plot still in use)"""


def clean_name(name: str) -> str:
    cleaned = " ".join((name or "").split())
    if not cleaned:
        raise ValueError("Enter a plot name.")
    if len(cleaned) > 50:
        raise ValueError("A plot name can be at most 50 characters.")
    return cleaned


def name_key(name: str) -> str:
    """
    Comparison form of a plot name: case, spacing and leading zeros ignored, so
    "plot 03", "Plot3" and "PLOT  3" all match "Plot 3".
    """
    key = " ".join((name or "").lower().split())
    key = re.sub(r"([a-z])(\d)", r"\1 \2", key)
    return re.sub(r"\b0+(\d)", r"\1", key)


def _now() -> datetime:
    return datetime.now(timezone.utc)


class PlotService:

    # ── Reading ──────────────────────────────────────────────────────────

    @staticmethod
    def serialize(plot: Plot, totals: Tuple[int, float] = (0, 0.0)) -> Dict:
        """totals: (batch count, harvested kg) over every batch linked to the plot"""
        return {
            "id": plot.id,
            "name": plot.name,
            "boundary": json.loads(plot.boundary_geojson) if plot.boundary_geojson else None,
            "boundary_updated_at": plot.boundary_updated_at,
            "area_m2": plot.area_m2,
            "centre_lat": plot.centre_lat,
            "centre_lng": plot.centre_lng,
            "note": plot.note,
            "is_active": plot.is_active,
            "batch_count": totals[0],
            "harvested_kg": round(float(totals[1]), 2),
            "created_at": plot.created_at,
            "updated_at": plot.updated_at,
        }

    @staticmethod
    def _batch_totals(db: Session) -> Dict[int, Tuple[int, float]]:
        rows = (db.query(Harvest.plot_id, func.count(Harvest.id), func.coalesce(func.sum(Harvest.quantity_kg), 0))
                .filter(Harvest.plot_id.isnot(None)).group_by(Harvest.plot_id).all())
        return {plot_id: (count, float(kg)) for plot_id, count, kg in rows}

    @staticmethod
    def _sort_key(plot: Plot):
        """Plot 2 before Plot 10"""
        return [int(p) if p.isdigit() else p for p in re.split(r"(\d+)", plot.name.lower())]

    @staticmethod
    def list_plots(db: Session, include_inactive: bool = False) -> List[Dict]:
        query = db.query(Plot)
        if not include_inactive:
            query = query.filter(Plot.is_active.is_(True))
        totals = PlotService._batch_totals(db)
        plots = sorted(query.all(), key=PlotService._sort_key)
        return [PlotService.serialize(p, totals.get(p.id, (0, 0.0))) for p in plots]

    @staticmethod
    def get(db: Session, plot_id: int) -> Plot:
        plot = db.query(Plot).filter(Plot.id == plot_id).first()
        if plot is None:
            raise LookupError("Plot not found")
        return plot

    @staticmethod
    def summary(db: Session, plot: Plot, worker_id: Optional[int] = None) -> Dict:
        """
        Totals over every batch linked to the plot (farm-wide figures). The recent
        batch list follows the harvest visibility rule: a worker sees only their own.
        """
        count, harvested, spoilage, rejected = (
            db.query(func.count(Harvest.id), func.coalesce(func.sum(Harvest.quantity_kg), 0),
                     func.coalesce(func.sum(Harvest.spoilage_kg), 0), func.coalesce(func.sum(Harvest.rejected_kg), 0))
            .filter(Harvest.plot_id == plot.id).one()
        )
        recent = db.query(Harvest).filter(Harvest.plot_id == plot.id)
        if worker_id is not None:
            recent = recent.filter(Harvest.user_id == worker_id)
        recent = recent.order_by(Harvest.harvest_date.desc(), Harvest.id.desc()).limit(RECENT_BATCHES).all()
        return {
            "plot": PlotService.serialize(plot, (count, harvested)),
            "batch_count": count,
            "harvested_kg": round(float(harvested), 2),
            "spoilage_kg": round(float(spoilage), 2),
            "rejected_kg": round(float(rejected), 2),
            "recent_batches": [{
                "id": h.id,
                "batch_number": h.batch_number,
                "harvest_date": h.harvest_date,
                "quantity_kg": h.quantity_kg,
                "harvest_status": h.harvest_status,
            } for h in recent],
        }

    # ── Writing (admin) ──────────────────────────────────────────────────

    @staticmethod
    def _check_unique(db: Session, name: str, except_id: Optional[int] = None) -> None:
        key = name_key(name)
        for other in db.query(Plot).all():
            if other.id != except_id and name_key(other.name) == key:
                raise PlotConflict(f'A plot named "{other.name}" already exists.')

    @staticmethod
    def _set_outline(plot: Plot, boundary) -> None:
        if boundary is None:
            plot.boundary_geojson = plot.area_m2 = plot.centre_lat = plot.centre_lng = None
        else:
            checked = validate_outline(boundary)
            if checked["geojson"] == plot.boundary_geojson:
                return  # same outline: keep its last-edited date
            plot.boundary_geojson = checked["geojson"]
            plot.area_m2 = checked["area_m2"]
            plot.centre_lat, plot.centre_lng = checked["centre_lat"], checked["centre_lng"]
        plot.boundary_updated_at = _now()

    @staticmethod
    def create(db: Session, data: PlotCreate) -> Dict:
        name = clean_name(data.name)
        PlotService._check_unique(db, name)
        plot = Plot(name=name, note=(data.note or "").strip() or None, is_active=True)
        if data.boundary is not None:
            PlotService._set_outline(plot, data.boundary)
        db.add(plot)
        db.commit()
        db.refresh(plot)
        return PlotService.serialize(plot)

    @staticmethod
    def create_numbered(db: Session, up_to: int) -> Dict:
        """
        Add "Plot 1" to "Plot <up_to>" with names only. A plot that already exists under
        the same name (case, spacing and leading zeros ignored), deactivated ones
        included, is skipped, so running it again changes nothing.
        """
        taken = {name_key(p.name) for p in db.query(Plot).all()}
        created, skipped = [], []
        for n in range(1, up_to + 1):
            name = f"Plot {n}"
            if name_key(name) in taken:
                skipped.append(name)
                continue
            db.add(Plot(name=name, is_active=True))
            taken.add(name_key(name))
            created.append(name)
        db.commit()
        return {"created": created, "skipped": skipped}

    @staticmethod
    def update(db: Session, plot_id: int, data: PlotUpdate) -> Dict:
        plot = PlotService.get(db, plot_id)
        sent = data.model_fields_set
        if "name" in sent and data.name is not None:
            name = clean_name(data.name)
            PlotService._check_unique(db, name, except_id=plot.id)
            plot.name = name
        if "boundary" in sent:
            PlotService._set_outline(plot, data.boundary)
        if "note" in sent:
            plot.note = (data.note or "").strip() or None
        if "is_active" in sent and data.is_active is not None:
            plot.is_active = data.is_active
        db.commit()
        db.refresh(plot)
        return PlotService.serialize(plot, PlotService._batch_totals(db).get(plot.id, (0, 0.0)))

    @staticmethod
    def delete(db: Session, plot_id: int) -> None:
        plot = PlotService.get(db, plot_id)
        used = db.query(func.count(Harvest.id)).filter(Harvest.plot_id == plot.id).scalar()
        if used:
            raise PlotConflict(
                f"{plot.name} has {used} harvest batch(es) linked, so it cannot be deleted. "
                f"Deactivate it instead to keep the batch history."
            )
        CropHealthService.forget_plot(db, plot.id)
        db.delete(plot)
        db.commit()

    # ── Harvest batches ──────────────────────────────────────────────────

    @staticmethod
    def resolve_for_batch(db: Session, plot_id: Optional[int], field_name: str,
                          current_plot_id: Optional[int] = None) -> Tuple[Optional[int], str]:
        """
        Check a batch's plot and fill a blank field name from it. A new link must be
        to an active plot; a batch may keep a link to a plot deactivated since.
        """
        field_name = (field_name or "").strip()
        if plot_id is None:
            return None, field_name
        plot = db.query(Plot).filter(Plot.id == plot_id).first()
        if plot is None:
            raise ValueError("The chosen plot does not exist.")
        if not plot.is_active and plot.id != current_plot_id:
            raise ValueError(f"{plot.name} is deactivated; choose another plot.")
        return plot.id, field_name or plot.name

    # ── Outline import ───────────────────────────────────────────────────

    @staticmethod
    def import_preview(db: Session, items: List[PlotImportItem]) -> List[Dict]:
        """
        Match each shape from the file to a plot by name and check it with the
        same rules as drawing. Nothing is saved. Status per item:
          new        plot has no outline yet; will be saved
          overwrite  plot already has an outline; saved only if the admin agrees
          unchanged  identical to the saved outline
          no_match   no active plot with that name
          duplicate  more than one shape in the file for the same plot
          invalid    the shape fails the outline checks
        """
        plots = {name_key(p.name): p for p in db.query(Plot).filter(Plot.is_active.is_(True)).all()}
        matched = [plots.get(name_key(item.name)) for item in items]
        seen: Dict[int, int] = {}
        for plot in matched:
            if plot is not None:
                seen[plot.id] = seen.get(plot.id, 0) + 1

        out = []
        for item, plot in zip(items, matched):
            row = {"name": item.name, "plot_id": plot.id if plot else None, "plot_name": plot.name if plot else None,
                   "status": None, "error": None, "geometry": None, "area_m2": None}
            try:
                checked = validate_outline(item.geometry)
                row["geometry"], row["area_m2"] = checked["geometry"], checked["area_m2"]
            except InvalidOutline as e:
                checked = None
                row["status"], row["error"] = "invalid", str(e)
            if plot is None:
                row["status"] = "no_match"
                row["error"] = f'No active plot is named "{item.name}".'
            elif seen[plot.id] > 1:
                row["status"], row["error"] = "duplicate", f"The file has more than one shape for {plot.name}."
            elif checked is None:
                pass
            elif plot.boundary_geojson is None:
                row["status"] = "new"
            elif plot.boundary_geojson == checked["geojson"]:
                row["status"] = "unchanged"
            else:
                row["status"] = "overwrite"
            out.append(row)
        return out

    @staticmethod
    def import_outlines(db: Session, items: List[PlotImportItem], overwrite_plot_ids: List[int]) -> Dict:
        """Save the new outlines, and replace existing ones only for the plots the admin ticked"""
        allowed = set(overwrite_plot_ids)
        saved, skipped = [], []
        for row in PlotService.import_preview(db, items):
            status = row["status"]
            if status == "new" or (status == "overwrite" and row["plot_id"] in allowed):
                plot = db.query(Plot).filter(Plot.id == row["plot_id"]).one()
                PlotService._set_outline(plot, row["geometry"])
                saved.append(plot.name)
            elif status == "overwrite":
                skipped.append({"name": row["plot_name"], "reason": "Existing outline kept."})
            elif status == "unchanged":
                skipped.append({"name": row["plot_name"], "reason": "Same as the saved outline."})
            else:
                skipped.append({"name": row["plot_name"] or row["name"], "reason": row["error"]})
        db.commit()
        return {"saved": saved, "skipped": skipped}

    # ── Map starting view (app_settings) ─────────────────────────────────

    @staticmethod
    def _settings(db: Session) -> Tuple[Optional[AppSetting], Dict]:
        row = db.query(AppSetting).first()
        try:
            return row, json.loads(row.data or "{}") if row else {}
        except ValueError:
            return row, {}

    @staticmethod
    def map_view(db: Session) -> Dict:
        _, data = PlotService._settings(db)
        view = data.get(FARM_MAP_KEY)
        if isinstance(view, dict) and all(k in view for k in ("lat", "lng", "zoom")):
            return {**FarmMapView(**view).model_dump(), "is_set": True}
        return {"lat": None, "lng": None, "zoom": None, "is_set": False}

    @staticmethod
    def save_map_view(db: Session, view: FarmMapView) -> Dict:
        row, data = PlotService._settings(db)
        if row is None:
            row = AppSetting(data="{}")
            db.add(row)
        # Merge, so the other settings kept in this document are not lost
        row.data = json.dumps({**data, FARM_MAP_KEY: view.model_dump()})
        db.commit()
        return {**view.model_dump(), "is_set": True}
