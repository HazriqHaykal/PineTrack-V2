"""
Transport Management Service

Two arrangements move harvest stock off the farm (see models.Transport):

  buyer_pickup   Scheduled (pending) -> Ready (optional) -> Collected
                 The buyer collects at the farm. A farm user confirms the
                 collection with the quantity actually collected.
  farm_delivery  Scheduled (pending) -> In Transit -> Delivered
                 The farm delivers to a destination (the original workflow).

Either can be cancelled before it is completed. Stock accounting for both is
done by BatchService (the single reconciliation), never here.
"""

import json
from datetime import date, datetime, timezone
from typing import Dict, List, Optional, Tuple

from sqlalchemy import desc, or_
from sqlalchemy.orm import Session

from app.models import AppSetting, Harvest, Schedule, Transport, User
from app.schemas import CollectionConfirm, TransportCreate, TransportUpdate
from app.services.batch_service import BatchService, kg

PICKUP = "buyer_pickup"
DELIVERY = "farm_delivery"
ARRANGEMENT_TYPES = (PICKUP, DELIVERY)

PICKUP_STATUSES = ["pending", "ready", "collected", "cancelled"]
DELIVERY_STATUSES = ["pending", "in_transit", "delivered", "cancelled"]
VALID_TRANSPORT_STATUSES = ["pending", "ready", "in_transit", "delivered", "collected", "cancelled"]
COMPLETED_STATUSES = ("delivered", "collected")
OPEN_STATUSES = ("pending", "ready", "in_transit")


def statuses_for(arrangement_type: Optional[str]) -> List[str]:
    """Allowed statuses; an unclassified historical record keeps the delivery statuses it was made with"""
    return PICKUP_STATUSES if arrangement_type == PICKUP else DELIVERY_STATUSES


class TransportService:
    """Service for transport management operations"""

    # ── Helpers ──────────────────────────────────────────────────────────

    @staticmethod
    def collection_point(db: Session) -> str:
        """The farm's configured location, used as the destination of every buyer pickup"""
        row = db.query(AppSetting).first()
        data = {}
        if row:
            try:
                data = json.loads(row.data or "{}")
            except ValueError:
                data = {}
        name = (data.get("farm_name") or "PineTrack Farm").strip()
        location = (data.get("farm_location") or "").strip()
        return f"Collection at {name}" + (f", {location}" if location else "")

    @staticmethod
    def _apply_status(transport: Transport, new_status: str, actor_id: Optional[int] = None) -> None:
        """
        Set a status allowed for the arrangement. Completing a delivery stamps
        the delivery date and who confirmed it; leaving a completed status
        clears those stamps.
        """
        allowed = statuses_for(transport.arrangement_type)
        if new_status not in allowed:
            kind = "a buyer pickup" if transport.arrangement_type == PICKUP else "a farm delivery"
            raise ValueError(f"Invalid status for {kind}. Must be one of: {', '.join(allowed)}")
        transport.status = new_status
        if new_status == "delivered":
            if not transport.actual_delivery:
                transport.actual_delivery = date.today()
            if not transport.completed_at:
                transport.completed_at = datetime.now(timezone.utc)
                transport.confirmed_by_id = actor_id
        elif new_status != "collected":
            transport.actual_delivery = None
            transport.completed_at = None
            transport.confirmed_by_id = None

    @staticmethod
    def _driver_name(db: Session, driver_id: Optional[int], driver_name: Optional[str]) -> str:
        """Use the typed name, or the assigned worker's name when none was typed"""
        name = (driver_name or "").strip()
        if not name and driver_id:
            driver = db.query(User).filter(User.id == driver_id).first()
            if driver:
                name = driver.full_name or driver.username
        return name

    @staticmethod
    def _check_batch_rules(
        db: Session,
        transport: Transport,
        batch_id: Optional[int],
        weight: Optional[float],
        status: str
    ) -> None:
        """
        Validate an edit against the batch's stock before anything is changed.

        Raises:
            ValueError: with a message suitable for the user
        """
        if transport.status in COMPLETED_STATUSES and transport.harvest_id is not None:
            # Completed arrangements stay accounted for exactly as they were
            weight_changed = (weight is None) != (transport.cargo_weight_kg is None) \
                or kg(weight) != kg(transport.cargo_weight_kg)
            word = "collected pickup" if transport.status == "collected" else "delivered transport"
            if batch_id != transport.harvest_id or weight_changed:
                raise ValueError(f"A {word} is part of its batch's history; its batch and quantity cannot be changed")
            if status == "cancelled":
                raise ValueError(f"A {word} cannot be cancelled; its quantity stays recorded")

        if batch_id is None or status in ("cancelled", "collected"):
            return

        # Only an arrangement that takes more from the batch than before needs a stock check
        same_claim = transport.harvest_id == batch_id and transport.status != "cancelled"
        old_weight = transport.cargo_weight_kg if same_claim else None
        if same_claim and transport.status in COMPLETED_STATUSES and status in COMPLETED_STATUSES:
            return
        if same_claim and weight is None and old_weight is None:
            return  # an older record without a cargo weight, left as it was
        if same_claim and weight is not None and old_weight is not None and kg(weight) <= kg(old_weight):
            return

        BatchService.check_allocation(db, batch_id, weight, exclude_transport_id=transport.id)

    @staticmethod
    def _check_required_fields(
        arrangement_type: Optional[str], destination: str, buyer_name: Optional[str],
        harvest_id: Optional[int], weight: Optional[float],
    ) -> None:
        """Fields each arrangement needs. Raises ValueError."""
        if arrangement_type == PICKUP:
            if not (buyer_name or "").strip():
                raise ValueError("Enter the buyer's name for a buyer pickup")
            if harvest_id is None:
                raise ValueError("Choose the harvest batch the buyer is collecting from")
            if weight is None:
                raise ValueError("Enter the planned collection quantity")
        elif not (destination or "").strip():
            raise ValueError("Destination cannot be empty")

    @staticmethod
    def visible_to(query, user_id: int):
        """Restrict a Transport query to records a worker created or is assigned to (driver or pickup staff)"""
        return query.filter(or_(Transport.user_id == user_id, Transport.driver_id == user_id))

    # ── Create / read ────────────────────────────────────────────────────

    @staticmethod
    def create_transport(
        db: Session,
        transport_data: TransportCreate,
        user_id: int
    ) -> Transport:
        """
        Create a buyer pickup or farm delivery. A batch-linked arrangement
        reserves its planned quantity, checked with the batch locked until commit.

        Raises:
            ValueError: missing fields, or the linked batch cannot supply the quantity
        """
        arrangement = transport_data.arrangement_type or DELIVERY
        if transport_data.status == "collected":
            # A collection needs its actual quantity and who confirmed it
            raise ValueError("A new buyer pickup starts as Scheduled; confirm the collection when the buyer collects")
        pickup = arrangement == PICKUP
        destination = TransportService.collection_point(db) if pickup else transport_data.destination.strip()
        TransportService._check_required_fields(
            arrangement, destination, transport_data.buyer_name, transport_data.harvest_id, transport_data.cargo_weight_kg,
        )

        if transport_data.harvest_id is not None and transport_data.status != "cancelled":
            BatchService.check_allocation(db, transport_data.harvest_id, transport_data.cargo_weight_kg)

        transport = Transport(
            arrangement_type=arrangement,
            user_id=user_id,
            harvest_id=transport_data.harvest_id,
            driver_id=transport_data.driver_id,
            destination=destination,
            driver_name="" if pickup else TransportService._driver_name(db, transport_data.driver_id, transport_data.driver_name),
            vehicle_number=transport_data.vehicle_number.strip(),
            scheduled_date=transport_data.scheduled_date,
            cargo_weight_kg=transport_data.cargo_weight_kg,
            buyer_name=(transport_data.buyer_name or "").strip() or None,
            buyer_contact=(transport_data.buyer_contact or "").strip() or None,
            notes=transport_data.notes
        )
        TransportService._apply_status(transport, transport_data.status, user_id)
        db.add(transport)
        db.flush()
        BatchService.log_transport_change(db, None, transport, user_id)
        db.commit()
        db.refresh(transport)
        return transport

    @staticmethod
    def get_transport_by_id(db: Session, transport_id: int) -> Optional[Transport]:
        """Get transport record by ID"""
        return db.query(Transport).filter(Transport.id == transport_id).first()

    @staticmethod
    def list_transports(
        db: Session,
        user_id: Optional[int] = None,
        status: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
        arrangement_type: Optional[str] = None,
    ) -> Tuple[List[Transport], int]:
        """
        List transport records with pagination and filters

        Returns:
            Tuple of (transports list, total count)
        """
        query = db.query(Transport)

        if user_id:
            query = TransportService.visible_to(query, user_id)

        if status:
            query = query.filter(Transport.status == status)

        if arrangement_type:
            query = query.filter(Transport.arrangement_type == arrangement_type)

        total = query.count()
        transports = query.order_by(
            desc(Transport.scheduled_date), desc(Transport.id)
        ).offset(skip).limit(limit).all()

        return transports, total

    # ── Update ───────────────────────────────────────────────────────────

    @staticmethod
    def update_transport_status(
        db: Session,
        transport_id: int,
        new_status: str,
        actor_id: Optional[int] = None
    ) -> Optional[Transport]:
        """
        Update transport status

        Pickup: pending -> ready -> (confirm_collection); delivery: pending -> in_transit -> delivered; cancelled
        """
        return TransportService.update_transport(db, transport_id, TransportUpdate(status=new_status), actor_id)

    @staticmethod
    def update_transport(
        db: Session,
        transport_id: int,
        transport_data: TransportUpdate,
        actor_id: Optional[int] = None
    ) -> Optional[Transport]:
        """
        Update transport record with whichever fields were provided

        Raises:
            ValueError: invalid values, or the change breaks the linked batch's stock rules
        """
        transport = db.query(Transport).filter(Transport.id == transport_id).first()
        if not transport:
            return None

        changes = transport_data.model_dump(exclude_unset=True)
        new_status = changes.pop("status", None)

        if new_status == "collected" and transport.status != "collected":
            raise ValueError("Confirm the collection with the quantity the buyer collected")
        if transport.status == "collected" and new_status not in (None, "collected"):
            raise ValueError("A confirmed collection is final; its status cannot be changed")

        new_type = changes.get("arrangement_type")
        if new_type is not None and new_type != transport.arrangement_type:
            if transport.status != "pending":
                raise ValueError("The arrangement type can only be changed while it is Scheduled")
        elif "arrangement_type" in changes:
            del changes["arrangement_type"]
        arrangement = new_type or transport.arrangement_type

        if changes.get("harvest_id") is not None:
            if not db.query(Harvest).filter(Harvest.id == changes["harvest_id"]).first():
                raise ValueError(f"Harvest {changes['harvest_id']} not found")

        if changes.get("driver_id") is not None:
            if not db.query(User).filter(User.id == changes["driver_id"]).first():
                raise ValueError(f"Worker {changes['driver_id']} not found")

        for field in ("destination", "driver_name", "vehicle_number", "buyer_name", "buyer_contact"):
            if changes.get(field) is not None:
                changes[field] = changes[field].strip()
        for field in ("buyer_name", "buyer_contact"):
            if field in changes and not changes[field]:
                changes[field] = None

        if arrangement == PICKUP:
            # The collection point comes from the farm settings, not the form
            changes.pop("destination", None)
            if new_type == PICKUP:
                changes["destination"] = TransportService.collection_point(db)
                changes["driver_name"] = ""
        elif "destination" in changes and not changes["destination"]:
            raise ValueError("Destination cannot be empty")

        # These columns are NOT NULL; ignore explicit nulls for them
        for field in ("destination", "driver_name", "vehicle_number", "scheduled_date"):
            if field in changes and changes[field] is None:
                del changes[field]

        if new_status is not None and new_status not in statuses_for(arrangement):
            raise ValueError(f"Invalid status. Must be one of: {', '.join(statuses_for(arrangement))}")

        batch_id = changes["harvest_id"] if "harvest_id" in changes else transport.harvest_id
        weight = changes["cargo_weight_kg"] if "cargo_weight_kg" in changes else transport.cargo_weight_kg
        if new_type is not None or any(f in changes for f in ("buyer_name", "harvest_id", "cargo_weight_kg", "destination")):
            TransportService._check_required_fields(
                arrangement,
                changes.get("destination", transport.destination),
                changes["buyer_name"] if "buyer_name" in changes else transport.buyer_name,
                batch_id, weight,
            )
        TransportService._check_batch_rules(db, transport, batch_id, weight, new_status or transport.status)
        before = BatchService.transport_snapshot(transport)

        for field, value in changes.items():
            setattr(transport, field, value)

        if new_status is not None:
            TransportService._apply_status(transport, new_status, actor_id)

        BatchService.log_transport_change(db, before, transport, actor_id)
        transport.updated_at = datetime.utcnow()
        db.commit()
        db.refresh(transport)
        return transport

    @staticmethod
    def confirm_collection(
        db: Session, transport_id: int, data: CollectionConfirm, actor_id: int
    ) -> Optional[Transport]:
        """
        Record that the buyer collected: the actual quantity, when, who
        confirmed it and any notes. The planned quantity is kept, so planned
        versus actual stays auditable.

        Partial collection: the collection is closed with the actual quantity;
        any shortfall is released back to the batch's available stock. More than
        planned is allowed only when the extra is available on the batch.

        Raises:
            ValueError: with a message suitable for the user
        """
        transport = db.query(Transport).filter(Transport.id == transport_id).first()
        if not transport:
            return None
        if transport.harvest_id is not None:
            # Hold the batch, then re-read the pickup, so two confirmations cannot both pass
            BatchService.lock_batch(db, transport.harvest_id)
            transport = (db.query(Transport).filter(Transport.id == transport_id)
                         .populate_existing().first())
        if transport.arrangement_type != PICKUP:
            raise ValueError("Only buyer pickups are confirmed as collected; mark a farm delivery as delivered instead")
        if transport.status not in ("pending", "ready"):
            raise ValueError(f"This pickup is {transport.status.replace('_', ' ')} and cannot be confirmed as collected")

        collected_at = data.collected_at or datetime.now(timezone.utc)
        if collected_at.tzinfo is None:
            collected_at = collected_at.replace(tzinfo=timezone.utc)
        if collected_at > datetime.now(timezone.utc):
            raise ValueError("The collection time cannot be in the future")

        if transport.harvest_id is not None:
            # Locked: the batch must still cover the collected quantity once this
            # pickup's own reservation is set aside, so available stock never goes negative
            BatchService.check_allocation(db, transport.harvest_id, data.actual_quantity_kg,
                                          exclude_transport_id=transport.id)

        before = BatchService.transport_snapshot(transport)
        transport.status = "collected"
        transport.actual_quantity_kg = float(kg(data.actual_quantity_kg))
        transport.completed_at = collected_at
        transport.confirmed_by_id = actor_id
        transport.confirmation_notes = (data.notes or "").strip() or None
        BatchService.log_transport_change(db, before, transport, actor_id)
        transport.updated_at = datetime.utcnow()
        db.commit()
        db.refresh(transport)
        return transport

    @staticmethod
    def delete_transport(db: Session, transport_id: int, actor_id: Optional[int] = None) -> bool:
        """
        Delete transport record

        Raises:
            ValueError: the transport is a completed delivery or collection from a batch
        """
        transport = db.query(Transport).filter(Transport.id == transport_id).first()
        if not transport:
            return False

        if transport.harvest_id and transport.status in COMPLETED_STATUSES:
            raise ValueError("Completed collections and deliveries are kept as part of their batch's history and cannot be deleted")
        tasks = db.query(Schedule.id).filter(Schedule.transport_id == transport.id).count()
        if tasks:
            raise ValueError(f"{tasks} task(s) are linked to this arrangement. Unlink them, or cancel the arrangement instead")

        BatchService.log_transport_removed(db, transport, actor_id)
        db.delete(transport)
        db.commit()
        return True

    # ── Statistics ───────────────────────────────────────────────────────

    @staticmethod
    def get_transport_efficiency_stats(
        db: Session,
        user_id: Optional[int] = None,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None
    ) -> Dict:
        """
        Transport statistics. Delivery metrics (delivered, in transit, on-time)
        cover farm deliveries only; buyer pickups are reported separately, so a
        collected pickup is never counted as a delivery.
        """
        query = db.query(Transport)

        if user_id:
            query = TransportService.visible_to(query, user_id)

        if start_date:
            query = query.filter(Transport.scheduled_date >= start_date)

        if end_date:
            query = query.filter(Transport.scheduled_date <= end_date)

        transports = query.all()
        today = date.today()
        pickups = [t for t in transports if t.arrangement_type == PICKUP]
        deliveries = [t for t in transports if t.arrangement_type != PICKUP]  # incl. unclassified history

        delivered = [t for t in deliveries if t.status == "delivered"]
        collected = [t for t in pickups if t.status == "collected"]

        # Days between the planned date and the actual delivery
        delays = [
            (t.actual_delivery - t.scheduled_date).days
            for t in delivered if t.actual_delivery
        ]
        on_time = [d for d in delays if d <= 0]
        open_deliveries = [t for t in deliveries if t.status in ("pending", "in_transit")]
        open_pickups = [t for t in pickups if t.status in ("pending", "ready")]
        planned_collected = sum(t.cargo_weight_kg or 0 for t in collected)
        actual_collected = sum(t.actual_quantity_kg or 0 for t in collected)
        live_deliveries = [t for t in deliveries if t.status != "cancelled"]
        live_pickups = [t for t in pickups if t.status != "cancelled"]

        return {
            "total_transports": len(transports),
            "total_cargo_weight_kg": round(sum(t.cargo_weight_kg or 0 for t in transports), 2),
            # Status counts across both arrangements ("pending" is Scheduled)
            "pending": sum(1 for t in transports if t.status == "pending"),
            "ready": sum(1 for t in pickups if t.status == "ready"),
            "in_transit": sum(1 for t in deliveries if t.status == "in_transit"),
            "delivered": len(delivered),
            "collected": len(collected),
            "cancelled": sum(1 for t in transports if t.status == "cancelled"),
            # Farm deliveries only
            "delivery_rate_percent": round(len(delivered) / len(live_deliveries) * 100, 2) if live_deliveries else 0.0,
            "on_time_rate_percent": round(len(on_time) / len(delays) * 100, 2) if delays else 0.0,
            "avg_delivery_days": round(sum(max(d, 0) for d in delays) / len(delays), 2) if delays else 0.0,
            "by_arrangement": {
                PICKUP: {
                    "total": len(pickups),
                    "scheduled": len(open_pickups),
                    "ready": sum(1 for t in pickups if t.status == "ready"),
                    "completed": len(collected),
                    "cancelled": sum(1 for t in pickups if t.status == "cancelled"),
                    "overdue": sum(1 for t in open_pickups if t.scheduled_date < today),
                    "planned_kg": round(sum(t.cargo_weight_kg or 0 for t in open_pickups), 2),
                    "collected_kg": round(actual_collected, 2),
                    # Collected against what those pickups planned (partial collections lower it)
                    "collected_vs_planned_percent": round(actual_collected / planned_collected * 100, 2) if planned_collected else None,
                    "completion_rate_percent": round(len(collected) / len(live_pickups) * 100, 2) if live_pickups else 0.0,
                },
                DELIVERY: {
                    "total": len(deliveries),
                    "scheduled": sum(1 for t in deliveries if t.status == "pending"),
                    "in_transit": sum(1 for t in deliveries if t.status == "in_transit"),
                    "completed": len(delivered),
                    "cancelled": sum(1 for t in deliveries if t.status == "cancelled"),
                    "overdue": sum(1 for t in open_deliveries if t.scheduled_date < today),
                    "delivered_kg": round(sum(t.cargo_weight_kg or 0 for t in delivered), 2),
                    "completion_rate_percent": round(len(delivered) / len(live_deliveries) * 100, 2) if live_deliveries else 0.0,
                },
            },
            "unclassified": sum(1 for t in transports if t.arrangement_type is None),
        }

    @staticmethod
    def get_transports_by_destination(
        db: Session,
        destination: str
    ) -> List[Transport]:
        """Get all transports to a specific destination"""
        return db.query(Transport).filter(
            Transport.destination == destination
        ).order_by(desc(Transport.scheduled_date)).all()

    @staticmethod
    def validate_transport_data(
        transport_data: TransportCreate,
        db: Session
    ) -> Tuple[bool, Optional[str]]:
        """Validate transport data"""
        arrangement = transport_data.arrangement_type or DELIVERY
        if arrangement != PICKUP and not transport_data.destination.strip():
            return False, "Destination cannot be empty"

        allowed = statuses_for(arrangement)
        if transport_data.status not in allowed:
            return False, f"Invalid status. Must be one of: {', '.join(allowed)}"

        if transport_data.driver_id is not None:
            if not db.query(User).filter(User.id == transport_data.driver_id).first():
                return False, f"Worker {transport_data.driver_id} not found"

        if transport_data.harvest_id is not None:
            harvest = db.query(Harvest).filter(Harvest.id == transport_data.harvest_id).first()
            if not harvest:
                return False, f"Harvest {transport_data.harvest_id} not found"
            # Quantity against the batch's available stock is checked under lock in create_transport

        return True, None
