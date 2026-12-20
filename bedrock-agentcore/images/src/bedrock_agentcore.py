"""OneX Agent on Amazon Bedrock AgentCore: feature map and component pricing.

Sources (checked 2026-12-18):
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/what-is-bedrock-agentcore.html
  : modular AgentCore services; Runtime, Memory, Gateway, Identity, Browser,
    Observability and Policy capabilities.
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-how-it-works.html
  : Runtime V2 default, ARM64 default, dedicated microVM per session, 8-hour limit.
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agents-tools-runtime.html
  : Runtime session isolation and framework support.
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway.html
  : Gateway MCP-compatible tools and inbound/outbound authentication.
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy.html
  : Cedar policies associated with Gateway; every request evaluated before tool access.
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/identity-overview.html
  : Identity and credential management for agents and workloads.
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/memory.html
  : short-term memory within a session and long-term memory across sessions.
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/browser-tool.html
  : isolated Browser sessions, Live View, recording and replay.
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability.html
  : OpenTelemetry-compatible telemetry, CloudWatch metrics/dashboards and audit data.
- https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html
  : the AgentCore capabilities shown are available in ap-southeast-1.
- https://aws.amazon.com/bedrock/agentcore/pricing/ : consumption dimensions,
  per-second Runtime/Browser billing, 128 MB memory minimum, Memory 12/64 KB
  event bounds, Identity inclusion through Runtime/Gateway, and pricing examples.
- AWS Price List API, service AmazonBedrockAgentCore, region ap-southeast-1,
  queried 2026-12-18: Runtime V2 ARM64 $0.1276/vCPU-hour and $0.0169/GB-hour;
  Gateway $0.000005/API invocation and $0.000025/search invocation;
  Policy $0.000025/authorization; Browser $0.0895/vCPU-hour and
  $0.00945/GB-hour; Memory rates shown in the pricing image.

Project sources for the example topology and vocabulary:
- README.md and PLAN.md: OneX UI, onex_agent, TicketApi, Cognito identities,
  Policy ENFORCE, source=agent/channel=onex, and the Vietnamese sample request.
- 04-gateway/README.md: TicketApi___createTicket and the sample ticket request.
- 07-policy/README.md: onex_done_needs_note and direct tool-call enforcement.

Illustrative / inferred:
- The OneX topology is a project example, not an AWS-prescribed architecture.
- TK-0000MM and the ticket result are illustrative; no live ticket is claimed.
- Pricing usage is illustrative, not measured OneX telemetry. The worked total
  assumes Runtime V2 ARM64 and covers only Runtime, Gateway, Policy and Identity.
  Memory, Browser, Gateway extras and Observability are separate rate-card rows.
  Model inference and all non-AgentCore AWS charges are excluded by scope.
  Runtime snapshot/build/storage, free tier, discounts and credits are excluded.
- The live Runtime platformVersion was not read; V2 is the documented default
  for new Runtimes and is an explicit assumption of the estimate.

Build:
PYTHONPATH=~/.kiro/picas python3 -m svgkit build images/src/bedrock_agentcore.py
"""
import os

from svgkit import Canvas, components as ui

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT = os.path.dirname(HERE)


def _text(c, x, y, s, cls="t", size=18, anchor=None):
    c.text(x, y, s, cls, size, anchor)


def _row(c, x, y, w, label, value, size=16, cls="m"):
    _text(c, x, y, label, "t", size)
    _text(c, x + w, y, value, cls, size, "end")


def _service_card(c, x, y, w, h, title, lines, title_cls="t h", title_size=20):
    c.rect(x, y, w, h, "card", rx=9)
    _text(c, x + 14, y + 31, title, title_cls, title_size)
    for i, (text, cls, size) in enumerate(lines):
        _text(c, x + 14, y + 63 + i * 30, text, cls, size)


def feature_map():
    c = Canvas(1600, 1000, title="OneX Agent on Amazon Bedrock AgentCore: feature map")
    ui.header(c, "Amazon Bedrock AgentCore", "OneX Agent · feature map · 1/2")

    # Context strip
    c.rect(40, 92, 1520, 104, "info", rx=10)
    _text(c, 60, 121, "End state · module 08", "t h accent", 16)
    _text(c, 60, 156, "Tạo ticket: cảm biến kho lạnh Bình Dương vượt ngưỡng", "m", 18)
    _text(c, 1540, 156, "Singapore · ap-southeast-1", "t dim", 16, "end")
    _text(c, 60, 182, "One request, showing where each AgentCore feature sits", "t dim", 15)

    # User and front end
    ui.section(c, 40, 220, 230, 180, "① User")
    _text(c, 60, 284, "Viet Tran", "t h", 22)
    _text(c, 60, 318, "hello@viet.vn", "m", 15)
    _text(c, 60, 352, "browser", "t dim", 16)

    ui.section(c, 40, 425, 230, 235, "OneX UI")
    _text(c, 60, 490, "Amplify Hosting", "t", 18)
    _text(c, 60, 524, "Cognito code + PKCE", "m", 14)
    _text(c, 60, 558, "Bearer user token", "m", 14)
    _text(c, 60, 596, "Vietnamese chat", "t dim", 16)
    _text(c, 60, 630, "✓ one UI for all modules", "t", 16)

    c.arrow("M 155 400 L 155 425", color="blue")
    c.arrow("M 270 545 L 290 545 L 290 350 L 310 350", color="blue")

    # Runtime
    ui.section(c, 310, 220, 570, 255, "② AgentCore Runtime")
    _text(c, 330, 284, "onex_agent", "m", 20)
    _text(c, 330, 318, "Strands agent · ARM64", "t", 18)
    c.rect(330, 340, 530, 110, "cell", rx=7)
    _text(c, 350, 373, "microVM per session", "t h", 20)
    _text(c, 350, 406, "isolated CPU · memory · filesystem", "t", 16)
    _text(c, 350, 434, "inbound JWT · up to 8 hours", "t dim", 15)

    # Gateway and its controls
    ui.section(c, 930, 220, 300, 435, "③ Gateway")
    c.rect(950, 275, 260, 105, "info", rx=8)
    _text(c, 965, 307, "AgentCore Gateway", "t h accent", 18)
    _text(c, 965, 338, "TicketApi target", "m", 14)
    _text(c, 965, 365, "MCP-compatible tools", "t", 15)

    c.rect(950, 405, 260, 115, "box", rx=8)
    _text(c, 965, 437, "Policy · Cedar", "t h warn", 18)
    _text(c, 965, 468, "ENFORCE mode", "m", 14)
    _text(c, 965, 496, "checks every tool call", "t", 15)

    c.rect(950, 540, 260, 95, "box", rx=8)
    _text(c, 965, 571, "Identity", "t h", 18)
    _text(c, 965, 602, "user token + OAuth", "m", 14)
    _text(c, 965, 626, "per-user credential", "t", 15)

    # Existing application
    ui.section(c, 1280, 220, 280, 435, "Legacy Ticket App")
    c.rect(1300, 275, 240, 150, "cell", rx=7)
    _text(c, 1315, 307, "Ticket API", "t h", 20)
    _text(c, 1315, 340, "API Gateway HTTP API", "t", 16)
    _text(c, 1315, 374, "Lambda → DynamoDB", "m", 14)
    _text(c, 1315, 403, "source / channel", "t dim", 15)

    c.rect(1300, 450, 240, 170, "cell", rx=7)
    _text(c, 1315, 482, "Legacy web app", "t h", 20)
    _text(c, 1315, 516, "Vietnamese UI", "t", 16)
    _text(c, 1315, 549, "signed in as Viet", "t", 16)
    _text(c, 1315, 591, "Quick also uses the API", "t dim", 14)

    c.arrow("M 880 350 L 930 350", color="blue")
    _text(c, 905, 330, "tools", "t dim", 13, "middle")
    c.arrow("M 1230 350 L 1280 350", color="blue")
    _text(c, 1255, 330, "HTTPS", "t dim", 13, "middle")

    # Attached capabilities. Knowledge Base is explicitly outside AgentCore.
    _service_card(c, 310, 510, 180, 155, "Memory", [
        ("short-term", "m", 14),
        ("this session", "t", 15),
        ("long-term", "m", 14),
        ("across sessions", "t", 15),
    ])
    _service_card(c, 505, 510, 180, 155, "Browser", [
        ("isolated session", "t", 15),
        ("Live View", "t", 15),
        ("record + replay", "t", 15),
    ])
    _service_card(c, 700, 510, 180, 155, "Knowledge Base", [
        ("outside AgentCore", "t dim", 13),
        ("Vietnamese rules", "t", 15),
        ("Retrieve + citations", "t", 15),
    ], title_size=18)
    for x in (400, 595, 790):
        c.arrow(f"M {x} 475 L {x} 510", color="border_strong")

    c.arrow("M 595 665 L 595 682 L 1420 682 L 1420 620", color="orange")
    _text(c, 1000, 676, "web actions", "t dim", 14, "middle")

    # Observability and outcome
    ui.section(c, 40, 710, 940, 200, "④ AgentCore Observability")
    _text(c, 60, 777, "Runtime · Gateway · Memory · Browser", "t", 18)
    _text(c, 60, 817, "OpenTelemetry", "m", 16)
    c.arrow("M 205 811 L 265 811", color="blue")
    _text(c, 285, 817, "CloudWatch", "m", 16)
    _text(c, 475, 817, "traces · metrics · logs", "t", 16)
    _text(c, 60, 855, "session → trace → span", "m", 15)
    _text(c, 60, 886, "cost is an estimate, not invoice reconciliation", "t dim", 15)

    ui.section(c, 1005, 710, 555, 200, "✓ Ticket App result", cls="goodp")
    _text(c, 1025, 778, "TK-0000MM · Cao", "m", 20)
    _text(c, 1025, 816, "createdBy = hello@viet.vn", "m", 15)
    _text(c, 1025, 849, "source = agent · channel = onex", "m", 15)
    _text(c, 1025, 886, "illustrative ticket ID and result", "t dim", 14)

    ui.footer(c, "OneX on AgentCore · 1/2 features · sample data is illustrative")
    return c


def pricing():
    c = Canvas(1600, 1000, title="Amazon Bedrock AgentCore component pricing in Singapore")
    ui.header(c, "AgentCore pricing", "components · Singapore · 2/2")

    c.rect(40, 92, 1520, 104, "info", rx=10)
    _text(c, 60, 121, "USD · on-demand · ap-southeast-1", "t h accent", 16)
    _text(c, 60, 156, "AgentCore meters only", "m", 19)
    _text(c, 1540, 156, "non-AgentCore meters excluded", "t dim", 16, "end")
    _text(c, 60, 182, "Illustrative session · list prices checked 2026-12-18", "t dim", 15)

    # Inputs
    ui.section(c, 40, 220, 350, 380, "① Illustrative session")
    _text(c, 60, 284, "one Runtime session", "t", 18)
    rows = [
        ("Runtime lifetime", "600 s"),
        ("Active CPU", "60 s × 1 vCPU"),
        ("Billed memory", "600 s × 1 GB"),
        ("Gateway InvokeTool", "1 call"),
        ("Policy authorization", "1 request"),
        ("Identity", "$0 via Runtime"),
    ]
    for i, (label, value) in enumerate(rows):
        _row(c, 60, 330 + i * 42, 310, label, value)
        if i < len(rows) - 1:
            c.line(60, 342 + i * 42, 370, 342 + i * 42, "rule", 1)
    _text(c, 60, 566, "not measured OneX telemetry", "t dim", 14)

    # Arithmetic
    ui.section(c, 420, 220, 700, 380, "② Session arithmetic")
    entries = [
        ("Runtime CPU", "60 s ÷ 3600 × $0.1276", "$0.0021267"),
        ("Runtime memory", "600 s ÷ 3600 × $0.0169", "$0.0028167"),
        ("Gateway InvokeTool", "1 × $0.000005", "$0.0000050"),
        ("Policy authorization", "1 × $0.000025", "$0.0000250"),
        ("Identity via Runtime / Gateway", "included", "$0"),
    ]
    for i, (label, formula, cost) in enumerate(entries):
        y = 288 + i * 62
        _text(c, 440, y, label, "t h", 18)
        _text(c, 440, y + 29, formula, "m", 15)
        _text(c, 1095, y + 12, cost, "m", 16, "end")
        if i < len(entries) - 1:
            c.line(440, y + 45, 1095, y + 45, "rule", 1)

    # Total
    ui.section(c, 1150, 220, 410, 380, "✓ AgentCore subtotal", cls="goodp")
    _text(c, 1170, 323, "$0.0049733", "m", 34)
    _text(c, 1170, 358, "per session", "t", 18)
    c.line(1170, 385, 1535, 385, "rule", 1)
    _text(c, 1170, 445, "$4.9733", "m", 30)
    _text(c, 1170, 480, "per 1,000 sessions", "t", 18)
    _text(c, 1170, 529, "rounded: $4.97", "t h ok", 22)
    _text(c, 1170, 566, "USD · Singapore", "t dim", 15)

    # Separate AgentCore meters, not included in the worked total.
    table_rows = [
        [("Memory", "t"), ("short-term ingest", "t"), ("$1.00 / GB", "m"), ("12 KB min · 64 KB max per event", "t")],
        [("Memory", "t"), ("short-term retrieval", "t"), ("$0.20 / GB", "m"), ("same 12 KB min per event", "t")],
        [("Memory", "t"), ("long-term retrieval", "t"), ("$0.0005 / request", "m"), ("built-in storage $0.75 / 1,000 / month", "t")],
        [("Browser", "t"), ("CPU + memory", "t"), ("$0.0895 / vCPU-h + $0.00945 / GB-h", "m"), ("per-second · 128 MB minimum", "t")],
        [("Gateway", "t"), ("Search API", "t"), ("$0.000025 / invocation", "m"), ("tool index $0.0002 / tool-month", "t")],
        [("Observability", "t"), ("traces + telemetry", "t"), ("CloudWatch rates", "m"), ("metrics and standard logs may add charges", "t")],
    ]
    ui.table(c, 40, 630, 1520, 270, "③ Other AgentCore meters · not in the base total",
             ["Component", "Meter", "Rate", "Important rule"], table_rows,
             [18, 250, 610, 1010], size=15, row_h=28,
             note="Prices checked 2026-12-18 · no free tier, discounts or credits · Runtime snapshot/build/storage excluded")

    ui.footer(c, "OneX on AgentCore · 2/2 pricing · illustrative usage, USD")
    return c


DIAGRAMS = {
    "bedrock-agentcore-features.svg": feature_map,
    "bedrock-agentcore-pricing.svg": pricing,
}