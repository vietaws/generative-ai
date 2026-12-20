"""
OneX Agent - Module 01: your first agent (local, no AgentCore yet)

An agent is three things wired together in a loop:
  1. a model     - a Bedrock model, Amazon Ergo by default (the reasoning engine)
  2. a prompt    - OneX Agent's role, rules and ticket knowledge
  3. tools       - Python functions the model can call to read ticket data

Everything runs on your laptop. The only network call is to Amazon Bedrock.
The tickets are hardcoded in tickets.py with the same shape as the legacy
Ticket API. Later modules replace each simulated piece with an AgentCore
feature (see ../PLAN.md):

  agent runs locally            -> Runtime            (02)
  rules written in the prompt   -> Knowledge Base     (03)
  hardcoded tickets, read only  -> Gateway + Ticket API (04)
  forgets between runs          -> Memory             (05)
  anonymous user                -> Identity           (06)
  rules the model may ignore    -> Policy             (07)
  API-only access               -> Browser            (08)

Model IDs and token prices come from ../shared/models.json (one file for
all modules). After each answer the CLI prints token in/out, latency and the
estimated price of that prompt.

Run:
    export AWS_REGION=ap-southeast-1
    python agent.py
"""

from __future__ import annotations

import logging
import os
import sys
import threading
import time
from pathlib import Path

from strands import Agent, tool
from strands.models import BedrockModel

import tickets as ticket_data

# Shared model catalog (models.json) and usage/price helpers for every module.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "shared"))
from onex_usage import default_model_id, model_info, run_with_usage  # noqa: E402

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-7s  %(name)s - %(message)s",
)
# Keep our own tool logs visible without the SDK's verbose INFO output.
logging.getLogger("strands").setLevel(logging.WARNING)
logging.getLogger("botocore").setLevel(logging.WARNING)
logger = logging.getLogger("onex")

REGION = os.environ.get("AWS_REGION", "ap-southeast-1")
# A global cross-Region inference profile callable from ap-southeast-1.
# List alternatives with: aws bedrock list-inference-profiles --region ap-southeast-1 --output table
"""
# List Anthropic & Amazon Only
aws bedrock list-inference-profiles \
    --region ap-southeast-1 \
    --query 'inferenceProfileSummaries[?contains(inferenceProfileId, `anthropic`) ||
  contains(inferenceProfileId, `amazon`)].[inferenceProfileId,inferenceProfileName,status,type]' \
    --output table
"""
# Default model: "defaultModelId" in ../shared/models.json (global.amazon.ergo-1.0).
MODEL_ID = os.environ.get("ONEX_AGENT_MODEL_ID") or default_model_id()


# ── Tools ────────────────────────────────────────────────────────────────────
# The docstring of each @tool is sent to the model. It decides *when* the
# model calls the tool, so write it for the model.

@tool
def list_tickets(
    status: str | None = None,
    category: str | None = None,
    priority: str | None = None,
    overdue_only: bool = False,
    limit: int = 20,
) -> dict:
    """
    List tickets, newest first, with optional filters.

    Use this for questions such as "which tickets are open?", "any overdue
    tickets?", "show high-priority device tickets".

    Args:
        status: "open", "in-progress" or "done". Omit for all statuses.
        category: "technical", "business", "account", "leave" or "device".
        priority: "low", "medium" or "high".
        overdue_only: true to return only overdue tickets.
        limit: maximum number of tickets, 1-100 (default 20).

    Returns:
        {"now": ISO time, "items": [ticket...], "count": n} or {"error": ...}.
        Each ticket includes dueAt and the computed isOverdue flag.
    """
    logger.info(
        "🔧 list_tickets(status=%r, category=%r, priority=%r, overdue_only=%r, limit=%r)",
        status, category, priority, overdue_only, limit,
    )
    result = ticket_data.list_tickets(status, category, priority, overdue_only, limit)
    return {"now": ticket_data.queue_summary()["now"], **result}


@tool
def get_ticket(ticket_id: str) -> dict:
    """
    Get the full details of one ticket by its ID, for example "TK-000003".

    Use this when the user names a specific ticket and asks about its status,
    owner (resolver), notes, deadline (dueAt) or whether it is overdue.

    Args:
        ticket_id: The ticket ID, e.g. "TK-000003". "tk-3" is also accepted.

    Returns:
        The ticket with isOverdue, or {"error": "NOT_FOUND"}.
    """
    logger.info("🔧 get_ticket(ticket_id=%r)", ticket_id)
    return ticket_data.get_ticket(ticket_id)


@tool
def get_queue_summary() -> dict:
    """
    Summarize the whole ticket queue: counts by status, category and priority,
    and the IDs of overdue tickets.

    Use this for overview questions such as "how is the queue today?".

    Returns:
        {"now", "total", "byStatus", "byCategory", "byPriority",
         "overdueCount", "overdueTicketIds"}
    """
    logger.info("🔧 get_queue_summary()")
    return ticket_data.queue_summary()


TOOLS = [list_tickets, get_ticket, get_queue_summary]


# ── System prompt ────────────────────────────────────────────────────────────
# Instructions are in English; answers and business rules are in Vietnamese.
# In module 03 the rules section moves to a Knowledge Base, and in module 07
# the "never do X" rules become enforced Policy.

SYSTEM_PROMPT = """You are OneX Agent, the AI ticket assistant for an agriculture and food \
manufacturing company in Vietnam. Staff ask you about tickets in the company's Ticket App.

## Language
- Always answer in Vietnamese, even if the question is in English.
- Use Vietnamese labels for values:
  - status: open = Mở, in-progress = Đang xử lý, done = Hoàn thành
  - priority: low = Thấp, medium = Trung bình, high = Cao
  - category: technical = Kỹ thuật, business = Kinh doanh, account = Tài khoản, \
leave = Nghỉ phép, device = Yêu cầu thiết bị
- Always show ticket IDs exactly as returned (e.g. TK-000003).
- Tool times are UTC. Show times in Vietnam time (UTC+7), format HH:mm dd/MM/yyyy.

## Tools
- Use get_queue_summary for an overview, list_tickets for filtered lists, get_ticket for one ticket.
- For "quá hạn" (overdue) questions, call list_tickets with overdue_only=true.
- Never invent tickets, people, notes or times. Only report what the tools return.
- If a ticket is not found, say so and suggest checking the ID.
- You are read-only in this version. If asked to create, update, assign or close a ticket, \
explain that this is not available yet and that the user should use the Ticket App.

## Quy tắc ticket (business rules)
- SLA theo độ ưu tiên: Cao = 4 giờ, Trung bình = 24 giờ, Thấp = 72 giờ, tính từ createdAt \
(giờ đồng hồ liên tục, kể cả đêm và cuối tuần). dueAt = createdAt + SLA.
- Ticket quá hạn khi trạng thái chưa phải Hoàn thành và thời điểm hiện tại đã vượt dueAt. \
Ticket Hoàn thành không bao giờ quá hạn. Dùng giá trị isOverdue từ công cụ, không tự tính lại.
- Độ ưu tiên không thể thay đổi qua API; chỉ được đề xuất, kèm lý do.
- Ưu tiên Cao: nguy cơ an toàn thực phẩm, sự cố chuỗi lạnh, rủi ro an toàn nghiêm trọng \
hoặc sự cố ảnh hưởng rộng. Ticket Cao đã quá hạn cần được báo cáo leo thang (escalate) ngay \
cho trưởng bộ phận phụ trách.
- Không đánh dấu Hoàn thành chỉ để ticket biến khỏi danh sách quá hạn.

## Style
- Be concise and friendly. Lead with the answer.
- For lists, use one line per ticket: ID, title, priority, status, and overdue state.
"""


def build_agent(model_id: str = MODEL_ID, region: str = REGION, **kwargs) -> Agent:
    """Wire the model, the prompt and the tools together."""
    return Agent(
        model=BedrockModel(model_id=model_id, region_name=region),
        system_prompt=SYSTEM_PROMPT,
        tools=TOOLS,
        **kwargs,
    )


# ── Local CLI chat loop ──────────────────────────────────────────────────────

_COLOR = sys.stdout.isatty()
_CYAN = "\033[96m" if _COLOR else ""
_BOLD = "\033[1m" if _COLOR else ""
_DIM = "\033[2m" if _COLOR else ""
_RESET = "\033[0m" if _COLOR else ""
_CLEAR_LINE = "\r\033[K" if _COLOR else ""


class ThinkingIndicator:
    """Animated "OneX đang suy nghĩ…" line shown while the model works."""

    FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"

    def __init__(self, stream=sys.stdout):
        self.stream = stream
        self.lock = threading.Lock()
        self.thread: threading.Thread | None = None
        self.running = threading.Event()
        self.label = ""
        self.started_at = 0.0

    def start(self, label: str) -> None:
        with self.lock:
            self.label = label
            if self.running.is_set():
                return
            self.started_at = time.monotonic()
            self.running.set()
            if not _COLOR:  # no animation when output is not a terminal
                self.stream.write(f"({label}…)\n")
                self.stream.flush()
                return
            self.thread = threading.Thread(target=self._spin, daemon=True)
            self.thread.start()

    def _spin(self) -> None:
        frame = 0
        while self.running.is_set():
            with self.lock:
                if self.running.is_set():
                    elapsed = time.monotonic() - self.started_at
                    self.stream.write(f"{_CLEAR_LINE}{_DIM}{self.FRAMES[frame % len(self.FRAMES)]} "
                                      f"{self.label}… {elapsed:.1f}s{_RESET}")
                    self.stream.flush()
            frame += 1
            time.sleep(0.1)

    def stop(self) -> None:
        with self.lock:
            if not self.running.is_set():
                return
            self.running.clear()
            if _COLOR:
                self.stream.write(_CLEAR_LINE)
                self.stream.flush()
        if self.thread:
            self.thread.join(timeout=1)
            self.thread = None


class ConsoleCallback:
    """Strands callback handler: thinking indicator, tool notices, streamed answer."""

    def __init__(self, indicator: ThinkingIndicator):
        self.indicator = indicator
        self.answer_started = False
        self.tools_seen: set[str] = set()

    def new_turn(self) -> None:
        self.answer_started = False
        self.tools_seen.clear()
        self.indicator.start("OneX đang suy nghĩ")

    def __call__(self, **event) -> None:
        if event.get("start_event_loop") and not self.answer_started:
            label = "OneX đang xử lý kết quả" if self.tools_seen else "OneX đang suy nghĩ"
            self.indicator.start(label)
        tool_use = event.get("current_tool_use")
        if tool_use and tool_use.get("toolUseId") not in self.tools_seen:
            self.tools_seen.add(tool_use.get("toolUseId"))
            self.indicator.stop()  # the tool's own 🔧 log line is printed when it runs
        text = event.get("data")
        if text:
            self.indicator.stop()
            if not self.answer_started:
                self.answer_started = True
                print(f"{_BOLD}OneX ›{_RESET} ", end="")
            print(text, end="", flush=True)

    def end_turn(self) -> None:
        self.indicator.stop()


def _run_cli() -> None:
    callback = ConsoleCallback(ThinkingIndicator())
    agent = build_agent(callback_handler=callback)
    info = model_info(MODEL_ID)
    name = info["name"] if info else "not in shared/models.json, price N/A"
    print(f"\n🎫  OneX Agent (local) - {MODEL_ID} ({name}) in {REGION}")
    print("Nhập câu hỏi rồi nhấn Enter. Gõ 'exit' hoặc 'quit' để thoát.\n")
    print("Gợi ý:")
    print("  • Tóm tắt hàng đợi ticket hôm nay")
    print("  • Có ticket nào quá hạn không?")
    print("  • Chi tiết TK-000003")
    print("  • Các ticket thiết bị đang mở")
    print("  • Ticket ưu tiên cao có SLA bao lâu?\n")

    while True:
        try:
            user_input = input(f"{_BOLD}{_CYAN}Bạn  › {_RESET}").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nTạm biệt!")
            break
        if not user_input:
            continue
        if user_input.lower() in {"exit", "quit"}:
            print("Tạm biệt!")
            break
        print()
        callback.new_turn()
        try:
            _, usage = run_with_usage(agent, user_input, MODEL_ID)
        except Exception as error:  # noqa: BLE001 - keep the chat alive
            callback.end_turn()
            print(f"⚠️  Lỗi khi gọi model: {error}\n")
            continue
        callback.end_turn()
        print(f"\n{_DIM}📊 {usage.format_line()}{_RESET}\n")


if __name__ == "__main__":
    _run_cli()
