"""
OneX Agent - hardcoded ticket data and read-only queries.

The records use the same field names and rules as the legacy Ticket API
(backend/src/domain.mjs), so module 04 can swap these functions for the real
API through AgentCore Gateway without changing the agent's prompt:

  - IDs are TK- plus a zero-padded sequence (TK-000001)
  - dueAt = createdAt + SLA hours for the priority (high 4, medium 24, low 72)
  - isOverdue = status != "done" and now > dueAt (computed on read, never stored)
  - list results are sorted newest first; limit is 1-100
  - errors use the API's codes: INVALID_ENUM, INVALID_LIMIT, NOT_FOUND

Timestamps are relative to the moment this module is loaded, so the same
tickets are overdue every time the demo runs.
"""

from __future__ import annotations

import re
from collections import Counter
from datetime import datetime, timedelta, timezone

CATEGORIES = ("technical", "business", "account", "leave", "device")
PRIORITIES = ("low", "medium", "high")
STATUSES = ("open", "in-progress", "done")
SLA_HOURS = {"high": 4, "medium": 24, "low": 72}
LIST_LIMIT_MAX = 100
DEFAULT_LIST_LIMIT = 20

_ID_PATTERN = re.compile(r"^TK-?(\d{1,})$", re.IGNORECASE)

# (sequence, hours ago created, hours ago updated, hours ago resolved or None, fields)
_SEED = [
    (1, 6, 2, None, {
        "title": "Kho lạnh Bình Dương mất nhiệt độ bảo quản tôm đông lạnh",
        "description": "Nhiệt độ kho lạnh Bình Dương tăng vượt giới hạn bảo quản tôm đông lạnh. "
                       "Đề nghị chuyển hàng sang kho dự phòng và kiểm tra máy nén.",
        "category": "technical", "priority": "high", "status": "in-progress",
        "createdBy": "pham.thu.ha@demo.local", "resolver": "hoang.gia.huy@demo.local",
        "resolverNote": "Đã chuyển 60% lô hàng sang kho dự phòng, đang chờ kỹ thuật viên máy nén.",
    }),
    (2, 3, 3, None, {
        "title": "Cấp quyền ERP cho nhân viên mới tại phòng Kế hoạch",
        "description": "Nhân viên mới của phòng Kế hoạch cần tài khoản ERP để nhập đơn hàng gạo ST25. "
                       "Đề nghị cấp vai trò theo đúng chức danh.",
        "category": "account", "priority": "medium", "status": "open",
        "createdBy": "nguyen.van.an@demo.local",
    }),
    (3, 30, 8, None, {
        "title": "Phần mềm truy xuất nguồn gốc chậm khi xuất báo cáo lô gạo ST25",
        "description": "Báo cáo truy xuất nguồn gốc cho lô gạo ST25 đi Nhật Bản mất hơn 10 phút để xuất. "
                       "Cần kiểm tra máy chủ và cơ sở dữ liệu trước hạn nộp chứng từ.",
        "category": "technical", "priority": "medium", "status": "in-progress",
        "createdBy": "le.hoang.nam@demo.local", "resolver": "nguyen.quoc.bao@demo.local",
        "resolverNote": "Đang đối chiếu nhật ký truy vấn với ca trước, sẽ cập nhật sau khi có kết quả.",
    }),
    (4, 20, 20, None, {
        "title": "So sánh báo giá bao bì từ Công ty Bao bì Sài Gòn",
        "description": "Cần so sánh báo giá mới của Công ty Bao bì Sài Gòn với hợp đồng hiện tại "
                       "trước khi đặt bao bì cà phê Robusta cho quý tiếp theo.",
        "category": "business", "priority": "low", "status": "open",
        "createdBy": "vo.minh.quan@demo.local",
    }),
    (5, 50, 26, 26, {
        "title": "Đăng ký nghỉ phép năm cho nhân viên phòng QA/QC",
        "description": "Nhân viên phòng QA/QC đăng ký nghỉ phép năm ba ngày. "
                       "Đề nghị quản lý xác nhận và bố trí người bàn giao công việc.",
        "category": "leave", "priority": "low", "status": "done",
        "createdBy": "tran.thi.binh@demo.local", "resolver": "do.thanh.mai@demo.local",
        "resolverNote": "Đã phê duyệt và lưu đầy đủ chứng từ vào hồ sơ.",
    }),
    (6, 26, 26, None, {
        "title": "Bảo trì máy in nhãn mã vạch tại xưởng đóng gói Cần Thơ",
        "description": "Máy in nhãn mã vạch cho xoài cát Hòa Lộc in nhòe và kẹt giấy. "
                       "Đề nghị bảo trì hoặc cấp máy thay thế để không chậm đóng gói.",
        "category": "device", "priority": "medium", "status": "open",
        "createdBy": "pham.thu.ha@demo.local",
    }),
    (7, 10, 7, 7, {
        "title": "Khóa tài khoản WMS của nhân viên đã nghỉ việc tại kho lạnh Bình Dương",
        "description": "Nhân viên tại kho lạnh Bình Dương đã nghỉ việc. "
                       "Đề nghị khóa tài khoản WMS và thu hồi quyền truy cập trước cuối ngày.",
        "category": "account", "priority": "high", "status": "done",
        "createdBy": "nguyen.van.an@demo.local", "resolver": "ly.kim.ngan@demo.local",
        "resolverNote": "Đã khóa tài khoản WMS, thu hồi quyền và kiểm tra nhật ký truy cập.",
    }),
    (8, 5, 1, None, {
        "title": "Hệ thống tưới nhỏ giọt tại vùng trồng Tiền Giang mất áp",
        "description": "Áp nước tại khu trồng thanh long ruột đỏ giảm, một số tuyến tưới không hoạt động. "
                       "Đề nghị kiểm tra bơm và van lọc.",
        "category": "technical", "priority": "low", "status": "in-progress",
        "createdBy": "le.hoang.nam@demo.local", "resolver": "hoang.gia.huy@demo.local",
        "resolverNote": "Đã cử kỹ thuật viên kiểm tra hiện trường và ghi nhận thông số.",
    }),
]


def _iso(moment: datetime) -> str:
    """Format like JavaScript's toISOString(): UTC with milliseconds and Z."""
    return moment.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _to_datetime(now: datetime | str | None) -> datetime:
    if now is None:
        return datetime.now(timezone.utc)
    if isinstance(now, str):
        return _parse_iso(now)
    return now


def format_ticket_id(sequence: int) -> str:
    if not isinstance(sequence, int) or isinstance(sequence, bool) or sequence < 1:
        raise ValueError("Ticket sequence must be a positive integer")
    return f"TK-{sequence:06d}"


def normalize_ticket_id(value: object) -> str | None:
    """Accept 'TK-000003', 'tk-3' or 'TK3'; return the canonical ID or None."""
    if not isinstance(value, str):
        return None
    match = _ID_PATTERN.match(value.strip())
    if not match:
        return None
    sequence = int(match.group(1))
    return format_ticket_id(sequence) if sequence > 0 else None


def compute_due_at(created_at_iso: str, priority: str) -> str:
    if priority not in SLA_HOURS:
        raise ValueError(f"Unknown priority: {priority}")
    return _iso(_parse_iso(created_at_iso) + timedelta(hours=SLA_HOURS[priority]))


def is_overdue(ticket: dict, now: datetime | str | None = None) -> bool:
    return ticket["status"] != "done" and _to_datetime(now) > _parse_iso(ticket["dueAt"])


def with_computed(ticket: dict, now: datetime | str | None = None) -> dict:
    return {**ticket, "isOverdue": is_overdue(ticket, now)}


def build_tickets(loaded_at: datetime) -> dict[str, dict]:
    """Build the demo tickets relative to `loaded_at`."""
    tickets = {}
    for sequence, created_ago, updated_ago, resolved_ago, fields in _SEED:
        created_at = _iso(loaded_at - timedelta(hours=created_ago))
        ticket = {
            "ticketId": format_ticket_id(sequence),
            "title": fields["title"],
            "description": fields["description"],
            "category": fields["category"],
            "priority": fields["priority"],
            "status": fields["status"],
            "createdAt": created_at,
            "updatedAt": _iso(loaded_at - timedelta(hours=updated_ago)),
            "dueAt": compute_due_at(created_at, fields["priority"]),
            "createdBy": fields["createdBy"],
            "resolver": fields.get("resolver", ""),
            "resolverNote": fields.get("resolverNote", ""),
            "aiSuggestion": "",
            "source": "seed",
        }
        if resolved_ago is not None:
            ticket["resolvedAt"] = _iso(loaded_at - timedelta(hours=resolved_ago))
        tickets[ticket["ticketId"]] = ticket
    return tickets


LOADED_AT = datetime.now(timezone.utc)
TICKETS = build_tickets(LOADED_AT)


def _sorted_newest_first(tickets: dict[str, dict]) -> list[dict]:
    return sorted(tickets.values(), key=lambda t: (t["createdAt"], t["ticketId"]), reverse=True)


def list_tickets(
    status: str | None = None,
    category: str | None = None,
    priority: str | None = None,
    overdue_only: bool = False,
    limit: int = DEFAULT_LIST_LIMIT,
    now: datetime | str | None = None,
    tickets: dict[str, dict] | None = None,
) -> dict:
    """Return {"items": [...], "count": n} or an API-style error dict."""
    for field, value, allowed in (
        ("status", status, STATUSES),
        ("category", category, CATEGORIES),
        ("priority", priority, PRIORITIES),
    ):
        if value is not None and value not in allowed:
            return {"error": "INVALID_ENUM", "field": field, "allowed": list(allowed)}
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= LIST_LIMIT_MAX:
        return {"error": "INVALID_LIMIT", "field": "limit"}

    current = _to_datetime(now)
    items = []
    for ticket in _sorted_newest_first(TICKETS if tickets is None else tickets):
        if status is not None and ticket["status"] != status:
            continue
        if category is not None and ticket["category"] != category:
            continue
        if priority is not None and ticket["priority"] != priority:
            continue
        computed = with_computed(ticket, current)
        if overdue_only and not computed["isOverdue"]:
            continue
        items.append(computed)
    items = items[:limit]
    return {"items": items, "count": len(items)}


def get_ticket(
    ticket_id: object,
    now: datetime | str | None = None,
    tickets: dict[str, dict] | None = None,
) -> dict:
    """Return one ticket with isOverdue, or {"error": "NOT_FOUND"}."""
    canonical = normalize_ticket_id(ticket_id)
    ticket = (TICKETS if tickets is None else tickets).get(canonical) if canonical else None
    if ticket is None:
        return {"error": "NOT_FOUND", "ticketId": str(ticket_id)}
    return with_computed(ticket, now)


def queue_summary(
    now: datetime | str | None = None,
    tickets: dict[str, dict] | None = None,
) -> dict:
    """Counts by status, category and priority, plus the overdue ticket IDs."""
    current = _to_datetime(now)
    computed = [with_computed(t, current) for t in _sorted_newest_first(TICKETS if tickets is None else tickets)]
    overdue = [t["ticketId"] for t in computed if t["isOverdue"]]
    return {
        "now": _iso(current),
        "total": len(computed),
        "byStatus": {s: sum(t["status"] == s for t in computed) for s in STATUSES},
        "byCategory": dict(Counter(t["category"] for t in computed)),
        "byPriority": {p: sum(t["priority"] == p for t in computed) for p in PRIORITIES},
        "overdueCount": len(overdue),
        "overdueTicketIds": overdue,
    }
