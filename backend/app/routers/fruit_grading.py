"""
Per-fruit (semi-automatic) grading API

Permissions are enforced here, not only on the screen:
  - grading rules: anyone signed in as worker or admin can read them; only an admin can change them
  - a batch's fruit: its own worker or an admin can view, add, undo and finish
  - reopening a finished batch: admin only
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.config import get_db
from app.middleware.rbac import require_admin, require_worker
from app.models import Harvest
from app.schemas import FruitBatchCreate, FruitGradeInput, FruitGradingRulesUpdate, FruitMeasurements
from app.services.fruit_grading_service import FruitGradingService

router = APIRouter()


def _batch(db: Session, harvest_id: int, user: dict) -> Harvest:
    harvest = db.query(Harvest).filter(Harvest.id == harvest_id).first()
    if not harvest:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Harvest batch not found")
    if user.get("role") != "admin" and harvest.user_id != user.get("user_id"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only grade your own harvest batches")
    return harvest


def _run(action):
    try:
        return action()
    except LookupError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/rules")
def get_rules(current_user: dict = Depends(require_worker), db: Session = Depends(get_db)):
    """Grading rules used for suggestions; proposed values until the admin saves and confirms them"""
    return FruitGradingService.load_rules(db)


@router.put("/rules")
def update_rules(data: FruitGradingRulesUpdate, current_user: dict = Depends(require_admin),
                 db: Session = Depends(get_db)):
    """Save the grading rules (admin only). A missing value means no grade is suggested."""
    grades = {g: r.model_dump() for g, r in data.grades.items()}
    return _run(lambda: FruitGradingService.save_rules(db, grades, data.confirmed, current_user["user_id"]))


@router.post("/suggest")
def suggest(data: FruitMeasurements, current_user: dict = Depends(require_worker), db: Session = Depends(get_db)):
    """Suggested grade for one fruit's measurements; nothing is saved"""
    return FruitGradingService.suggest(db, data)


@router.post("/batches", status_code=status.HTTP_201_CREATED)
def create_batch(data: FruitBatchCreate, current_user: dict = Depends(require_worker), db: Session = Depends(get_db)):
    """
    Register a batch from the grading screen with its first fruit. No total is typed:
    the harvested weight is the sum of the graded fruit. The batch belongs to the caller.
    """
    return _run(lambda: FruitGradingService.create_batch(db, data, current_user["user_id"]))


@router.get("/batches/{harvest_id}")
def batch_state(harvest_id: int, current_user: dict = Depends(require_worker), db: Session = Depends(get_db)):
    return FruitGradingService.state(db, _batch(db, harvest_id, current_user))


@router.post("/batches/{harvest_id}/fruit", status_code=status.HTTP_201_CREATED)
def add_fruit(harvest_id: int, data: FruitGradeInput, current_user: dict = Depends(require_worker),
              db: Session = Depends(get_db)):
    """Save one fruit with its suggested and final grade; the batch totals are recalculated"""
    _batch(db, harvest_id, current_user)
    return _run(lambda: FruitGradingService.add_fruit(db, harvest_id, data, current_user["user_id"]))


@router.post("/batches/{harvest_id}/fruit/{fruit_id}/undo")
def undo_fruit(harvest_id: int, fruit_id: int, current_user: dict = Depends(require_worker),
               db: Session = Depends(get_db)):
    """Undo a wrong entry; it stops counting in the batch totals but stays on record"""
    _batch(db, harvest_id, current_user)
    return _run(lambda: FruitGradingService.undo_fruit(db, harvest_id, fruit_id, current_user["user_id"]))


@router.post("/batches/{harvest_id}/finish")
def finish(harvest_id: int, current_user: dict = Depends(require_worker), db: Session = Depends(get_db)):
    """Close grading and log rejected fruit in Waste Management once"""
    _batch(db, harvest_id, current_user)
    return _run(lambda: FruitGradingService.finish(db, harvest_id, current_user["user_id"]))


@router.post("/batches/{harvest_id}/reopen")
def reopen(harvest_id: int, current_user: dict = Depends(require_admin), db: Session = Depends(get_db)):
    """Reopen a finished batch (admin only); its finish-time waste records are removed"""
    _batch(db, harvest_id, current_user)
    return _run(lambda: FruitGradingService.reopen(db, harvest_id, current_user["user_id"]))
