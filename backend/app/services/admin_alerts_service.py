"""
High-priority post-harvest alerts for the admin pop-up.

Built only from the PineTrack Agent's rule-based checks (AIService._recommendation_rules
on the post-harvest snapshot): fast, and works without a Gemini key. Gemini is never
called here and the cached agent recommendations are not read. Sulur is not included.

Dismissals are stored per admin in app_settings with the figures at the time. A dismissed
alert stays hidden until it gets worse:
  - spoilage / rejection: the rate, as shown (1 decimal place), rises above the dismissed rate
  - overdue deliveries / pickups: a record becomes overdue that was not overdue when dismissed
A dismissal is forgotten once its problem clears, so a later return counts as a new problem.

Two layers, so read-only callers never write:
  - current() and by_plot() only calculate; they never write.
  - visible() and dismiss() are for the pop-up; visible() also forgets cleared dismissals.

by_plot() places alerts on the farm map. Overdue deliveries and pickups go to the plot of
each transport's batch (transport -> batch -> plot); transports with no batch, or whose batch
has no plot, stay farm-wide. Spoilage and rejection are farm rates, so always farm-wide.
Dismissals are ignored there: a plot stays marked while its problem exists.
"""

import json
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

from app.models import AppSetting, Harvest, Plot, Transport
from app.services.ai_service import AIService

ALERT_KEYS = ("spoilage", "rejection", "overdue_deliveries", "overdue_pickups")
# Alerts about individual transports, which can be traced to a batch and its plot
TRANSPORT_KEYS = ("overdue_deliveries", "overdue_pickups")
SETTINGS_KEY = "admin_alert_dismissals"


def _settings(db: Session):
    row = db.query(AppSetting).first()
    try:
        data = json.loads(row.data or "{}") if row else {}
    except ValueError:
        data = {}
    return row, data


def _save(db: Session, row: Optional[AppSetting], data: Dict) -> None:
    """Writes the whole settings document back, keeping the other modules' keys"""
    if row is None:
        row = AppSetting(data="{}")
        db.add(row)
    row.data = json.dumps(data)
    db.commit()


def _rate(value) -> float:
    """Rates are compared as shown on screen, to 1 decimal place"""
    return round(float(value or 0), 1)


class AdminAlertsService:

    @staticmethod
    def current(db: Session) -> List[Dict]:
        """Every high-priority post-harvest problem right now, with the figures behind it"""
        snapshot = AIService.build_farm_snapshot(db)
        harvest, transport, targets = snapshot["harvest"], snapshot["transport"], snapshot["targets"]
        alerts = []
        for rec in AIService._recommendation_rules(snapshot):
            key = rec.get("key")
            if rec.get("priority") != "high" or key not in ALERT_KEYS:
                continue
            if key == "spoilage":
                figures = {"rate": _rate(harvest["spoilage_rate_percent"]), "target": targets["max_spoilage_rate_percent"]}
            elif key == "rejection":
                figures = {"rate": _rate(harvest["rejection_rate_percent"]), "target": targets["max_rejection_rate_percent"]}
            elif key == "overdue_deliveries":
                ids = sorted(t["id"] for t in transport["overdue_not_delivered"])
                figures = {"count": len(ids), "ids": ids}
            else:
                ids = sorted(t["id"] for t in transport["buyer_pickups"]["overdue_not_collected"])
                figures = {"count": len(ids), "ids": ids}
            alerts.append({"key": key, "priority": "high", "figures": figures})
        return alerts

    @staticmethod
    def by_plot(db: Session) -> Dict:
        """
        Current alerts grouped by farm plot, for the admin Harvest map and list. Read-only:
        uses only the calculation, never the dismissal bookkeeping in visible().

        Each plot gets its own copy of a transport alert, with figures (count and ids) for
        that plot's transports only, plus the batch_ids and transport_ids involved, and
        "transports": one line per transport (batch number, who, scheduled date) so the
        admin can see which batch the alert is about.
        """
        plots: Dict[int, Dict] = {}
        farm_wide: List[Dict] = []
        for alert in AdminAlertsService.current(db):
            if alert["key"] not in TRANSPORT_KEYS:
                farm_wide.append({**alert, "batch_ids": [], "transport_ids": [], "transports": []})
                continue
            ids = alert["figures"]["ids"]
            rows = (db.query(Transport.id, Harvest.id, Plot.id, Plot.name, Harvest.batch_number,
                             Transport.arrangement_type, Transport.destination, Transport.buyer_name,
                             Transport.scheduled_date, Transport.status)
                    .select_from(Transport)
                    .outerjoin(Harvest, Transport.harvest_id == Harvest.id)
                    .outerjoin(Plot, Harvest.plot_id == Plot.id)
                    .filter(Transport.id.in_(ids)).all()) if ids else []
            groups: Dict[Optional[int], Dict] = {}
            for transport_id, batch_id, plot_id, plot_name, batch_number, kind, destination, buyer, day, state in rows:
                g = groups.setdefault(plot_id, {"name": plot_name, "transports": set(), "batches": set(), "lines": []})
                g["transports"].add(transport_id)
                if batch_id is not None:
                    g["batches"].add(batch_id)
                g["lines"].append({
                    "id": transport_id, "batch_id": batch_id, "batch_number": batch_number,
                    "arrangement_type": kind,
                    # Who the stock is for: the buyer collecting, or where it is delivered
                    "party": buyer if kind == "buyer_pickup" else destination,
                    "scheduled_date": str(day) if day else None, "status": state,
                })
            for plot_id, g in groups.items():
                t_ids = sorted(g["transports"])
                placed = {
                    "key": alert["key"], "priority": alert["priority"],
                    "figures": {"count": len(t_ids), "ids": t_ids},
                    "batch_ids": sorted(g["batches"]), "transport_ids": t_ids,
                    "transports": sorted(g["lines"], key=lambda line: (line["scheduled_date"] or "", line["id"])),
                }
                if plot_id is None:
                    farm_wide.append(placed)
                else:
                    plots.setdefault(plot_id, {"plot_id": plot_id, "plot_name": g["name"], "alerts": []})["alerts"].append(placed)

        def number(p: Dict):
            digits = "".join(ch for ch in p["plot_name"] if ch.isdigit())
            return (int(digits) if digits else 10**6, p["plot_name"])

        return {"plots": sorted(plots.values(), key=number), "farm_wide": farm_wide}

    @staticmethod
    def _still_dismissed(alert: Dict, saved: Optional[Dict]) -> bool:
        if not saved:
            return False
        figures = alert["figures"]
        if "rate" in figures:
            return figures["rate"] <= _rate(saved.get("rate"))
        return set(figures["ids"]) <= set(saved.get("ids") or [])

    @staticmethod
    def visible(db: Session, user_id: int) -> Dict:
        """Alerts this admin has not dismissed, or that got worse since"""
        alerts = AdminAlertsService.current(db)
        row, data = _settings(db)
        all_dismissed = data.get(SETTINGS_KEY) or {}
        mine = all_dismissed.get(str(user_id)) or {}

        # Forget dismissals of problems that have cleared up
        active = {a["key"] for a in alerts}
        pruned = {k: v for k, v in mine.items() if k in active}
        if pruned != mine:
            all_dismissed[str(user_id)] = pruned
            data[SETTINGS_KEY] = all_dismissed
            _save(db, row, data)

        shown = [a for a in alerts if not AdminAlertsService._still_dismissed(a, pruned.get(a["key"]))]
        return {"alerts": shown, "total": len(shown)}

    @staticmethod
    def dismiss(db: Session, user_id: int, key: str) -> Dict:
        """Hide an alert for this admin until it gets worse. Raises LookupError if it is not active."""
        if key not in ALERT_KEYS:
            raise LookupError("Unknown alert")
        alert = next((a for a in AdminAlertsService.current(db) if a["key"] == key), None)
        if alert is None:
            raise LookupError("This alert is no longer active")
        row, data = _settings(db)
        all_dismissed = data.get(SETTINGS_KEY) or {}
        mine = all_dismissed.get(str(user_id)) or {}
        mine[key] = alert["figures"]
        all_dismissed[str(user_id)] = mine
        data[SETTINGS_KEY] = all_dismissed
        _save(db, row, data)
        return AdminAlertsService.visible(db, user_id)
