"""
Schedule Management Service

Post-harvest task workflow: the admin assigns a task, the worker reports
progress, the admin monitors.

  Worker:  pending -> in_progress -> completed, or pending -> completed directly
  Admin:   the worker's steps, plus cancelling an open task and reopening a cancelled one

Completed is final, so a completion is recorded once, with its server time, the
user who completed it and optional notes. Repeating the same status is a no-op.
Tasks only reference harvest batches and transports; changing a task never
changes those records.

Dates and overdue checks use the farm timezone, Asia/Kuala_Lumpur.
"""

from datetime import date, datetime, time, timedelta, timezone
from typing import Dict, List, Optional, Tuple

from sqlalchemy import and_, case, text
from sqlalchemy.orm import Session

from app.config import is_sqlite
from app.models import Harvest, Schedule, Transport, User
from app.schemas import ScheduleCreate, ScheduleUpdate

try:
    from zoneinfo import ZoneInfo
    FARM_TZ = ZoneInfo("Asia/Kuala_Lumpur")
except Exception:  # no timezone database on this host; Malaysia is UTC+8 all year
    FARM_TZ = timezone(timedelta(hours=8), "Asia/Kuala_Lumpur")

OPEN_STATUSES = ("pending", "in_progress")

# Allowed status changes. The same status again is accepted as a no-op.
WORKER_TRANSITIONS = {
    "pending": {"in_progress", "completed"},
    "in_progress": {"completed"},
}
ADMIN_TRANSITIONS = {
    "pending": {"in_progress", "completed", "cancelled"},
    "in_progress": {"completed", "cancelled"},
    "cancelled": {"pending"},
}


def farm_now() -> datetime:
    return datetime.now(FARM_TZ)


def farm_today() -> date:
    return farm_now().date()


def is_overdue(task: Schedule, now: Optional[datetime] = None) -> bool:
    """
    Not completed (or cancelled) and past its deadline: the due time on the
    scheduled date when one is set, otherwise the end of the scheduled date.
    """
    if task.status not in OPEN_STATUSES or task.assigned_date is None:
        return False
    now = now or farm_now()
    if task.due_time is not None:
        return datetime.combine(task.assigned_date, task.due_time, tzinfo=FARM_TZ) < now
    return task.assigned_date < now.date()


class ScheduleService:
    """Service for schedule management operations"""

    # Post-harvest task categories, in the order the work happens. The column is
    # a plain VARCHAR(50), so adding values needs no migration.
    POST_HARVEST_TASK_TYPES = [
        "harvest",                # harvest coordination
        "inspection",             # quality inspection (grades are set manually)
        "sorting_grading",
        "packaging",              # packing
        "pickup_preparation",     # buyer pickup preparation
        "transport_preparation",  # farm delivery preparation
        "waste_handling",
        "other",                  # other post-harvest task
    ]
    # Not offered for new tasks; still valid so historical tasks load and can be edited
    LEGACY_TASK_TYPES = ["transport", "maintenance"]
    TASK_TYPES = POST_HARVEST_TASK_TYPES + LEGACY_TASK_TYPES
    PRIORITY_LEVELS = ["low", "medium", "high"]
    STATUSES = ["pending", "in_progress", "completed", "cancelled"]

    # ── Validation helpers ───────────────────────────────────────────────

    @staticmethod
    def _require_worker(db: Session, worker_id: int) -> User:
        worker = db.query(User).filter(User.id == worker_id).first()
        if not worker:
            raise ValueError(f"Worker {worker_id} not found")
        if not worker.is_active:
            raise ValueError(f"{worker.full_name or worker.username} is deactivated and cannot be assigned tasks")
        return worker

    @staticmethod
    def _check_links(db: Session, harvest_id: Optional[int], transport_id: Optional[int]) -> None:
        """Linked records must exist; a transport from a batch must match a linked batch"""
        if harvest_id is not None and not db.query(Harvest.id).filter(Harvest.id == harvest_id).first():
            raise ValueError(f"Harvest batch {harvest_id} not found")
        if transport_id is not None:
            transport = db.query(Transport).filter(Transport.id == transport_id).first()
            if not transport:
                raise ValueError(f"Transport arrangement {transport_id} not found")
            if harvest_id is not None and transport.harvest_id is not None and transport.harvest_id != harvest_id:
                raise ValueError("The linked transport belongs to a different harvest batch")

    @staticmethod
    def _clean_title(title: Optional[str]) -> Optional[str]:
        return (title or "").strip() or None

    # ── Create / read ────────────────────────────────────────────────────

    @staticmethod
    def create_schedule(
        db: Session,
        schedule_data: ScheduleCreate,
        user_id: int
    ) -> Schedule:
        """
        Create a task. It always starts pending: progress and completion are
        reported afterwards, so no history is invented at creation.

        Raises:
            ValueError: unknown or deactivated worker, or missing linked records
        """
        if schedule_data.status != "pending":
            raise ValueError("New tasks start as Pending; the worker reports progress")
        worker_id = schedule_data.worker_id or user_id
        ScheduleService._require_worker(db, worker_id)
        ScheduleService._check_links(db, schedule_data.harvest_id, schedule_data.transport_id)

        schedule = Schedule(
            worker_id=worker_id,
            task_type=schedule_data.task_type,
            title=ScheduleService._clean_title(schedule_data.title),
            assigned_date=schedule_data.assigned_date,
            scheduled_time=schedule_data.scheduled_time,
            due_time=schedule_data.due_time,
            priority=schedule_data.priority,
            status="pending",
            details=schedule_data.details,
            harvest_id=schedule_data.harvest_id,
            transport_id=schedule_data.transport_id,
            created_by_id=user_id,
        )
        db.add(schedule)
        db.commit()
        db.refresh(schedule)
        return schedule

    @staticmethod
    def get_schedule_by_id(db: Session, schedule_id: int) -> Optional[Schedule]:
        """Get schedule record by ID"""
        return db.query(Schedule).filter(Schedule.id == schedule_id).first()

    @staticmethod
    def list_schedules(
        db: Session,
        worker_id: Optional[int] = None,
        task_type: Optional[str] = None,
        priority: Optional[str] = None,
        status: Optional[str] = None,
        assigned_date: Optional[date] = None,
        skip: int = 0,
        limit: int = 100
    ) -> Tuple[List[Schedule], int]:
        """
        List schedule records with pagination and filters

        Returns:
            Tuple of (schedules list, total count)
        """
        query = db.query(Schedule)

        if worker_id:
            query = query.filter(Schedule.worker_id == worker_id)

        if task_type:
            query = query.filter(Schedule.task_type == task_type)

        if priority:
            query = query.filter(Schedule.priority == priority)

        if status:
            query = query.filter(Schedule.status == status)

        if assigned_date:
            query = query.filter(Schedule.assigned_date == assigned_date)

        # Most urgent first, then by date
        priority_rank = case({"high": 0, "medium": 1, "low": 2}, value=Schedule.priority, else_=3)

        total = query.count()
        schedules = query.order_by(
            Schedule.assigned_date.desc(),
            priority_rank,
            Schedule.scheduled_time,
            Schedule.id
        ).offset(skip).limit(limit).all()

        return schedules, total

    # ── Progress ─────────────────────────────────────────────────────────

    @staticmethod
    def change_status(
        db: Session,
        schedule_id: int,
        new_status: str,
        actor_id: Optional[int],
        is_admin: bool,
        notes: Optional[str] = None,
    ) -> Optional[Schedule]:
        """
        Move a task to a new status, stamping server time once:
        started_at on reaching in_progress, completed_at, completed_by and the
        optional notes on reaching completed. The row is locked meanwhile, so a
        double tap cannot record two completions.

        Raises:
            ValueError: unknown status, or a change the role may not make
        """
        if new_status not in ScheduleService.STATUSES:
            raise ValueError(f"Invalid status. Must be one of: {', '.join(ScheduleService.STATUSES)}")
        if is_sqlite:
            # SQLite ignores FOR UPDATE; a no-op write takes its write lock instead
            db.execute(text("UPDATE schedules SET id = id WHERE id = :id"), {"id": schedule_id})
        schedule = (db.query(Schedule).filter(Schedule.id == schedule_id)
                    .with_for_update().populate_existing().first())
        if not schedule:
            return None

        if schedule.status == new_status:
            return schedule  # repeated request: nothing changes and nothing is recorded twice

        allowed = (ADMIN_TRANSITIONS if is_admin else WORKER_TRANSITIONS).get(schedule.status, set())
        if new_status not in allowed:
            label = schedule.status.replace("_", " ")
            if schedule.status == "completed":
                raise ValueError("This task is already completed; completion is final")
            raise ValueError(f"A {label} task cannot be changed to {new_status.replace('_', ' ')}")

        now = datetime.now(timezone.utc)
        if new_status == "in_progress" and schedule.started_at is None:
            schedule.started_at = now
        if new_status == "completed":
            schedule.completed_at = now
            schedule.completed_by_id = actor_id
            schedule.completion_notes = (notes or "").strip() or None
        schedule.status = new_status
        schedule.updated_at = datetime.utcnow()
        db.commit()
        db.refresh(schedule)
        return schedule

    @staticmethod
    def update_schedule_status(
        db: Session,
        schedule_id: int,
        new_status: str,
        actor_id: Optional[int] = None,
        is_admin: bool = True,
    ) -> Optional[Schedule]:
        """Update schedule status through the validated transitions"""
        return ScheduleService.change_status(db, schedule_id, new_status, actor_id, is_admin)

    @staticmethod
    def update_schedule(
        db: Session,
        schedule_id: int,
        schedule_data: ScheduleUpdate,
        actor_id: Optional[int] = None,
    ) -> Optional[Schedule]:
        """
        Admin edit with whichever fields were provided. A status change goes
        through the same transitions as the workflow actions; a completed task
        keeps its worker and completion record.
        """
        schedule = db.query(Schedule).filter(Schedule.id == schedule_id).first()
        if not schedule:
            return None

        changes = schedule_data.model_dump(exclude_unset=True)
        new_status = changes.pop("status", None)

        if changes.get("task_type") is not None and changes["task_type"] not in ScheduleService.TASK_TYPES:
            raise ValueError(f"Invalid task type. Must be one of: {', '.join(ScheduleService.TASK_TYPES)}")

        if changes.get("priority") is not None and changes["priority"] not in ScheduleService.PRIORITY_LEVELS:
            raise ValueError(f"Invalid priority. Must be one of: {', '.join(ScheduleService.PRIORITY_LEVELS)}")

        if new_status is not None and new_status not in ScheduleService.STATUSES:
            raise ValueError(f"Invalid status. Must be one of: {', '.join(ScheduleService.STATUSES)}")

        if changes.get("worker_id") is not None and changes["worker_id"] != schedule.worker_id:
            if schedule.status == "completed":
                raise ValueError("A completed task stays with the worker who completed it")
            ScheduleService._require_worker(db, changes["worker_id"])

        if "title" in changes:
            changes["title"] = ScheduleService._clean_title(changes["title"])

        if "harvest_id" in changes or "transport_id" in changes:
            ScheduleService._check_links(
                db,
                changes.get("harvest_id", schedule.harvest_id),
                changes.get("transport_id", schedule.transport_id),
            )

        # These columns are NOT NULL; ignore explicit nulls for them
        for field in ("task_type", "assigned_date", "priority", "worker_id"):
            if field in changes and changes[field] is None:
                del changes[field]

        for field, value in changes.items():
            setattr(schedule, field, value)

        schedule.updated_at = datetime.utcnow()
        db.flush()
        if new_status is not None and new_status != schedule.status:
            db.commit()
            return ScheduleService.change_status(db, schedule_id, new_status, actor_id, is_admin=True)
        db.commit()
        db.refresh(schedule)
        return schedule

    @staticmethod
    def delete_schedule(db: Session, schedule_id: int) -> bool:
        """Delete schedule record"""
        schedule = db.query(Schedule).filter(Schedule.id == schedule_id).first()
        if not schedule:
            return False

        db.delete(schedule)
        db.commit()
        return True

    @staticmethod
    def assign_schedule(
        db: Session,
        schedule_id: int,
        worker_id: int
    ) -> Optional[Schedule]:
        """Reassign an open task to another active worker"""
        schedule = db.query(Schedule).filter(Schedule.id == schedule_id).first()
        if not schedule:
            return None
        if schedule.status == "completed":
            raise ValueError("A completed task stays with the worker who completed it")

        ScheduleService._require_worker(db, worker_id)

        schedule.worker_id = worker_id
        schedule.updated_at = datetime.utcnow()
        db.commit()
        db.refresh(schedule)
        return schedule

    @staticmethod
    def get_worker_schedule(
        db: Session,
        worker_id: int,
        assigned_date: Optional[date] = None
    ) -> List[Schedule]:
        """Get all schedules assigned to a worker, optionally for a specific date"""
        query = db.query(Schedule).filter(Schedule.worker_id == worker_id)

        if assigned_date:
            query = query.filter(Schedule.assigned_date == assigned_date)

        return query.order_by(Schedule.assigned_date, Schedule.scheduled_time, Schedule.id).all()

    @staticmethod
    def check_scheduling_conflict(
        db: Session,
        worker_id: int,
        assigned_date: date,
        exclude_schedule_id: Optional[int] = None
    ) -> bool:
        """
        Check if worker already has an active task on the given day

        Returns:
            True if conflict exists, False otherwise
        """
        query = db.query(Schedule).filter(
            and_(
                Schedule.worker_id == worker_id,
                Schedule.assigned_date == assigned_date,
                Schedule.status.notin_(["cancelled", "completed"])
            )
        )
        if exclude_schedule_id:
            query = query.filter(Schedule.id != exclude_schedule_id)

        return query.count() > 0

    @staticmethod
    def validate_schedule_data(schedule_data: ScheduleCreate) -> Tuple[bool, Optional[str]]:
        """Validate schedule data"""
        if schedule_data.task_type not in ScheduleService.POST_HARVEST_TASK_TYPES:
            return False, f"Invalid task type. Must be one of: {', '.join(ScheduleService.POST_HARVEST_TASK_TYPES)}"

        if schedule_data.priority not in ScheduleService.PRIORITY_LEVELS:
            return False, f"Invalid priority. Must be one of: {', '.join(ScheduleService.PRIORITY_LEVELS)}"

        if schedule_data.status not in ScheduleService.STATUSES:
            return False, f"Invalid status. Must be one of: {', '.join(ScheduleService.STATUSES)}"

        return True, None

    # ── Monitoring ───────────────────────────────────────────────────────

    PERIODS = {"7d": 7, "30d": 30, "month": None}

    @staticmethod
    def progress(db: Session, period: str = "7d") -> Dict:
        """
        Task progress per worker for a reporting period, by scheduled date:
          7d    = the last 7 days including today (farm time)
          30d   = the last 30 days including today
          month = the 1st of this month to today

        Counts exclude cancelled tasks. Completion rate = completed / assigned
        in the period. Overdue counts open tasks in the period past their
        deadline now. These are workload figures, not a productivity measure.
        """
        if period not in ScheduleService.PERIODS:
            raise ValueError(f"Period must be one of: {', '.join(ScheduleService.PERIODS)}")
        now = farm_now()
        today = now.date()
        days = ScheduleService.PERIODS[period]
        start = today.replace(day=1) if days is None else today - timedelta(days=days - 1)

        tasks = db.query(Schedule).filter(
            Schedule.assigned_date >= start,
            Schedule.assigned_date <= today,
            Schedule.status != "cancelled",
        ).all()

        def blank():
            return {"assigned": 0, "pending": 0, "in_progress": 0, "completed": 0, "overdue": 0}

        rows: Dict[int, Dict] = {}
        total = blank()
        for t in tasks:
            row = rows.setdefault(t.worker_id, {"worker_id": t.worker_id, "name": t.worker_name or f"Worker #{t.worker_id}",
                                                "active": t.worker_active, **blank()})
            for target in (row, total):
                target["assigned"] += 1
                target[t.status] += 1
                if is_overdue(t, now):
                    target["overdue"] += 1

        def rate(r):
            return round(r["completed"] / r["assigned"] * 100, 1) if r["assigned"] else None

        workers = sorted(rows.values(), key=lambda r: r["name"].lower())
        for r in workers:
            r["completion_rate_percent"] = rate(r)
        return {
            "period": period,
            "start_date": start,
            "end_date": today,
            "timezone": "Asia/Kuala_Lumpur",
            "definition": (
                "Tasks scheduled in the period, excluding cancelled. Completion rate = completed / assigned. "
                "Task counts describe workload and follow-up needs, not individual productivity."
            ),
            "totals": {**total, "completion_rate_percent": rate(total)},
            "workers": workers,
        }

    @staticmethod
    def alert_counts(db: Session) -> Dict[str, int]:
        """Open tasks needing attention now, for the shared dashboard"""
        now = farm_now()
        open_tasks = db.query(Schedule).filter(Schedule.status.in_(OPEN_STATUSES)).all()
        return {
            "overdue": sum(1 for t in open_tasks if is_overdue(t, now)),
            # High priority, not started, due today or already late
            "high_priority_pending": sum(
                1 for t in open_tasks
                if t.priority == "high" and t.status == "pending" and t.assigned_date <= now.date()
            ),
            # Assigned to an account that has since been deactivated
            "needs_reassignment": sum(1 for t in open_tasks if not t.worker_active),
        }
