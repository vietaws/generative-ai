from datetime import datetime, timedelta, timezone

import pytest

import tickets as t

NOW = datetime(2026, 12, 16, 12, 0, tzinfo=timezone.utc)


def make(status="open", priority="high", created=NOW - timedelta(hours=1), seq=99):
    created_iso = t._iso(created)
    return {
        "ticketId": t.format_ticket_id(seq),
        "status": status,
        "priority": priority,
        "category": "technical",
        "createdAt": created_iso,
        "dueAt": t.compute_due_at(created_iso, priority),
    }


@pytest.mark.parametrize("priority,hours", [("high", 4), ("medium", 24), ("low", 72)])
def test_due_at_uses_sla_hours(priority, hours):
    assert t.compute_due_at("2026-12-16T00:00:00.000Z", priority) == t._iso(
        datetime(2026, 12, 16, tzinfo=timezone.utc) + timedelta(hours=hours)
    )


def test_due_at_rejects_unknown_priority():
    with pytest.raises(ValueError):
        t.compute_due_at("2026-12-16T00:00:00.000Z", "urgent")


def test_iso_format_matches_javascript():
    assert t._iso(datetime(2026, 12, 16, 4, tzinfo=timezone.utc)) == "2026-12-16T04:00:00.000Z"


def test_not_overdue_exactly_at_due_at_and_overdue_just_after():
    ticket = make(created=NOW - timedelta(hours=4))
    assert t.is_overdue(ticket, NOW) is False
    assert t.is_overdue(ticket, NOW + timedelta(milliseconds=1)) is True


def test_done_is_never_overdue():
    ticket = make(status="done", created=NOW - timedelta(days=10))
    assert t.is_overdue(ticket, NOW) is False


@pytest.mark.parametrize("status", ["open", "in-progress"])
def test_active_tickets_become_overdue(status):
    assert t.is_overdue(make(status=status, created=NOW - timedelta(hours=5)), NOW) is True


@pytest.mark.parametrize("value,expected", [
    ("TK-000003", "TK-000003"), ("tk-3", "TK-000003"), (" TK3 ", "TK-000003"),
    ("TK-1234567", "TK-1234567"), ("TK-0", None), ("ORD-1001", None), ("", None), (None, None), (3, None),
])
def test_normalize_ticket_id(value, expected):
    assert t.normalize_ticket_id(value) == expected


def test_demo_data_covers_every_category_status_and_priority():
    values = list(t.TICKETS.values())
    assert {v["category"] for v in values} == set(t.CATEGORIES)
    assert {v["status"] for v in values} == set(t.STATUSES)
    assert {v["priority"] for v in values} == set(t.PRIORITIES)
    assert all(("resolvedAt" in v) == (v["status"] == "done") for v in values)


def test_demo_overdue_set_is_stable_relative_to_load_time():
    summary = t.queue_summary(now=t.LOADED_AT)
    assert summary["overdueTicketIds"] == ["TK-000001", "TK-000006", "TK-000003"]
    overdue_high = [x for x in t.list_tickets(overdue_only=True, now=t.LOADED_AT)["items"] if x["priority"] == "high"]
    assert [x["ticketId"] for x in overdue_high] == ["TK-000001"]
    # TK-000007 is high priority, past dueAt, but done -> not overdue
    assert t.get_ticket("TK-000007", now=t.LOADED_AT)["isOverdue"] is False


def test_list_is_newest_first_with_filters():
    items = t.list_tickets(now=t.LOADED_AT)["items"]
    created = [i["createdAt"] for i in items]
    assert created == sorted(created, reverse=True)
    assert all(i["category"] == "technical" for i in t.list_tickets(category="technical")["items"])
    assert all(i["status"] == "open" and i["priority"] == "medium"
               for i in t.list_tickets(status="open", priority="medium")["items"])


@pytest.mark.parametrize("limit,ok", [(1, True), (100, True), (0, False), (101, False), ("5", False), (True, False)])
def test_limit_range(limit, ok):
    result = t.list_tickets(limit=limit)
    assert ("error" not in result) is ok
    if not ok:
        assert result == {"error": "INVALID_LIMIT", "field": "limit"}


def test_limit_truncates():
    assert t.list_tickets(limit=2)["count"] == 2


@pytest.mark.parametrize("field", ["status", "category", "priority"])
def test_invalid_enum(field):
    result = t.list_tickets(**{field: "nope"})
    assert result["error"] == "INVALID_ENUM" and result["field"] == field


def test_get_ticket_found_and_not_found():
    assert t.get_ticket("tk-2")["ticketId"] == "TK-000002"
    assert t.get_ticket("TK-999999")["error"] == "NOT_FOUND"
    assert t.get_ticket("garbage")["error"] == "NOT_FOUND"


def test_summary_counts_add_up():
    s = t.queue_summary()
    assert s["total"] == len(t.TICKETS) == sum(s["byStatus"].values()) == sum(s["byPriority"].values())
    assert sum(s["byCategory"].values()) == s["total"]
    assert s["overdueCount"] == len(s["overdueTicketIds"])


def test_records_use_ticket_api_field_names():
    api_fields = {"ticketId", "title", "description", "category", "priority", "status", "createdAt",
                  "updatedAt", "dueAt", "createdBy", "resolver", "resolverNote", "aiSuggestion", "source"}
    for ticket in t.TICKETS.values():
        assert api_fields <= set(ticket)
        assert set(ticket) - api_fields <= {"resolvedAt"}
