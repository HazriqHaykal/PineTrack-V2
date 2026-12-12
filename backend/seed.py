"""
Seed the database with login accounts and a small post-harvest demonstration data set.

Run from the backend folder:
    python seed.py                  # add accounts + demo data if there are no harvest batches yet
    python seed.py --postharvest    # replace only the post-harvest data (keeps accounts and Sulur data)
    python seed.py --reset          # wipe every table first, then seed

Accounts created:
    admin   / admin123    (admin)
    hazriq  / worker123   (worker)
    ibrahim / worker123   (worker)
    arif    / worker123   (worker)

Sulur (seed stock) demo data is added only when the Sulur tables are empty.

Farm plots: the names Plot 1 to Plot 20 are added if missing, with no outline. Real
outlines are drawn or imported by the admin on the Farm Map page; none is invented
here. Plots are shared with Sulur, so --postharvest keeps them. The sample batches
are linked to a few of these plots.

The demo data is created through the same services the API uses, so every batch has a
grade breakdown (no legacy single-grade batches), a consistent traceability timeline,
sorted-out waste records and transport allocations that respect available stock. One
extra batch is graded fruit by fruit and finished, for demonstrating per-fruit grading.
"""

import sys
from datetime import date, datetime, time, timedelta

from app.config import Base, SessionLocal, engine
from app.models import (
    AILog, BatchEvent, FruitGrading, FruitGradingSession, Harvest, HarvestGrade, MarketabilityPolicy, Plot,
    QualityTarget, Schedule, SulurBatch, Transport, User, Waste,
)
from app.routers.sulur import ensure_sample_sulur_data
from app.schemas import (
    CollectionConfirm, FruitBatchCreate, FruitGradeInput, HarvestCreate, HarvestUpdate, TransportCreate, WasteCreate,
)
from app.services.auth_service import create_user
from app.services.fruit_grading_service import FruitGradingService
from app.services.harvest_service import HarvestService
from app.services.transport_service import TransportService
from app.services.waste_service import WasteService

ACCOUNTS = [
    ("admin", "admin@pinetrack.com", "admin123", "admin", "Admin"),
    ("hazriq", "hazriq@pinetrack.com", "worker123", "worker", "Hazriq"),
    ("ibrahim", "ibrahim@pinetrack.com", "worker123", "worker", "Ibrahim"),
    ("arif", "arif@pinetrack.com", "worker123", "worker", "Arif"),
]

# The farm's real plot names. Names only: outlines come from the admin, never from here.
PLOT_NAMES = [f"Plot {n}" for n in range(1, 21)]

# One entry per harvest batch, oldest first so batch numbers follow harvest order.
#   field:       a plot name from PLOT_NAMES; the batch is linked to that plot
#   grades:      kg per grade (None = not graded yet); a single entry makes a one-grade batch
#   sorted_out:  (kg, reason, loss cause) unsellable fruit removed at sorting, logged as grading-stage waste
#   update:      follow-up change a few days later (status, spoilage)
#   transports:  buyer pickups (the farm's current practice) or farm deliveries, see PICKUP / DELIVERY below
#   waste:       extra waste logged by hand: (days ago, type, kg, classification, disposal, loss cause, notes)
#
# Buyer names are sample data for demonstration, not real customers.
SAMPLE_NOTE = "Sample data: demonstration buyer, not a real customer."


def PICKUP(staff, buyer, cargo, scheduled_ago, status, collected_ago=None, collected_kg=None):
    """Buyer collects at the farm: pending (scheduled) -> ready -> collected"""
    return {"type": "buyer_pickup", "staff": staff, "buyer": f"{buyer} (sample)", "cargo": cargo,
            "scheduled_ago": scheduled_ago, "status": status, "done_ago": collected_ago, "collected_kg": collected_kg}


def DELIVERY(driver, destination, vehicle, cargo, scheduled_ago, status, delivered_ago=None):
    """Farm delivers to a destination: pending -> in_transit -> delivered"""
    return {"type": "farm_delivery", "staff": driver, "destination": destination, "vehicle": vehicle,
            "cargo": cargo, "scheduled_ago": scheduled_ago, "status": status, "done_ago": delivered_ago}


BATCHES = [
    {
        "worker": "arif", "days_ago": 16, "field": "Plot 1", "kg": 200, "ripeness": 8,
        "grades": {"A": 120, "B": 55, "C": 15, "D": 5}, "sorted_out": (5, "damaged", "rodent_attack"),
        "notes": "Good size and colour across the block",
        "update": {"days_ago": 15, "harvest_status": "processed", "spoilage_kg": 2},
        "transports": [
            # Delivered on the scheduled day (on time)
            DELIVERY("arif", "Seremban Distribution Centre", "NSA 3456", 180, 15, "delivered", 15),
        ],
        "waste": [
            (15, "rotten", 2, "compostable", "Compost pit", "disease_decay", "Spoiled in storage before dispatch"),
            (15, "unused_parts", 12, "recyclable", "Animal feed", "other_unknown", "Crowns and peel from trimming"),
        ],
    },
    {
        "worker": "ibrahim", "days_ago": 12, "field": "Plot 12", "kg": 120, "ripeness": 10,
        "grades": {"D": 90}, "sorted_out": (30, "overripe", "overripening"),
        "notes": "Harvest delayed by rain, most fruit overripe",
        "update": {"days_ago": 11, "harvest_status": "rejected"},
        "transports": [],
        "waste": [
            (11, "unused_parts", 8, "recyclable", "Animal feed", "other_unknown", "Crowns removed before disposal"),
        ],
    },
    {
        "worker": "hazriq", "days_ago": 8, "field": "Plot 5", "kg": 150, "ripeness": 7,
        "grades": {"B": 145}, "sorted_out": (5, "damaged", "handling_damage"),
        "notes": "Uniform medium-size fruit, all Grade B",
        "update": {"days_ago": 7, "harvest_status": "processed", "spoilage_kg": 3},
        "transports": [
            # Partial collection: the buyer took 118 of the 120 kg planned; the rest returns to stock
            PICKUP("hazriq", "Haykal", 120, 7, "collected", collected_ago=7, collected_kg=118),
        ],
        "waste": [
            (7, "rotten", 3, "compostable", "Compost pit", "disease_decay", "Spoilage found during packing"),
        ],
    },
    {
        "worker": "arif", "days_ago": 5, "field": "Plot 8", "kg": 160, "ripeness": 8,
        "grades": {"A": 90, "B": 45, "C": 15, "D": 6}, "sorted_out": (4, "damaged", "rodent_attack"),
        "notes": None,
        "update": {"days_ago": 4, "harvest_status": "graded"},
        "transports": [
            PICKUP("ibrahim", "Hazriq", 140, 0, "ready"),
        ],
        "waste": [],
    },
    {
        "worker": "ibrahim", "days_ago": 3, "field": "Plot 2", "kg": 180, "ripeness": 9,
        "grades": {"A": 175}, "sorted_out": (5, "damaged", "physical_damage"),
        "notes": "Premium all Grade A batch for wholesale buyer",
        "update": {"days_ago": 2, "harvest_status": "graded"},
        "transports": [
            PICKUP("hazriq", "Aiman", 150, -1, "pending"),
        ],
        "waste": [],
    },
    {
        "worker": "hazriq", "days_ago": 1, "field": "Plot 3", "kg": 140, "ripeness": 7,
        "grades": None, "sorted_out": None,
        "notes": "Awaiting sorting and grading",
        "update": None,
        "transports": [],
        "waste": [],
    },
]

# A finished per-fruit (semi-automatic) grading batch, graded today so batch numbers stay in
# harvest order. No total is typed: the harvested kg is the sum of these fruit, rejected included.
# Grades are checked against the proposed rules in Settings (not yet confirmed by the farm).
#   (weight kg, sunburn %, look 0-2, shape 0-2, severe defects, final grade chosen by the worker)
FRUIT_BATCH = {
    "worker": "hazriq", "field": "Plot 5", "notes": "Sample per-fruit grading batch for demonstration",
    "fruit": [
        (2.20, 3, 0, 0, [], "AA"),
        (2.05, 5, 0, 0, [], "AA"),
        (1.70, 8, 1, 0, [], "A"),
        (1.55, 6, 1, 0, [], "B"),   # suggested A; the worker judged it B (suggested and final both kept)
        (1.60, 12, 0, 0, [], "B"),  # sunburn over 10% keeps it out of A
        (1.30, 10, 1, 1, [], "B"),
        (1.00, 20, 2, 1, [], "C"),
        (0.90, 15, 1, 1, [], "C"),
        (0.70, 30, 2, 2, [], "D"),
        (1.80, 0, 0, 0, ["rodent_bite"], "rejected"),  # logged as waste with loss cause Rodent Attack
    ],
}

# (worker, days from today, task type, priority, status, details)
SCHEDULES = [
    ("arif", -5, "sorting_grading", "high", "completed", "Sort and grade Plot 8 harvest"),
    ("ibrahim", -3, "inspection", "medium", "completed", "Quality inspection - Plot 2 batch"),
    ("hazriq", 0, "sorting_grading", "high", "in_progress", "Sort and grade Plot 3 harvest"),
    ("ibrahim", 0, "pickup_preparation", "high", "in_progress",
     "Hand over Plot 8 batch (140 kg) to sample buyer Hazriq at the collection point"),
    ("arif", 0, "packaging", "medium", "pending", "Pack Plot 2 batch for sample buyer Aiman's pickup"),
    ("hazriq", 1, "pickup_preparation", "medium", "pending",
     "Stage 150 kg of Plot 2 crates at the collection point for Aiman"),
    ("hazriq", 1, "pickup_preparation", "high", "pending",
     "Hand over Plot 2 batch to sample buyer Aiman and confirm the collected quantity"),
    ("arif", 2, "waste_handling", "low", "pending", "Move rejected Plot 12 fruit to compost"),
]

# Post-harvest tables, children first so foreign keys never block a delete
POSTHARVEST_TABLES = [BatchEvent, HarvestGrade, FruitGrading, FruitGradingSession, Waste, Schedule, Transport, AILog,
                      Harvest, MarketabilityPolicy]


def _at(day: date, hour: int) -> datetime:
    return datetime.combine(day, time(hour, 0))


def _backdate(db, model, since_id: int, when: datetime) -> None:
    """Give rows created by the last step the date the step happened, so timelines read naturally"""
    db.query(model).filter(model.id > since_id).update({model.created_at: when}, synchronize_session=False)


def _last_id(db, model) -> int:
    row = db.query(model.id).order_by(model.id.desc()).first()
    return row[0] if row else 0


def ensure_plots(db) -> dict:
    """Add any missing plot names (no outline); existing plots and their outlines are left alone"""
    existing = {p.name: p for p in db.query(Plot).all()}
    added = [name for name in PLOT_NAMES if name not in existing]
    for name in added:
        db.add(Plot(name=name, is_active=True))
    db.commit()
    if added:
        print(f"Added {len(added)} plot names (no outlines): {added[0]} to {added[-1]}.")
    return {p.name: p for p in db.query(Plot).all()}


def wipe_postharvest(db) -> None:
    for model in POSTHARVEST_TABLES:
        db.query(model).delete(synchronize_session=False)
    db.commit()


def seed_postharvest(db, users, plots) -> None:
    today = date.today()

    def step(when: datetime, action):
        """Run a service call, then backdate the batch events and records it created"""
        marks = {m: _last_id(db, m) for m in (BatchEvent, Waste, Transport)}
        result = action()
        for model, since in marks.items():
            _backdate(db, model, since, when)
        db.commit()
        return result

    for b in BATCHES:
        worker = users[b["worker"]]
        harvest_day = today - timedelta(days=b["days_ago"])
        sorted_kg, reason, cause = b["sorted_out"] or (None, None, None)

        harvest = step(_at(harvest_day, 9), lambda: HarvestService.create_harvest(db, HarvestCreate(
            field_name=b["field"],
            plot_id=plots[b["field"]].id,
            harvest_date=harvest_day,
            quantity_kg=b["kg"],
            ripeness_level=b["ripeness"],
            notes=b["notes"],
            grades=b["grades"],
            non_marketable_kg=sorted_kg,
            non_marketable_reason=reason,
            log_rejected_as_waste=False,  # logged below with its loss cause instead
        ), worker.id))
        harvest.created_at = _at(harvest_day, 9)
        db.commit()

        if sorted_kg:
            # Grading-stage waste only explains the rejection already on the batch; no extra deduction
            step(_at(harvest_day, 9), lambda: WasteService.create_waste(db, WasteCreate(
                harvest_id=harvest.id,
                waste_type=reason,
                quantity_kg=sorted_kg,
                waste_date=harvest_day,
                classification="compostable",
                loss_cause=cause,
                loss_stage="grading",
                notes=f"Damaged / rejected fruit sorted out at grading of batch {harvest.batch_number}.",
            ), worker.id))

        if b["update"]:
            update = dict(b["update"])
            when = _at(today - timedelta(days=update.pop("days_ago")), 11)
            step(when, lambda: HarvestService.update_harvest(
                db, harvest.id, HarvestUpdate(**update), users["admin"].id
            ))

        for t in b["transports"]:
            staff = users[t["staff"]]
            pickup = t["type"] == "buyer_pickup"
            scheduled = today - timedelta(days=t["scheduled_ago"])
            # Booked the day before it was scheduled, never in the future
            booked = min(scheduled - timedelta(days=1), today)
            transport = step(_at(booked, 14), lambda: TransportService.create_transport(db, TransportCreate(
                arrangement_type=t["type"],
                harvest_id=harvest.id,
                driver_id=staff.id,  # pickup: farm staff handing over; delivery: driver
                buyer_name=t.get("buyer"),
                destination=t.get("destination", ""),
                vehicle_number=t.get("vehicle", ""),
                scheduled_date=scheduled,
                cargo_weight_kg=t["cargo"],
                status="pending",
                notes=SAMPLE_NOTE if pickup else None,
            ), users["admin"].id))
            # Walk each arrangement through its statuses so every step appears on the batch timeline
            if pickup:
                if t["status"] in ("ready", "collected"):
                    step(_at(scheduled, 8), lambda: TransportService.update_transport_status(
                        db, transport.id, "ready", staff.id
                    ))
                if t["status"] == "collected":
                    collected_at = _at(today - timedelta(days=t["done_ago"]), 10)
                    step(collected_at, lambda: TransportService.confirm_collection(
                        db, transport.id, CollectionConfirm(actual_quantity_kg=t["collected_kg"], collected_at=collected_at),
                        staff.id,
                    ))
            else:
                if t["status"] in ("in_transit", "delivered"):
                    step(_at(scheduled, 8), lambda: TransportService.update_transport_status(
                        db, transport.id, "in_transit", staff.id
                    ))
                if t["status"] == "delivered":
                    delivered = today - timedelta(days=t["done_ago"])
                    step(_at(delivered, 15), lambda: TransportService.update_transport_status(
                        db, transport.id, "delivered", staff.id
                    ))
                    transport.actual_delivery = delivered
                    db.commit()

        for days_ago, waste_type, kg_, classification, disposal, cause, notes in b["waste"]:
            day = today - timedelta(days=days_ago)
            step(_at(day, 16), lambda: WasteService.create_waste(db, WasteCreate(
                harvest_id=harvest.id,
                waste_type=waste_type,
                quantity_kg=kg_,
                waste_date=day,
                classification=classification,
                disposal_method=disposal,
                loss_cause=cause,
                notes=notes,
            ), worker.id))

    # Per-fruit batch: created with its first fruit, graded one by one, then finished, all through
    # FruitGradingService, so grade totals, the rodent-bite waste record and the timeline are consistent
    fb = FRUIT_BATCH
    grader = users[fb["worker"]]
    fruit_inputs = [FruitGradeInput(weight_kg=w, sunburn_percent=s, look_level=lk, shape_level=sh, defects=d, final_grade=g)
                    for w, s, lk, sh, d, g in fb["fruit"]]
    state = step(_at(today, 8), lambda: FruitGradingService.create_batch(db, FruitBatchCreate(
        field_name=fb["field"], plot_id=plots[fb["field"]].id, harvest_date=today, notes=fb["notes"], first_fruit=fruit_inputs[0],
    ), grader.id))
    fruit_batch_id = state["batch_id"]
    for f in fruit_inputs[1:]:
        step(_at(today, 9), lambda: FruitGradingService.add_fruit(db, fruit_batch_id, f, grader.id))
    step(_at(today, 10), lambda: FruitGradingService.finish(db, fruit_batch_id, grader.id))
    fruit_batch = db.query(Harvest).filter(Harvest.id == fruit_batch_id).first()
    fruit_batch.created_at = _at(today, 8)
    db.commit()

    for worker, offset, task_type, priority, status, details in SCHEDULES:
        db.add(Schedule(
            worker_id=users[worker].id,
            task_type=task_type,
            assigned_date=today + timedelta(days=offset),
            priority=priority,
            status=status,
            details=details,
        ))
    db.commit()

    print(
        f"Seeded {len(BATCHES) + 1} harvest batches (1 graded fruit by fruit), "
        f"{db.query(Transport).count()} transports, {db.query(Waste).count()} waste records, "
        f"{db.query(BatchEvent).count()} timeline events and {len(SCHEDULES)} tasks."
    )


def seed(reset: bool = False, postharvest: bool = False) -> None:
    if reset:
        Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)

    db = SessionLocal()
    try:
        users = {}
        for username, email, password, role, full_name in ACCOUNTS:
            user = db.query(User).filter(User.username == username).first()
            if not user:
                user = create_user(db, username, email, password, role=role, full_name=full_name)
                print(f"Created {role} account: {username} / {password}")
            users[username] = user

        if not db.query(QualityTarget).first():
            db.add(QualityTarget(max_spoilage_rate=5.0, max_rejection_rate=5.0))
            db.commit()

        # Sulur demo stock is only added when the Sulur tables are empty, so real entries are never touched
        if db.query(SulurBatch).count() == 0:
            ensure_sample_sulur_data(db, users["admin"].id)
            print("Seeded Sulur demo batches, movements and a cultivation plan.")

        plots = ensure_plots(db)

        if postharvest:
            wipe_postharvest(db)
            print("Removed existing post-harvest data.")
        elif db.query(Harvest).count() > 0:
            print("Harvest data already present - skipped. Use --postharvest to replace it.")
            return

        seed_postharvest(db, users, plots)
    finally:
        db.close()


if __name__ == "__main__":
    seed(reset="--reset" in sys.argv, postharvest="--postharvest" in sys.argv)
