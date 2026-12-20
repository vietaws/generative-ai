import agent


def test_tools_are_registered_with_the_agent():
    built = agent.build_agent(callback_handler=None)
    assert set(built.tool_names) == {"list_tickets", "get_ticket", "get_queue_summary"}


def test_tool_specs_describe_parameters():
    spec = agent.list_tickets.tool_spec
    props = spec["inputSchema"]["json"]["properties"]
    assert {"status", "category", "priority", "overdue_only", "limit"} <= set(props)
    assert agent.get_ticket.tool_spec["inputSchema"]["json"]["required"] == ["ticket_id"]


def test_tools_call_the_ticket_module():
    assert agent.get_ticket("TK-000002")["ticketId"] == "TK-000002"
    listed = agent.list_tickets(overdue_only=True)
    assert "now" in listed and all(i["isOverdue"] for i in listed["items"])
    assert agent.get_queue_summary()["total"] == 8


def test_prompt_requires_vietnamese_and_read_only():
    assert "Always answer in Vietnamese" in agent.SYSTEM_PROMPT
    assert "read-only" in agent.SYSTEM_PROMPT
    assert "ShopSmart" not in agent.SYSTEM_PROMPT


def test_default_model_comes_from_shared_catalog(monkeypatch):
    from onex_usage import default_model_id
    assert default_model_id() == "global.amazon.ergo-1.0"
    if not __import__("os").environ.get("ONEX_AGENT_MODEL_ID"):
        assert agent.MODEL_ID == default_model_id()


class FakeIndicator:
    def __init__(self):
        self.events = []

    def start(self, label):
        self.events.append(("start", label))

    def stop(self):
        self.events.append(("stop",))


def test_console_callback_shows_thinking_then_streams_answer(capsys):
    indicator = FakeIndicator()
    callback = agent.ConsoleCallback(indicator)
    callback.new_turn()
    callback(start_event_loop=True)
    callback(current_tool_use={"toolUseId": "t1", "name": "list_tickets"})
    callback(current_tool_use={"toolUseId": "t1", "name": "list_tickets"})  # streamed input, same tool
    callback(start_event_loop=True)
    callback(data="Có ")
    callback(data="3 ticket")
    callback(start_event_loop=True)  # no spinner once the answer is streaming
    callback.end_turn()

    assert indicator.events[0] == ("start", "OneX đang suy nghĩ")
    assert ("start", "OneX đang xử lý kết quả") in indicator.events
    assert indicator.events.count(("start", "OneX đang xử lý kết quả")) == 1
    assert indicator.events[-1] == ("stop",)
    assert capsys.readouterr().out.endswith("Có 3 ticket")
