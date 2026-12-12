"""
Farm Map plot API Routes

Admins create, rename, outline, import, deactivate and delete plots. Workers
can only read: the plot list, each plot's summary and the map's starting view.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.config import get_db
from app.middleware.rbac import require_admin, require_worker
from app.schemas import (
    FarmMapView, PlotCreate, PlotImportPreviewRequest, PlotImportRequest, PlotNumberedCreate, PlotUpdate,
)
from app.services.crop_advice_service import CropAdviceService, NoReading
from app.services.crop_health_service import CropHealthService
from app.services.plot_geometry import InvalidOutline
from app.services.plot_service import PlotConflict, PlotService

router = APIRouter()


def _run(action):
    try:
        return action()
    except LookupError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PlotConflict as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except (InvalidOutline, ValueError) as e:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e))


@router.get("")
def list_plots(
    include_inactive: bool = Query(False),
    current_user: dict = Depends(require_worker),
    db: Session = Depends(get_db),
):
    """Plots, sorted Plot 1, Plot 2 ... Plot 10. Deactivated plots are listed for admins only."""
    return PlotService.list_plots(db, include_inactive and current_user.get("role") == "admin")


@router.get("/map-view")
def get_map_view(current_user: dict = Depends(require_worker), db: Session = Depends(get_db)):
    """The map's saved starting centre and zoom; is_set is false until an admin sets the farm location"""
    return PlotService.map_view(db)


@router.put("/map-view")
def save_map_view(view: FarmMapView, current_user: dict = Depends(require_admin), db: Session = Depends(get_db)):
    """Save the map's starting centre and zoom (admin only)"""
    return PlotService.save_map_view(db, view)


@router.get("/health")
def crop_health(current_user: dict = Depends(require_worker), db: Session = Depends(get_db)):
    """
    Experimental crop health (Sentinel-2 greenness) per plot, from stored readings
    only: this never calls Copernicus. Admins also get this month's usage.
    """
    return CropHealthService.overview(db, include_usage=current_user.get("role") == "admin")


@router.post("/{plot_id}/health/refresh")
def refresh_crop_health(plot_id: int, force: bool = Query(False), current_user: dict = Depends(require_admin),
                        db: Session = Depends(get_db)):
    """
    Fetch new Sentinel-2 passes for one plot (admin only). The only route that calls
    Copernicus. A plot checked in the last 12 hours is skipped unless force is set.
    Copernicus problems come back as result "failed" with saved values unchanged.
    """
    plot = _run(lambda: PlotService.get(db, plot_id))
    return CropHealthService.refresh(db, plot, force=force)


@router.get("/{plot_id}/health/advice")
def crop_health_advice(plot_id: int, current_user: dict = Depends(require_worker), db: Session = Depends(get_db)):
    """The last AI advice saved for a plot's crop-health readings, or null. Never generates."""
    plot = _run(lambda: PlotService.get(db, plot_id))
    if not plot.is_active and current_user.get("role") != "admin":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plot not found")
    return {"advice": CropAdviceService.latest(db, plot)}


@router.post("/{plot_id}/health/advice")
def generate_crop_health_advice(plot_id: int, force: bool = Query(False), current_user: dict = Depends(require_admin),
                                db: Session = Depends(get_db)):
    """
    AI advice from the plot's stored crop-health readings (admin only). Uses saved
    readings only, never Copernicus. With the same readings the last advice is
    returned again unless force is set.
    """
    plot = _run(lambda: PlotService.get(db, plot_id))
    try:
        return {"advice": CropAdviceService.generate(db, plot, current_user.get("user_id"), force=force)}
    except NoReading as e:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e))


@router.post("/import/preview")
def import_preview(data: PlotImportPreviewRequest, current_user: dict = Depends(require_admin),
                   db: Session = Depends(get_db)):
    """Match shapes from a KML / GeoJSON file to plots by name and check them. Nothing is saved."""
    return {"items": PlotService.import_preview(db, data.items)}


@router.post("/import")
def import_outlines(data: PlotImportRequest, current_user: dict = Depends(require_admin),
                    db: Session = Depends(get_db)):
    """
    Save imported outlines. Plots with no outline get theirs; an existing outline is
    replaced only when its plot id is in overwrite_plot_ids.
    """
    return PlotService.import_outlines(db, data.items, data.overwrite_plot_ids)


@router.post("/numbered")
def create_numbered(data: PlotNumberedCreate, current_user: dict = Depends(require_admin),
                    db: Session = Depends(get_db)):
    """Create Plot 1 to Plot <up_to> (names only), skipping any that already exist (admin only)"""
    return PlotService.create_numbered(db, data.up_to)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_plot(data: PlotCreate, current_user: dict = Depends(require_admin), db: Session = Depends(get_db)):
    """Create a plot (admin only), with or without an outline"""
    return _run(lambda: PlotService.create(db, data))


@router.get("/{plot_id}/summary")
def plot_summary(plot_id: int, current_user: dict = Depends(require_worker), db: Session = Depends(get_db)):
    """Batch count and harvested / spoilage / rejected kg, plus recent batches (a worker's own only)"""
    plot = _run(lambda: PlotService.get(db, plot_id))
    admin = current_user.get("role") == "admin"
    if not plot.is_active and not admin:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plot not found")
    return PlotService.summary(db, plot, None if admin else current_user.get("user_id"))


@router.put("/{plot_id}")
def update_plot(plot_id: int, data: PlotUpdate, current_user: dict = Depends(require_admin),
                db: Session = Depends(get_db)):
    """Rename, change the outline (null clears it) or note, or deactivate / reactivate (admin only)"""
    return _run(lambda: PlotService.update(db, plot_id, data))


@router.delete("/{plot_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_plot(plot_id: int, current_user: dict = Depends(require_admin), db: Session = Depends(get_db)):
    """Delete a plot with no batches (admin only). A plot with batches must be deactivated instead."""
    _run(lambda: PlotService.delete(db, plot_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
