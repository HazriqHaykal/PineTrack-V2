"""
Waste Management Service
Handles business logic for waste tracking and classification

Waste and harvest stock (each kilogram is deducted once):

  loss_stage "grading"       Fruit sorted out when the batch was graded. The
                             rejection is already on the batch; the record only
                             explains it, so it can never exceed the batch's
                             recorded losses that no other record explains.
  loss_stage "post_grading"  A new loss after grading, during handling. Its kg is
                             added to the batch's spoilage in the same
                             transaction, with the same checks as editing the
                             batch (transport commitments, graded stock), and the
                             change appears on the batch timeline. Editing or
                             deleting the record adjusts the spoilage to match.
  loss_stage "operational"   Waste that is not additional harvested fruit (e.g.
                             crowns trimmed in packing). No stock effect.
  no stage (older records)   Classifies losses already recorded on its batch, as
                             before. Never deducted.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Dict, List, Optional, Tuple

from sqlalchemy import desc, or_
from sqlalchemy.orm import Session

from app.models import Harvest, Waste
from app.schemas import HarvestUpdate, WasteCreate, WasteUpdate
from app.services.batch_service import BatchService, fmt_kg, kg
from app.services import waste_rules
from app.services.waste_rules import HANDLING_METHODS, LOSS_CAUSES, LOSS_STAGES

ZERO = Decimal("0")


class WasteService:
    """Service for waste management operations"""

    # Valid waste types and classifications. Disposal method is free text (older records).
    WASTE_TYPES = waste_rules.WASTE_TYPES
    CLASSIFICATIONS = ["compostable", "recyclable", "non-recyclable"]

    # ── Stock rules ──────────────────────────────────────────────────────

    @staticmethod
    def _explaining_waste_kg(db: Session, harvest_id: int, exclude_id: Optional[int] = None) -> Decimal:
        """Linked waste that explains recorded losses: everything except operational waste"""
        query = db.query(Waste.quantity_kg).filter(
            Waste.harvest_id == harvest_id,
            or_(Waste.loss_stage.is_(None), Waste.loss_stage != "operational"),
        )
        if exclude_id is not None:
            query = query.filter(Waste.id != exclude_id)
        return sum((kg(q) for (q,) in query), ZERO)

    @staticmethod
    def post_grading_kg(db: Session, harvest_id: int) -> Decimal:
        rows = db.query(Waste.quantity_kg).filter(Waste.harvest_id == harvest_id, Waste.loss_stage == "post_grading")
        return sum((kg(q) for (q,) in rows), ZERO)

    @staticmethod
    def _check_grading_room(db: Session, harvest: Harvest, amount, exclude_id: Optional[int] = None) -> None:
        """A 'found at grading' record explains rejection already recorded; it cannot exceed what is unexplained"""
        losses = harvest.yield_breakdown["losses"]
        room = max(losses - WasteService._explaining_waste_kg(db, harvest.id, exclude_id), ZERO)
        if kg(amount) > room:
            raise ValueError(
                f"Batch {harvest.batch_number} has {fmt_kg(losses)} of recorded rejection and spoilage, and only "
                f"{fmt_kg(room)} of it is not yet explained by waste records. For a new loss after grading, "
                f"choose 'After grading' instead"
            )

    @staticmethod
    def _change_spoilage(db: Session, harvest: Harvest, delta, actor_id: Optional[int]) -> None:
        """
        Record a post-grading loss (delta > 0) or its reversal (delta < 0) as
        batch spoilage. An increase passes the same checks as editing the
        batch, so committed transport stock is never left uncovered. The batch
        must be locked by the caller.
        """
        from app.services.harvest_service import HarvestService  # harvest_service imports this module's peers

        delta = kg(delta)
        if delta == 0:
            return
        new_spoilage = max(kg(harvest.spoilage_kg) + delta, ZERO)
        if delta > 0:
            data = HarvestUpdate(spoilage_kg=float(new_spoilage))
            ok, msg = HarvestService.validate_harvest_update(data, harvest)
            if not ok:
                raise ValueError(msg)
            HarvestService._check_grade_based_update(
                harvest, data, None, None, kg(harvest.rejected_at_sorting_kg or 0)
            )
            BatchService.check_harvest_change(db, harvest, float(new_spoilage), None, None)
        before = BatchService.harvest_snapshot(harvest)
        harvest.spoilage_kg = float(new_spoilage)
        harvest.updated_at = datetime.utcnow()
        BatchService.log_harvest_changes(db, before, harvest, actor_id)

    @staticmethod
    def _check_safety(waste_type, loss_cause, classification, notes, handling_method) -> None:
        """A handling method the safety rules forbid for this waste is refused"""
        if not handling_method:
            return
        blocked = waste_rules.restrictions(waste_type, loss_cause, classification, notes)
        if handling_method in blocked:
            raise ValueError(f"{HANDLING_METHODS[handling_method]} is not allowed for this waste. {blocked[handling_method]}")

    # ── CRUD ─────────────────────────────────────────────────────────────

    @staticmethod
    def create_waste(
        db: Session,
        waste_data: WasteCreate,
        user_id: int
    ) -> Waste:
        """
        Create a new waste record, applying its stock effect (see module docstring)

        Raises:
            ValueError: unknown batch, quantity or stage rules, or an unsafe handling method
        """
        stage = waste_data.loss_stage
        if stage in ("grading", "post_grading") and waste_data.harvest_id is None:
            raise ValueError("Link the harvest batch for waste found at or after grading")
        WasteService._check_safety(waste_data.waste_type, waste_data.loss_cause, waste_data.classification,
                                   waste_data.notes, waste_data.handling_method)

        harvest = None
        if waste_data.harvest_id:
            # Locked so two waste entries cannot both pass the capacity check
            harvest = BatchService.lock_batch(db, waste_data.harvest_id)
            if not harvest:
                raise ValueError(f"Harvest {waste_data.harvest_id} not found")
            BatchService.check_waste_capacity(db, harvest, waste_data.quantity_kg)
            if stage == "grading":
                WasteService._check_grading_room(db, harvest, waste_data.quantity_kg)
            elif stage == "post_grading":
                WasteService._change_spoilage(db, harvest, waste_data.quantity_kg, user_id)

        waste = Waste(
            user_id=user_id,
            harvest_id=waste_data.harvest_id,
            waste_type=waste_data.waste_type,
            quantity_kg=waste_data.quantity_kg,
            waste_date=waste_data.waste_date or date.today(),
            classification=waste_data.classification,
            disposal_method=(waste_data.disposal_method or "").strip() or None,
            notes=waste_data.notes,
            loss_cause=waste_data.loss_cause,
            handling_method=waste_data.handling_method,
            loss_stage=stage,
        )
        db.add(waste)
        db.flush()
        BatchService.log_waste_change(db, None, waste, user_id)
        db.commit()
        db.refresh(waste)
        return waste

    @staticmethod
    def get_waste_by_id(db: Session, waste_id: int) -> Optional[Waste]:
        """Get waste record by ID"""
        return db.query(Waste).filter(Waste.id == waste_id).first()

    @staticmethod
    def list_waste(
        db: Session,
        user_id: Optional[int] = None,
        waste_type: Optional[str] = None,
        skip: int = 0,
        limit: int = 100
    ) -> Tuple[List[Waste], int]:
        """
        List waste records with pagination and filters

        Returns:
            Tuple of (waste list, total count)
        """
        query = db.query(Waste)

        if user_id:
            query = query.filter(Waste.user_id == user_id)

        if waste_type:
            query = query.filter(Waste.waste_type == waste_type)

        total = query.count()
        waste_records = query.order_by(
            desc(Waste.waste_date), desc(Waste.id)
        ).offset(skip).limit(limit).all()

        return waste_records, total

    @staticmethod
    def update_waste(
        db: Session,
        waste_id: int,
        waste_data: WasteUpdate,
        actor_id: Optional[int] = None
    ) -> Optional[Waste]:
        """
        Update waste record with whichever fields were provided. A post-grading
        loss keeps its batch and stage (delete and log it again to move it); its
        quantity can change, and the batch spoilage follows.
        """
        waste = db.query(Waste).filter(Waste.id == waste_id).first()
        if not waste:
            return None

        changes = waste_data.model_dump(exclude_unset=True)

        if changes.get("waste_type") is not None and changes["waste_type"] not in WasteService.WASTE_TYPES:
            raise ValueError(f"Invalid waste type. Must be one of: {', '.join(WasteService.WASTE_TYPES)}")

        if changes.get("classification") is not None and changes["classification"] not in WasteService.CLASSIFICATIONS:
            raise ValueError(f"Invalid classification. Must be one of: {', '.join(WasteService.CLASSIFICATIONS)}")

        if changes.get("waste_date") is not None and changes["waste_date"] > date.today():
            raise ValueError("Waste date cannot be in the future")

        if "disposal_method" in changes:
            changes["disposal_method"] = (changes["disposal_method"] or "").strip() or None

        # harvest_id may be set to null to unlink the record from its batch
        if changes.get("harvest_id") is not None:
            if not db.query(Harvest).filter(Harvest.id == changes["harvest_id"]).first():
                raise ValueError(f"Harvest {changes['harvest_id']} not found")

        # These columns are NOT NULL; ignore explicit nulls for them
        for field in ("waste_type", "quantity_kg", "waste_date", "classification"):
            if field in changes and changes[field] is None:
                del changes[field]

        new = {f: changes.get(f, getattr(waste, f)) for f in
               ("harvest_id", "loss_stage", "quantity_kg", "waste_type", "loss_cause", "classification", "notes",
                "handling_method")}

        was_post = waste.loss_stage == "post_grading"
        if was_post and (new["harvest_id"] != waste.harvest_id or new["loss_stage"] != "post_grading"):
            raise ValueError("A loss recorded after grading stays with its batch. Delete it and log it again to change that")
        if not was_post and new["loss_stage"] == "post_grading":
            raise ValueError("Log a new waste record for a loss after grading, so its stock effect is recorded")
        if new["loss_stage"] in ("grading", "post_grading") and new["harvest_id"] is None:
            raise ValueError("Link the harvest batch for waste found at or after grading")
        WasteService._check_safety(new["waste_type"], new["loss_cause"], new["classification"], new["notes"],
                                   new["handling_method"])

        if new["harvest_id"] is not None:
            relinked = new["harvest_id"] != waste.harvest_id
            more = kg(new["quantity_kg"]) > kg(waste.quantity_kg)
            harvest = BatchService.lock_batch(db, new["harvest_id"])
            if relinked or "quantity_kg" in changes:
                BatchService.check_waste_capacity(db, harvest, new["quantity_kg"], exclude_waste_id=waste.id)
            if new["loss_stage"] == "grading" and (relinked or more or new["loss_stage"] != waste.loss_stage):
                WasteService._check_grading_room(db, harvest, new["quantity_kg"], exclude_id=waste.id)
            if was_post:
                WasteService._change_spoilage(db, harvest, kg(new["quantity_kg"]) - kg(waste.quantity_kg), actor_id)

        before = BatchService.waste_snapshot(waste)
        for field, value in changes.items():
            setattr(waste, field, value)

        BatchService.log_waste_change(db, before, waste, actor_id)
        waste.updated_at = datetime.utcnow()
        db.commit()
        db.refresh(waste)
        return waste

    @staticmethod
    def delete_waste(db: Session, waste_id: int, actor_id: Optional[int] = None) -> bool:
        """Delete waste record; a post-grading loss is taken back off the batch spoilage"""
        waste = db.query(Waste).filter(Waste.id == waste_id).first()
        if not waste:
            return False

        if waste.loss_stage == "post_grading" and waste.harvest_id:
            harvest = BatchService.lock_batch(db, waste.harvest_id)
            waste = db.query(Waste).filter(Waste.id == waste_id).first()
            WasteService._change_spoilage(db, harvest, -kg(waste.quantity_kg), actor_id)

        BatchService.log_waste_removed(db, waste, actor_id)
        db.delete(waste)
        db.commit()
        return True

    # ── Statistics ───────────────────────────────────────────────────────

    @staticmethod
    def get_waste_statistics(
        db: Session,
        user_id: Optional[int] = None,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None
    ) -> Dict:
        """
        Waste statistics from recorded data only (quantities in kg). The recovery
        figure uses each record's recorded handling method and the farm's
        configured rates; records without either are counted as not estimated.
        """
        query = db.query(Waste)
        harvest_query = db.query(Harvest)

        if user_id:
            query = query.filter(Waste.user_id == user_id)
            harvest_query = harvest_query.filter(Harvest.user_id == user_id)

        if start_date:
            query = query.filter(Waste.waste_date >= start_date)
            harvest_query = harvest_query.filter(Harvest.harvest_date >= start_date)

        if end_date:
            query = query.filter(Waste.waste_date <= end_date)
            harvest_query = harvest_query.filter(Harvest.harvest_date <= end_date)

        waste_records = query.all()
        harvests = harvest_query.all()
        total_waste = sum(w.quantity_kg for w in waste_records)
        total_harvested = sum(h.quantity_kg for h in harvests)
        rates = waste_rules.load_rates(db)

        by_type: Dict[str, float] = {}
        by_classification: Dict[str, float] = {}
        by_disposal: Dict[str, float] = {}
        by_cause: Dict[str, float] = {}
        by_handling: Dict[str, float] = {}
        by_stage: Dict[str, float] = {}
        estimated = {"records": 0, "kg": 0.0, "revenue": 0.0, "savings": 0.0, "handling_cost": 0.0, "net_benefit": 0.0}
        not_estimated = 0

        def add(bucket, key, amount):
            bucket[key] = round(bucket.get(key, 0) + amount, 2)

        for waste in waste_records:
            add(by_type, waste.waste_type, waste.quantity_kg)
            add(by_classification, waste.classification, waste.quantity_kg)
            add(by_disposal, waste.disposal_method or "unspecified", waste.quantity_kg)
            add(by_cause, waste.loss_cause or "not_recorded", waste.quantity_kg)
            method = waste.handling_method or waste_rules.handling_from_legacy(waste.disposal_method)
            # An older free-text disposal that names no standard method is recorded, just not classified
            add(by_handling, method or ("legacy_text" if waste.disposal_method else "not_recorded"), waste.quantity_kg)
            add(by_stage, waste.loss_stage or "unspecified", waste.quantity_kg)
            v = waste_rules.valuation(waste.quantity_kg, method, rates)
            if v["estimated"]:
                estimated["records"] += 1
                estimated["kg"] += waste.quantity_kg
                for f in ("revenue", "savings", "handling_cost", "net_benefit"):
                    estimated[f] += v[f] or 0
            else:
                not_estimated += 1

        top_cause = max(((c, q) for c, q in by_cause.items() if c != "not_recorded"), key=lambda kv: kv[1], default=None)
        return {
            "total_waste_kg": round(total_waste, 2),
            "total_records": len(waste_records),
            "by_type": by_type,
            "by_classification": by_classification,
            "by_disposal_method": by_disposal,
            "by_cause": by_cause,
            "by_handling_method": by_handling,
            "by_stage": by_stage,
            "top_cause": {"cause": top_cause[0], "label": LOSS_CAUSES[top_cause[0]], "kg": top_cause[1]} if top_cause else None,
            # Rejected produce as recorded on the batches harvested in the period
            "rejected_produce_kg": round(sum(h.rejected_kg or 0 for h in harvests), 2),
            # Waste as a share of everything harvested in the same period
            "waste_percentage": round(total_waste / total_harvested * 100, 2) if total_harvested else 0.0,
            # Estimate from configured rates and recorded handling; never actual income
            "recovery_estimate": {**{k: round(v, 2) for k, v in estimated.items()}, "not_estimated_records": not_estimated},
            "labels": {"causes": LOSS_CAUSES, "handling_methods": HANDLING_METHODS, "stages": LOSS_STAGES},
        }

    @staticmethod
    def validate_waste_data(waste_data: WasteCreate) -> Tuple[bool, Optional[str]]:
        """Validate waste data"""
        if waste_data.quantity_kg <= 0:
            return False, "Quantity must be greater than 0"

        if waste_data.waste_type not in WasteService.WASTE_TYPES:
            return False, f"Invalid waste type. Must be one of: {', '.join(WasteService.WASTE_TYPES)}"

        if waste_data.classification not in WasteService.CLASSIFICATIONS:
            return False, f"Invalid classification. Must be one of: {', '.join(WasteService.CLASSIFICATIONS)}"

        if waste_data.waste_date and waste_data.waste_date > date.today():
            return False, "Waste date cannot be in the future"

        return True, None
