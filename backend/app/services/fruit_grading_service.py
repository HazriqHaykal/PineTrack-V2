"""
Semi-automatic per-fruit grading

The worker weighs and inspects one pineapple at a time; the rules in
fruit_grading_rules suggest a grade and the worker confirms or changes it.

Quantity accounting (never counts a fruit twice):
  After every save or undo the batch's grade kg and damaged / rejected kg at
  sorting are recalculated from scratch from the active (not undone) fruit and
  written through GradingService, the same path as manual kg entry. Yield,
  waste and transport stock therefore keep working unchanged. Weight not yet
  graded stays pending.

  A batch started on the grading screen (weight_from_fruit) has no typed total:
  its harvested weight is always the sum of its active fruit, rejected included,
  so nothing is pending. It is created together with its first fruit, so there is
  never an empty 0 kg batch; undoing its only fruit deletes the batch again.

  A batch is graded either by hand (kg per grade) or fruit by fruit, never both:
  per-fruit grading only starts on a batch without a manual breakdown, and the
  manual entry is closed while the batch has a grading session.

  "Finish grading" logs the rejected fruit in Waste Management, one grading-
  stage record per (waste type, loss cause). Those records only explain the
  rejection already on the batch, so they deduct nothing. Reopening deletes
  them, so finishing again never duplicates them.

Grading rules live in app_settings under SETTINGS_KEY. Until the admin saves
rules, the proposed values are returned and labelled as not yet confirmed.
"""

import json
from datetime import datetime, timezone
from typing import Dict, List, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import AppSetting, BatchEvent, FruitGrading, FruitGradingSession, Harvest, User, Waste
from app.schemas import FruitBatchCreate, FruitMeasurements, HarvestCreate, HarvestUpdate
from app.services import fruit_grading_rules as rules_mod
from app.services.batch_service import BatchService, fmt_kg
from app.services.grading_service import GradingService
from app.services.harvest_service import HarvestService
from app.services.waste_service import WasteService
from app.services.yield_calc import GRADES, ZERO, kg

SETTINGS_KEY = "fruit_grading_rules"


def _now() -> datetime:
    return datetime.now(timezone.utc)


class FruitGradingService:

    # ── Rules ────────────────────────────────────────────────────────────

    @staticmethod
    def _settings(db: Session):
        row = db.query(AppSetting).first()
        try:
            data = json.loads(row.data or "{}") if row else {}
        except ValueError:
            data = {}
        return row, data

    @staticmethod
    def load_rules(db: Session) -> Dict:
        _, data = FruitGradingService._settings(db)
        stored = data.get(SETTINGS_KEY)
        if not stored:
            grades = {g: dict(v) for g, v in rules_mod.PROPOSED_RULES.items()}
            stored = {"grades": grades, "confirmed": False, "updated_at": None, "updated_by": None}
        grades = {g: {f: (stored.get("grades") or {}).get(g, {}).get(f) for f in rules_mod.RULE_FIELDS} for g in GRADES}
        missing = rules_mod.missing_rules(grades)
        return {
            "grades": grades,
            "confirmed": bool(stored.get("confirmed")),
            "note": None if stored.get("confirmed") else rules_mod.PROPOSED_NOTE,
            "complete": not missing,
            "missing": missing,
            "updated_at": stored.get("updated_at"),
            "updated_by": stored.get("updated_by"),
            "look_levels": list(rules_mod.LOOK_LEVELS),
            "shape_levels": list(rules_mod.SHAPE_LEVELS),
            "defects": rules_mod.DEFECTS,
        }

    @staticmethod
    def save_rules(db: Session, grades: Dict[str, Dict], confirmed: bool, actor_id: int) -> Dict:
        """Admin only (checked by the router). Raises ValueError for invalid rules."""
        clean = {g: {f: (grades.get(g) or {}).get(f) for f in rules_mod.RULE_FIELDS} for g in GRADES}
        rules_mod.validate_rules(clean)
        row, data = FruitGradingService._settings(db)
        if row is None:
            row = AppSetting(data="{}")
            db.add(row)
        actor = db.query(User).filter(User.id == actor_id).first()
        data[SETTINGS_KEY] = {
            "grades": clean,
            "confirmed": bool(confirmed),
            "updated_at": _now().isoformat(),
            "updated_by": (actor.full_name or actor.username) if actor else None,
        }
        row.data = json.dumps(data)
        db.commit()
        return FruitGradingService.load_rules(db)

    @staticmethod
    def suggest(db: Session, data: FruitMeasurements) -> Dict:
        rules = FruitGradingService.load_rules(db)
        return rules_mod.suggest_grade(
            rules["grades"], data.weight_kg, data.sunburn_percent, data.look_level, data.shape_level, data.defects,
        )

    # ── Batch state ──────────────────────────────────────────────────────

    @staticmethod
    def _active(db: Session, harvest_id: int) -> List[FruitGrading]:
        return (db.query(FruitGrading)
                .filter(FruitGrading.harvest_id == harvest_id, FruitGrading.undone_at.is_(None))
                .order_by(FruitGrading.fruit_no).all())

    @staticmethod
    def _totals(fruit: List[FruitGrading]) -> Dict[str, Dict]:
        totals = {g: {"count": 0, "kg": ZERO} for g in rules_mod.FINAL_GRADES}
        for f in fruit:
            totals[f.final_grade]["count"] += 1
            totals[f.final_grade]["kg"] += kg(f.weight_kg)
        return totals

    @staticmethod
    def start_blocker(harvest: Harvest) -> Optional[str]:
        """Why per-fruit grading cannot start on this batch, or None"""
        if harvest.fruit_session is not None:
            return None
        if harvest.grading_basis == "grade_based":
            return ("This batch was already graded by entering kg per grade. Keep using that method, "
                    "so no fruit is counted twice.")
        if harvest.grading_basis == "legacy":
            return "This batch has a single overall grade from an older record and cannot be graded fruit by fruit."
        return None

    @staticmethod
    def state(db: Session, harvest: Harvest) -> Dict:
        fruit = FruitGradingService._active(db, harvest.id)
        totals = FruitGradingService._totals(fruit)
        graded = sum((t["kg"] for t in totals.values()), ZERO)
        harvested = kg(harvest.quantity_kg)
        session = harvest.fruit_session
        next_no = (db.query(func.max(FruitGrading.fruit_no)).filter(FruitGrading.harvest_id == harvest.id).scalar() or 0) + 1
        return {
            "batch_id": harvest.id,
            "batch_number": harvest.batch_number,
            "field_name": harvest.field_name,
            "harvest_date": harvest.harvest_date,
            "worker_name": (harvest.user.full_name or harvest.user.username) if harvest.user else None,
            "status": "finished" if session and session.finished_at else "open" if session else "not_started",
            "weight_from_fruit": bool(session and session.weight_from_fruit),
            "start_blocker": FruitGradingService.start_blocker(harvest),
            "harvested_kg": float(harvested),
            "graded_kg": float(graded),
            "remaining_kg": float(max(harvested - graded, ZERO)),
            "next_fruit_no": next_no,
            "totals": [{"grade": g, "count": totals[g]["count"], "kg": float(totals[g]["kg"])}
                       for g in rules_mod.FINAL_GRADES],
            "fruit": [FruitGradingService.serialize(f) for f in reversed(fruit)],  # newest first
            "finished_at": session.finished_at if session else None,
        }

    @staticmethod
    def serialize(f: FruitGrading) -> Dict:
        return {
            "id": f.id, "fruit_no": f.fruit_no, "weight_kg": f.weight_kg, "sunburn_percent": f.sunburn_percent,
            "look_level": f.look_level, "shape_level": f.shape_level, "defects": f.defect_list,
            "suggested_grade": f.suggested_grade, "final_grade": f.final_grade,
            "changed": f.suggested_grade is not None and f.suggested_grade != f.final_grade,
            "created_at": f.created_at,
        }

    # ── Writing the batch totals ─────────────────────────────────────────

    @staticmethod
    def _sync_batch(db: Session, harvest: Harvest) -> None:
        """
        Recalculate the batch's grade kg and damaged / rejected kg from its active
        fruit (caller commits). Uses the same checks as a manual grading edit, so
        committed pickups and deliveries are never left without stock.
        """
        fruit = FruitGradingService._active(db, harvest.id)
        totals = FruitGradingService._totals(fruit)
        new_sorted = totals[rules_mod.REJECTED]["kg"]
        session = harvest.fruit_session
        if session is not None and session.weight_from_fruit and fruit:
            # No typed total: the harvest is exactly the fruit graded, so nothing is pending
            harvest.quantity_kg = float(sum((kg(f.weight_kg) for f in fruit), ZERO))
        graded_before = harvest.grading_basis == "grade_based"
        old_sorted = kg(harvest.rejected_at_sorting_kg or 0) if graded_before else ZERO
        rejected_after = kg(harvest.rejected_after_grading_kg or 0) if graded_before else None

        if not fruit:
            # Every fruit undone: back to an ungraded batch
            rejected = max(kg(harvest.rejected_kg) - old_sorted, ZERO)
            BatchService.check_harvest_change(db, harvest, None, float(rejected), None, grade_rows=[], sorted_out_kg=None)
            harvest.grades.clear()
            harvest.sorted_out_kg = None
            harvest.quality_grade = "ungraded"
            harvest.rejected_kg = float(rejected)
            if harvest.harvest_status == "graded":
                harvest.harvest_status = "pending"
            return

        grades = {g: float(totals[g]["kg"]) for g in GRADES}
        quantities = GradingService.validate_breakdown(harvest.quantity_kg, grades, float(new_sorted))
        policy = GradingService.current_policy(db)
        rows = GradingService.proposed_rows(quantities, policy)
        if rejected_after is not None:
            rejected = new_sorted + rejected_after  # keep rejection recorded after grading
        else:
            rejected = max(kg(harvest.rejected_kg), new_sorted)  # same rule as a first manual grading
        HarvestService._check_grade_based_update(
            harvest, HarvestUpdate(grades=grades, non_marketable_kg=float(new_sorted)), rows, float(rejected), new_sorted,
        )
        BatchService.check_harvest_change(db, harvest, None, float(rejected), None, rows, new_sorted)
        GradingService.apply_breakdown(harvest, quantities, policy, new_sorted)
        harvest.rejected_kg = float(rejected)
        classified = sum(quantities.values(), ZERO) + new_sorted
        if harvest.harvest_status == "graded" and classified < kg(harvest.quantity_kg):
            harvest.harvest_status = "pending"  # an undo left fruit to grade again

    # ── Actions ──────────────────────────────────────────────────────────

    @staticmethod
    def add_fruit(db: Session, harvest_id: int, data, actor_id: int) -> Dict:
        """
        Save one fruit and update the batch totals in one transaction.

        Raises:
            ValueError: batch closed, finished, or the fruit would exceed the harvested weight
        """
        harvest = BatchService.lock_batch(db, harvest_id)
        try:
            blocker = FruitGradingService.start_blocker(harvest)
            if blocker:
                raise ValueError(blocker)
            session = harvest.fruit_session
            if session and session.finished_at:
                raise ValueError("Grading of this batch is finished. Ask an admin to reopen it to grade more fruit.")

            fruit = FruitGradingService._active(db, harvest.id)
            graded = sum((kg(f.weight_kg) for f in fruit), ZERO)
            harvested = kg(harvest.quantity_kg)
            remaining = max(harvested - graded, ZERO)
            auto_weight = bool(session and session.weight_from_fruit)
            if not auto_weight and kg(data.weight_kg) > remaining:
                raise ValueError(
                    f"This fruit ({fmt_kg(kg(data.weight_kg))}) is more than the {fmt_kg(remaining)} left to grade "
                    f"in batch {harvest.batch_number} (harvested {fmt_kg(harvested)}, graded {fmt_kg(graded)}). "
                    f"Check the weight. If the batch's harvested weight was recorded wrongly, correct it first."
                )

            rules = FruitGradingService.load_rules(db)
            suggestion = rules_mod.suggest_grade(
                rules["grades"], data.weight_kg, data.sunburn_percent, data.look_level, data.shape_level, data.defects,
            )
            if session is None:
                session = FruitGradingSession(harvest_id=harvest.id, started_by=actor_id)
                db.add(session)
                harvest.fruit_session = session
                BatchService.record_event(
                    db, harvest.id, "fruit_grading_started", "Per-fruit grading started.", actor_id, "harvest",
                )
            next_no = (db.query(func.max(FruitGrading.fruit_no))
                       .filter(FruitGrading.harvest_id == harvest.id).scalar() or 0) + 1
            row = FruitGrading(
                harvest_id=harvest.id,
                fruit_no=next_no,
                weight_kg=float(kg(data.weight_kg)),
                sunburn_percent=data.sunburn_percent,
                look_level=data.look_level,
                shape_level=data.shape_level,
                defects=",".join(d for d in rules_mod.DEFECTS if d in data.defects) or None,
                suggested_grade=suggestion["grade"],
                final_grade=data.final_grade,
                rules_snapshot=json.dumps({"grades": rules["grades"], "confirmed": rules["confirmed"]}),
                graded_by=actor_id,
            )
            db.add(row)
            db.flush()
            FruitGradingService._sync_batch(db, harvest)
            db.commit()
        except Exception:
            db.rollback()
            raise
        db.refresh(harvest)
        return FruitGradingService.state(db, harvest)

    @staticmethod
    def create_batch(db: Session, data: FruitBatchCreate, actor_id: int) -> Dict:
        """
        Register a batch from the grading screen together with its first fruit.
        The harvested weight starts at that fruit's weight and follows the fruit from then on.
        """
        first = data.first_fruit
        harvest = HarvestService.create_harvest(db, HarvestCreate(
            field_name=data.field_name.strip(),
            plot_id=data.plot_id,
            harvest_date=data.harvest_date,
            quantity_kg=first.weight_kg,
            maturity_index=data.maturity_index,
            hormone_application_date=data.hormone_application_date,
            brix=data.brix,
            notes=data.notes,
        ), actor_id)
        try:
            session = FruitGradingSession(harvest_id=harvest.id, started_by=actor_id, weight_from_fruit=True)
            db.add(session)
            harvest.fruit_session = session
            event = (db.query(BatchEvent)
                     .filter(BatchEvent.batch_id == harvest.id, BatchEvent.event_type == "harvest_created").first())
            if event is not None:
                event.description = (f"Batch {harvest.batch_number} registered from {harvest.field_name} for per-fruit "
                                     f"grading; its harvested weight is the sum of the graded fruit.")
            db.commit()
        except Exception:
            db.rollback()
            db.delete(harvest)
            db.commit()
            raise
        try:
            return FruitGradingService.add_fruit(db, harvest.id, first, actor_id)
        except Exception:
            # Never leave an empty batch behind
            HarvestService.delete_harvest(db, harvest.id)
            raise

    @staticmethod
    def undo_fruit(db: Session, harvest_id: int, fruit_id: int, actor_id: int) -> Dict:
        harvest = BatchService.lock_batch(db, harvest_id)
        try:
            session = harvest.fruit_session
            if session and session.finished_at:
                raise ValueError("Grading of this batch is finished. Ask an admin to reopen it to undo a fruit.")
            row = (db.query(FruitGrading)
                   .filter(FruitGrading.id == fruit_id, FruitGrading.harvest_id == harvest.id).first())
            if row is None:
                raise LookupError("Fruit record not found in this batch")
            if row.undone_at is not None:
                raise ValueError(f"Fruit no. {row.fruit_no} was already undone")
            if session and session.weight_from_fruit and len(FruitGradingService._active(db, harvest.id)) == 1:
                # The batch exists only because of this fruit: remove it rather than leave a 0 kg batch
                number = harvest.batch_number
                db.rollback()
                HarvestService.delete_harvest(db, harvest_id)
                return {"status": "deleted", "batch_id": harvest_id, "batch_number": number}
            row.undone_at = _now()
            row.undone_by = actor_id
            db.flush()
            FruitGradingService._sync_batch(db, harvest)
            db.commit()
        except Exception:
            db.rollback()
            raise
        db.refresh(harvest)
        return FruitGradingService.state(db, harvest)

    @staticmethod
    def finish(db: Session, harvest_id: int, actor_id: int) -> Dict:
        """
        Close grading and log the rejected fruit as grading-stage waste, one record
        per (waste type, loss cause). The records are remembered on the session so
        reopening removes them.
        """
        harvest = BatchService.lock_batch(db, harvest_id)
        try:
            session = harvest.fruit_session
            if session is None:
                raise ValueError("No fruit has been graded in this batch yet")
            if session.finished_at:
                raise ValueError("Grading of this batch is already finished")
            fruit = FruitGradingService._active(db, harvest.id)
            if not fruit:
                raise ValueError("No fruit has been graded in this batch yet")

            groups: Dict[tuple, Dict] = {}
            for f in fruit:
                if f.final_grade != rules_mod.REJECTED:
                    continue
                key = rules_mod.waste_for(f.defect_list)
                g = groups.setdefault(key, {"kg": ZERO, "count": 0, "defects": set()})
                g["kg"] += kg(f.weight_kg)
                g["count"] += 1
                g["defects"].update(f.defect_list)

            total = sum((g["kg"] for g in groups.values()), ZERO)
            if total > 0:
                WasteService._check_grading_room(db, harvest, total)
            created: List[int] = []
            for (waste_type, cause), g in groups.items():
                found = [rules_mod.DEFECTS[d] for d in rules_mod.DEFECTS if d in g["defects"]]
                detail = f" ({', '.join(found)})" if found else ""
                waste = Waste(
                    user_id=actor_id,
                    harvest_id=harvest.id,
                    waste_type=waste_type,
                    quantity_kg=float(g["kg"]),
                    waste_date=harvest.harvest_date,
                    classification="compostable",
                    loss_cause=cause,
                    loss_stage="grading",
                    notes=(f"Rejected at per-fruit grading of batch {harvest.batch_number}: "
                           f"{g['count']} fruit{detail}."),
                )
                db.add(waste)
                db.flush()
                BatchService.log_waste_change(db, None, waste, actor_id)
                created.append(waste.id)

            session.finished_at = _now()
            session.finished_by = actor_id
            session.waste_ids = json.dumps(created)
            totals = FruitGradingService._totals(fruit)
            summary = ", ".join(f"{g if g != 'rejected' else 'Rejected'} {totals[g]['count']}"
                                for g in rules_mod.FINAL_GRADES if totals[g]["count"])
            BatchService.record_event(
                db, harvest.id, "fruit_grading_finished",
                f"Per-fruit grading finished: {len(fruit)} fruit ({summary}).", actor_id, "harvest",
                metadata={"fruit": len(fruit), "waste_ids": created},
            )
            db.commit()
        except Exception:
            db.rollback()
            raise
        db.refresh(harvest)
        return FruitGradingService.state(db, harvest)

    @staticmethod
    def reopen(db: Session, harvest_id: int, actor_id: int) -> Dict:
        """Admin only. Removes the waste records "Finish grading" created, so finishing again recreates them once."""
        harvest = BatchService.lock_batch(db, harvest_id)
        try:
            session = harvest.fruit_session
            if session is None or session.finished_at is None:
                raise ValueError("Grading of this batch is not finished")
            for waste_id in json.loads(session.waste_ids or "[]"):
                waste = db.query(Waste).filter(Waste.id == waste_id).first()
                if waste is not None:  # an admin may already have deleted it
                    BatchService.log_waste_removed(db, waste, actor_id)
                    db.delete(waste)
            session.finished_at = None
            session.finished_by = None
            session.waste_ids = None
            BatchService.record_event(db, harvest.id, "fruit_grading_reopened", "Per-fruit grading reopened.",
                                      actor_id, "harvest")
            db.commit()
        except Exception:
            db.rollback()
            raise
        db.refresh(harvest)
        return FruitGradingService.state(db, harvest)
