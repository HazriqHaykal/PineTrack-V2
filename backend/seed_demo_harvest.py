"""
DEMO DATA: adds six demonstration harvest batches (PT-2026-001 to PT-2026-006).

This is demo data for presentations. It is marked as demo here and in the
script name only, never in the UI.

Run from the backend folder, against a local SQLite database:
    DATABASE_URL=sqlite:///./pinetrack.db python seed_demo_harvest.py

To add the batches to the database in DATABASE_URL when it is not local SQLite
(for example the live Supabase database), the owner must ask for it explicitly:
    python seed_demo_harvest.py --allow-remote

Safety rules:
  - Refuses to run unless DATABASE_URL is a local SQLite database or
    --allow-remote is given, and prints which database it will use before
    doing anything.
  - Idempotent: a batch whose batch number already exists is skipped.
  - Never deletes anything. Old test batches (field "p" or "block c", or under
    1 kg) are only listed, so they can be deleted from the app.
  - Each batch is linked to its plot by name (Plot 1 to Plot 4). If one of
    those plots is missing, the script stops before writing anything.

Everything goes through the services the API uses, so grade totals, waste
records, transport stock and the batch timeline stay consistent:
  - Graded batches are graded fruit by fruit (FruitGradingService): one
    FruitGrading row per fruit, then "Finish grading", which logs the rejected
    fruit in Waste Management as grading-stage waste.
  - Fruit weights follow the grading rules in Settings (the same rules the
    grading screen uses), so the rules suggest exactly the grade recorded, and
    the weights add up to the batch quantity to the 0.01 kg.
  - The lifecycle comes from the batch and its transports, as in the app:
      Needs grading  ungraded batch
      Ready          graded, nothing reserved
      Allocated      a buyer pickup scheduled for all marketable stock
      In transit     a farm delivery on the road (the app has no "in transit"
                     status for buyer pickups, only for farm deliveries)
      Collected      a buyer pickup confirmed as collected (shown as Fulfilled)
"""

import random
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

from app.config import settings

DEMO_BUYER = "Hazriq Fruit Supply"

# (batch number, plot, harvest date, kg, fruit count, stage, {grade: fruit count} or None)
DEMO_BATCHES = [
    ("PT-2026-001", "Plot 1", date(2026, 11, 20), 175, 123, "collected",
     {"AA": 16, "A": 50, "B": 35, "C": 14, "D": 5, "rejected": 3}),
    ("PT-2026-002", "Plot 3", date(2026, 11, 28), 150, 105, "collected",
     {"AA": 12, "A": 44, "B": 30, "C": 11, "D": 5, "rejected": 3}),
    ("PT-2026-003", "Plot 1", date(2026, 12, 5), 160, 112, "in_transit",
     {"AA": 14, "A": 46, "B": 31, "C": 12, "D": 6, "rejected": 3}),
    ("PT-2026-004", "Plot 2", date(2026, 12, 8), 180, 126, "allocated",
     {"AA": 18, "A": 52, "B": 34, "C": 14, "D": 5, "rejected": 3}),
    ("PT-2026-005", "Plot 3", date(2026, 12, 10), 140, 98, "ready",
     {"AA": 12, "A": 44, "B": 30, "C": 8, "D": 2, "rejected": 2}),
    ("PT-2026-006", "Plot 4", date(2026, 12, 11), 96, 68, "needs_grading", None),
]

GRADE_ORDER = ("AA", "A", "B", "C", "D")
# Reasons for rejected fruit, used in turn: severe defects, or sunburn over Grade D's limit
REJECT_REASONS = ("rot", "insect_bite", "soft_bruise", "sunburn")


# ── Safety checks ─────────────────────────────────────────────────────────────

def check_database(allow_remote: bool) -> None:
    """Prints the database to be used; exits unless it is local SQLite or --allow-remote was given"""
    url = settings.database_url
    if url.startswith("sqlite:///") and not url.startswith("sqlite:///:memory:"):
        path = Path(url[len("sqlite:///"):]).resolve()
        print(f"Database: local SQLite file {path}")
        if not path.exists():
            sys.exit("That file does not exist. Check DATABASE_URL.")
        return
    # Host only: the user name and password before "@" are never printed
    shown = url.split("@")[-1] if "@" in url else url.split("://")[0] + "://..."
    print(f"Database: {shown}")
    if not allow_remote:
        sys.exit("Refusing to run: DATABASE_URL is not a local SQLite database. "
                 "Run it with DATABASE_URL=sqlite:///./pinetrack.db, or add --allow-remote "
                 "to write to this database on purpose.")
    print("--allow-remote given: writing to this database.")


# ── Fruit weights ─────────────────────────────────────────────────────────────

def weight_ranges(rules: dict) -> dict:
    """
    Weight range (in 0.01 kg) for each grade, so the rules suggest exactly that
    grade: at least the grade's minimum and below the next grade up's minimum.
    """
    ranges = {}
    for i, g in enumerate(GRADE_ORDER):
        lo = round(rules[g]["min_weight_kg"] * 100)
        if g == "D":
            lo = max(lo, 50)  # a D fruit still weighs something
        hi = round(rules[GRADE_ORDER[i - 1]]["min_weight_kg"] * 100) - 1 if i else lo + 80
        if hi < lo:
            raise ValueError(f"The grading rules leave no weight range for Grade {g}")
        ranges[g] = (lo, hi)
    ranges["rejected"] = (90, 190)  # rejected for a defect or sunburn, not for weight
    return ranges


def fruit_weights(grades: list, ranges: dict, total_kg: float, rng: random.Random) -> list:
    """Weights in 0.01 kg, each inside its grade's range, adding up exactly to total_kg"""
    target = round(total_kg * 100)
    los = [ranges[g][0] for g in grades]
    his = [ranges[g][1] for g in grades]
    if not sum(los) <= target <= sum(his):
        raise ValueError(f"{total_kg} kg cannot be split over these fruit within the grading rules "
                         f"({sum(los) / 100:g} to {sum(his) / 100:g} kg possible)")
    w = [lo + rng.uniform(0.25, 0.75) * (hi - lo) for lo, hi in zip(los, his)]
    gap = target - sum(w)
    room = [(hi - x) if gap > 0 else (x - lo) for x, lo, hi in zip(w, los, his)]
    share = abs(gap) / sum(room) if sum(room) else 0
    w = [x + (r * share if gap > 0 else -r * share) for x, r in zip(w, room)]
    cents = [min(max(round(x), lo), hi) for x, lo, hi in zip(w, los, his)]
    # Spread the rounding remainder one cent at a time over fruit with room
    left = target - sum(cents)
    i = 0
    while left:
        step = 1 if left > 0 else -1
        j = i % len(cents)
        if los[j] <= cents[j] + step <= his[j]:
            cents[j] += step
            left -= step
        i += 1
    return cents


def build_fruit(counts: dict, total_kg: float, rules: dict, ranges: dict, rng: random.Random, reasons) -> list:
    """FruitGradeInput values for one batch, in a natural (shuffled) order"""
    from app.schemas import FruitGradeInput

    grades = [g for g in (*GRADE_ORDER, "rejected") for _ in range(counts.get(g, 0))]
    rng.shuffle(grades)
    weights = fruit_weights(grades, ranges, total_kg, rng)
    d_sunburn = rules["D"]["max_sunburn_percent"]
    fruit = []
    for g, cents in zip(grades, weights):
        if g == "rejected":
            reason = next(reasons)
            sunburn = min(d_sunburn + rng.randint(5, 20), 100) if reason == "sunburn" else rng.randint(0, 10)
            fruit.append(FruitGradeInput(
                weight_kg=cents / 100, sunburn_percent=sunburn, look_level=rng.randint(0, 2),
                shape_level=rng.randint(0, 1), defects=[] if reason == "sunburn" else [reason], final_grade="rejected",
            ))
        else:
            r = rules[g]
            fruit.append(FruitGradeInput(
                weight_kg=cents / 100,
                sunburn_percent=rng.randint(0, int(r["max_sunburn_percent"])),
                look_level=rng.randint(0, int(r["max_look"])),
                shape_level=rng.randint(0, int(r["max_shape"])),
                defects=[],
                final_grade=g,
            ))
    return fruit


# ── Main ──────────────────────────────────────────────────────────────────────

def main() -> None:
    check_database("--allow-remote" in sys.argv)

    # Imported only after the database check, so nothing touches a remote database
    from app.config import Base, SessionLocal, engine
    from app import models  # noqa: F401
    from app.models import BatchEvent, FruitGrading, Harvest, Plot, Transport, User, Waste
    from app.schema_upgrade import upgrade_schema
    from app.schemas import CollectionConfirm, FruitBatchCreate, HarvestCreate, TransportCreate
    from app.services import fruit_grading_rules as rules_mod
    from app.services.fruit_grading_service import FruitGradingService
    from app.services.harvest_service import HarvestService
    from app.services.transport_service import TransportService

    # Same non-destructive steps the API runs at start-up: add missing tables and columns
    Base.metadata.create_all(bind=engine)
    upgrade_schema(engine)

    db = SessionLocal()
    try:
        # ── Checks, before anything is written ──
        admin = db.query(User).filter(User.role == "admin", User.is_active.is_(True)).order_by(User.id).first()
        if admin is None:
            sys.exit("Stopped: no active admin account in this database. Run seed.py first.")
        workers = db.query(User).filter(User.role == "worker", User.is_active.is_(True)).order_by(User.id).all()
        staff = workers or [admin]

        plots = {p.name: p for p in db.query(Plot).all()}
        needed = sorted({b[1] for b in DEMO_BATCHES}, key=lambda n: int(n.split()[-1]))
        missing = [n for n in needed if n not in plots]
        if missing:
            sys.exit(f"Stopped: these plots do not exist: {', '.join(missing)}. "
                     f"Add them on the Farm Map page (or run seed.py), then run this again. Nothing was written.")

        rules = FruitGradingService.load_rules(db)
        if not rules["complete"]:
            sys.exit("Stopped: the grading rules in Settings are incomplete: " + ", ".join(rules["missing"]))
        ranges = weight_ranges(rules["grades"])

        # Plan every batch first, so a weight problem stops the script before it writes anything
        rng = random.Random(2026)  # fixed seed: the same weights every run
        reasons = iter(REJECT_REASONS * 20)
        plans = []
        for number, plot, day, total, count, stage, counts in DEMO_BATCHES:
            fruit = None
            if counts:
                if sum(counts.values()) != count:
                    sys.exit(f"Stopped: {number} grade counts add up to {sum(counts.values())}, not {count} fruit.")
                fruit = build_fruit(counts, total, rules["grades"], ranges, rng, reasons)
            plans.append((number, plot, day, total, count, stage, fruit))

        # ── Old test batches: listed only, never deleted ──
        old = [h for h in db.query(Harvest).order_by(Harvest.id).all()
               if (h.field_name or "").strip().lower() in ("p", "block c") or (h.quantity_kg or 0) < 1]
        if old:
            print("\nOld test batches found (not deleted; delete them in the app if you want):")
            for h in old:
                print(f"  {h.batch_number}  field '{h.field_name}'  {h.quantity_kg:g} kg  harvested {h.harvest_date}")

        # ── Insert ──
        print()
        created = 0
        for i, (number, plot_name, day, total, count, stage, fruit) in enumerate(plans):
            if db.query(Harvest).filter(Harvest.batch_number == number).first():
                print(f"  {number}: already exists, skipped")
                continue
            worker = staff[i % len(staff)]
            plot = plots[plot_name]
            when = datetime.combine(day, time(9, 0))
            marks = {m: (db.query(m.id).order_by(m.id.desc()).first() or (0,))[0]
                     for m in (BatchEvent, Waste, Transport, FruitGrading)}

            # The app numbers batches itself; give this one the demo number instead
            original = HarvestService.generate_batch_number
            HarvestService.generate_batch_number = staticmethod(lambda _db, n=number: n)
            try:
                if fruit is None:
                    harvest = HarvestService.create_harvest(db, HarvestCreate(
                        field_name=plot.name, plot_id=plot.id, harvest_date=day, quantity_kg=total,
                        notes=f"{count} fruit harvested, awaiting grading.",
                    ), worker.id)
                    batch_id = harvest.id
                else:
                    state = FruitGradingService.create_batch(db, FruitBatchCreate(
                        field_name=plot.name, plot_id=plot.id, harvest_date=day, notes=f"{count} fruit.",
                        first_fruit=fruit[0],
                    ), worker.id)
                    batch_id = state["batch_id"]
            finally:
                HarvestService.generate_batch_number = original

            try:
                if fruit is not None:
                    for f in fruit[1:]:
                        FruitGradingService.add_fruit(db, batch_id, f, worker.id)
                    FruitGradingService.finish(db, batch_id, worker.id)
                    # Name the reason on sunburn rejections, which have no defect to list
                    d_max = rules["grades"]["D"]["max_sunburn_percent"]
                    for w in db.query(Waste).filter(Waste.harvest_id == batch_id, Waste.id > marks[Waste]).all():
                        if w.loss_cause == rules_mod.NO_DEFECT_WASTE[1] and w.notes and w.notes.endswith("."):
                            w.notes = w.notes[:-1] + f" (sunburn over {d_max:g}%)."
                    db.commit()

                harvest = db.query(Harvest).filter(Harvest.id == batch_id).first()
                marketable = round(harvest.marketable_yield_kg, 2)
                transport_note = ""
                if stage == "allocated":
                    TransportService.create_transport(db, TransportCreate(
                        arrangement_type="buyer_pickup", harvest_id=batch_id, driver_id=worker.id,
                        buyer_name=DEMO_BUYER, scheduled_date=day + timedelta(days=6),
                        cargo_weight_kg=marketable, status="pending",
                    ), admin.id)
                    transport_note = f", pickup by {DEMO_BUYER} scheduled for {marketable:g} kg"
                elif stage == "in_transit":
                    t = TransportService.create_transport(db, TransportCreate(
                        arrangement_type="farm_delivery", harvest_id=batch_id, driver_id=worker.id,
                        destination=DEMO_BUYER, scheduled_date=day + timedelta(days=6),
                        cargo_weight_kg=marketable, status="pending",
                    ), admin.id)
                    TransportService.update_transport_status(db, t.id, "in_transit", worker.id)
                    transport_note = f", {marketable:g} kg on the road to {DEMO_BUYER}"
                elif stage == "collected":
                    t = TransportService.create_transport(db, TransportCreate(
                        arrangement_type="buyer_pickup", harvest_id=batch_id, driver_id=worker.id,
                        buyer_name=DEMO_BUYER, scheduled_date=day + timedelta(days=2),
                        cargo_weight_kg=marketable, status="pending",
                    ), admin.id)
                    TransportService.update_transport_status(db, t.id, "ready", worker.id)
                    collected_at = datetime.combine(day + timedelta(days=2), time(10, 0), tzinfo=timezone.utc)
                    TransportService.confirm_collection(db, t.id, CollectionConfirm(
                        actual_quantity_kg=marketable, collected_at=collected_at,
                    ), worker.id)
                    transport_note = f", {marketable:g} kg collected by {DEMO_BUYER}"
            except Exception as exc:
                print(f"  {number}: FAILED part-way ({exc}). The batch was created but is incomplete; "
                      f"delete it in the app and run this script again.")
                raise

            # Date the records to the harvest day, so the timeline reads naturally
            for model, since in marks.items():
                db.query(model).filter(model.id > since).update({model.created_at: when}, synchronize_session=False)
            harvest.created_at = when
            db.commit()

            created += 1
            if fruit is None:
                print(f"  {number}: added, {plot_name}, {total:g} kg, {count} fruit, needs grading")
            else:
                counts = {g: sum(1 for f in fruit if f.final_grade == g) for g in (*GRADE_ORDER, "rejected")}
                text = ", ".join(f"{'Rejected' if g == 'rejected' else g} {n}" for g, n in counts.items() if n)
                print(f"  {number}: added, {plot_name}, {harvest.quantity_kg:g} kg, {len(fruit)} fruit ({text}){transport_note}")

        print(f"\nDone: {created} batch(es) added, {len(plans) - created} skipped. Nothing was deleted.")
    finally:
        db.close()


if __name__ == "__main__":
    main()
