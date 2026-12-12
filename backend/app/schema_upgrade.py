"""
Additive schema upgrades applied on startup (see database/migrations/003_five_grade_quality.sql,
004_transport_arrangements.sql, 005_task_progress.sql, 006_waste_loss.sql and 008_farm_plots.sql)

Base.metadata.create_all() only creates missing tables, so columns and
constraints added to existing tables are applied here. Every step checks the
live schema first and does nothing when it is already up to date, so it is safe
on every start, on SQLite and on PostgreSQL (Supabase). No row is deleted or
changed: historical A-D batches keep their grades, and no AA quantity is invented.
"""

import logging

from sqlalchemy import inspect, text
from sqlalchemy.engine import Connection, Engine

logger = logging.getLogger(__name__)

# Optional harvest columns added for the five-grade, site-visit workflow
HARVEST_COLUMNS = (
    ("maturity_index", "VARCHAR(20)"),
    ("hormone_application_date", "DATE"),
    ("brix", "FLOAT"),
    ("sorted_out_kg", "FLOAT"),
    # Farm map: optional plot link. Existing batches keep null; field_name is unchanged.
    ("plot_id", "INTEGER REFERENCES plots(id)"),
)

GRADE_CHECK = "grade IN ('AA', 'A', 'B', 'C', 'D')"

# Phase 2: buyer pickup and farm delivery arrangements
TRANSPORT_COLUMNS = (
    ("arrangement_type", "VARCHAR(20)"),
    ("buyer_name", "VARCHAR(120)"),
    ("buyer_contact", "VARCHAR(60)"),
    ("actual_quantity_kg", "FLOAT"),
    ("completed_at", "TIMESTAMP WITH TIME ZONE"),
    ("confirmed_by_id", "INTEGER REFERENCES users(id)"),
    ("confirmation_notes", "TEXT"),
)


# Phase 3: task titles, deadlines, linked records and progress timestamps.
# Existing tasks keep null here: no start or completion time is invented for them.
SCHEDULE_COLUMNS = (
    ("title", "VARCHAR(150)"),
    ("due_time", "TIME"),
    ("harvest_id", "INTEGER REFERENCES harvest(id)"),
    ("transport_id", "INTEGER REFERENCES transport(id)"),
    ("created_by_id", "INTEGER REFERENCES users(id)"),
    ("started_at", "TIMESTAMP WITH TIME ZONE"),
    ("completed_at", "TIMESTAMP WITH TIME ZONE"),
    ("completed_by_id", "INTEGER REFERENCES users(id)"),
    ("completion_notes", "TEXT"),
)


def _add_schedule_columns(conn: Connection) -> None:
    existing = {c["name"] for c in inspect(conn).get_columns("schedules")}
    for name, ddl in SCHEDULE_COLUMNS:
        if name not in existing:
            conn.execute(text(f"ALTER TABLE schedules ADD COLUMN {name} {ddl}"))
            logger.info("Schema upgrade: added schedules.%s", name)


# Phase 4: cause of loss, standard handling method and loss stage on waste records
WASTE_COLUMNS = (
    ("loss_cause", "VARCHAR(30)"),
    ("handling_method", "VARCHAR(30)"),
    ("loss_stage", "VARCHAR(20)"),
)


def _add_waste_columns(conn: Connection) -> None:
    """
    Add the columns. When they are first added, two facts the old data already
    holds are carried over; nothing else is guessed and no value is changed:
      - handling_method from a disposal method that names a standard one
        ("Composting", "Animal Feed", "Landfill"); other text stays as it was
      - loss_stage "grading" for the records the system itself created for
        fruit sorted out at grading (identified by their fixed note)
    Every other record keeps a null stage: it classifies losses already
    recorded on its batch, exactly as before.
    """
    existing = {c["name"] for c in inspect(conn).get_columns("waste")}
    for name, ddl in WASTE_COLUMNS:
        if name in existing:
            continue
        conn.execute(text(f"ALTER TABLE waste ADD COLUMN {name} {ddl}"))
        logger.info("Schema upgrade: added waste.%s", name)
        if name == "handling_method":
            for legacy, method in (("composting", "composting"), ("compost", "composting"),
                                   ("animal feed", "animal_feed"), ("landfill", "safe_disposal"),
                                   ("safe disposal", "safe_disposal"), ("processing", "processing")):
                conn.execute(text(
                    "UPDATE waste SET handling_method = :m "
                    "WHERE handling_method IS NULL AND LOWER(TRIM(disposal_method)) = :legacy"
                ), {"m": method, "legacy": legacy})
        if name == "loss_stage":
            conn.execute(text(
                "UPDATE waste SET loss_stage = 'grading' WHERE loss_stage IS NULL AND harvest_id IS NOT NULL "
                "AND (notes LIKE 'Non-marketable fruit sorted out at harvest of batch %' "
                "OR notes LIKE 'Damaged / rejected fruit sorted out at grading of batch %')"
            ))


def _add_transport_columns(conn: Connection) -> None:
    """
    Add the arrangement columns. When arrangement_type is first added, every
    existing record was made by the delivery-only form, so a record with a
    destination is a farm delivery. Anything without one is left unclassified
    rather than guessed, and no buyer pickup is ever inferred.
    """
    existing = {c["name"] for c in inspect(conn).get_columns("transport")}
    for name, ddl in TRANSPORT_COLUMNS:
        if name in existing:
            continue
        conn.execute(text(f"ALTER TABLE transport ADD COLUMN {name} {ddl}"))
        logger.info("Schema upgrade: added transport.%s", name)
        if name == "arrangement_type":
            moved = conn.execute(text(
                "UPDATE transport SET arrangement_type = 'farm_delivery' "
                "WHERE arrangement_type IS NULL AND TRIM(COALESCE(destination, '')) <> ''"
            )).rowcount
            logger.info("Schema upgrade: %s existing transport record(s) classified as farm_delivery", moved)


def _add_fruit_session_columns(conn: Connection, dialect: str) -> None:
    """Per-fruit grading: columns added after fruit_grading_sessions was first created"""
    existing = {c["name"] for c in inspect(conn).get_columns("fruit_grading_sessions")}
    if "weight_from_fruit" not in existing:
        default = "FALSE" if dialect == "postgresql" else "0"
        conn.execute(text(f"ALTER TABLE fruit_grading_sessions ADD COLUMN weight_from_fruit BOOLEAN NOT NULL DEFAULT {default}"))
        logger.info("Schema upgrade: added fruit_grading_sessions.weight_from_fruit")


def _add_harvest_columns(conn: Connection) -> None:
    from app.models import Plot  # imported here: models import the config this module runs beside

    # The plot link refers to plots, which create_all normally makes first
    Plot.__table__.create(conn, checkfirst=True)
    existing = {c["name"] for c in inspect(conn).get_columns("harvest")}
    for name, ddl in HARVEST_COLUMNS:
        if name not in existing:
            conn.execute(text(f"ALTER TABLE harvest ADD COLUMN {name} {ddl}"))
            logger.info("Schema upgrade: added harvest.%s", name)
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_harvest_plot_id ON harvest (plot_id)"))


def _allow_grade_aa_postgres(conn: Connection) -> None:
    definition = conn.execute(text(
        "SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c "
        "JOIN pg_class t ON t.oid = c.conrelid "
        "WHERE t.relname = 'harvest_grades' AND c.conname = 'ck_harvest_grades_grade'"
    )).scalar()
    length = conn.execute(text(
        "SELECT character_maximum_length FROM information_schema.columns "
        "WHERE table_name = 'harvest_grades' AND column_name = 'grade'"
    )).scalar()
    if definition and "'AA'" in definition and (length is None or length >= 2):
        return
    conn.execute(text("ALTER TABLE harvest_grades ALTER COLUMN grade TYPE VARCHAR(2)"))
    conn.execute(text("ALTER TABLE harvest_grades DROP CONSTRAINT IF EXISTS ck_harvest_grades_grade"))
    conn.execute(text(f"ALTER TABLE harvest_grades ADD CONSTRAINT ck_harvest_grades_grade CHECK ({GRADE_CHECK})"))
    logger.info("Schema upgrade: harvest_grades now accepts grade AA")


def _allow_grade_aa_sqlite(conn: Connection) -> None:
    """SQLite cannot alter a CHECK constraint, so the table is rebuilt and every row copied across"""
    from app.models import HarvestGrade  # imported here: models import the config this module runs beside

    ddl = conn.execute(text(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'harvest_grades'"
    )).scalar() or ""
    if "'AA'" in ddl:
        return
    columns = ", ".join(c.name for c in HarvestGrade.__table__.columns)
    before = conn.execute(text("SELECT COUNT(*) FROM harvest_grades")).scalar()
    conn.execute(text("ALTER TABLE harvest_grades RENAME TO harvest_grades__pre_aa"))
    conn.execute(text("DROP INDEX IF EXISTS ix_harvest_grades_harvest_id"))
    conn.execute(text("DROP INDEX IF EXISTS ix_harvest_grades_id"))
    HarvestGrade.__table__.create(conn)
    conn.execute(text(f"INSERT INTO harvest_grades ({columns}) SELECT {columns} FROM harvest_grades__pre_aa"))
    after = conn.execute(text("SELECT COUNT(*) FROM harvest_grades")).scalar()
    if after != before:
        raise RuntimeError(f"harvest_grades rebuild copied {after} of {before} rows; aborted")
    conn.execute(text("DROP TABLE harvest_grades__pre_aa"))
    logger.info("Schema upgrade: rebuilt harvest_grades to accept grade AA (%s rows kept)", after)


def upgrade_schema(engine: Engine) -> None:
    tables = set(inspect(engine).get_table_names())
    with engine.begin() as conn:
        if "harvest" in tables:
            _add_harvest_columns(conn)
        if "transport" in tables:
            _add_transport_columns(conn)
        if "schedules" in tables:
            _add_schedule_columns(conn)
        if "waste" in tables:
            _add_waste_columns(conn)
        if "fruit_grading_sessions" in tables:
            _add_fruit_session_columns(conn, engine.dialect.name)
        if "harvest_grades" in tables:
            if engine.dialect.name == "postgresql":
                _allow_grade_aa_postgres(conn)
            elif engine.dialect.name == "sqlite":
                _allow_grade_aa_sqlite(conn)
