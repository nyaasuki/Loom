import httpx

from loom_server.following import Held, Plan, compare, list_url, reason


def held(target: str, blocked: bool = False, paused: str | None = None, **other: bool) -> Held:
    return Held(target, target, target, blocked, paused, **{"editable": True, "priced": True, **other})


def test_only_models_listed_before_count_as_gone() -> None:
    mine, listed = held("mine"), held("listed")
    assert compare(["new"], frozenset({"listed"}), [mine, listed]) == Plan(add=("new",), pause=(listed,))


def test_models_left_out_or_removed_are_not_added_again() -> None:
    assert compare(["a", "b"], frozenset({"a", "b"}), [held("b")]) == Plan()


def test_only_models_it_paused_itself_are_resumed() -> None:
    gone, off = held("gone", blocked=True, paused="gone"), held("off", blocked=True)
    free = held("free", blocked=True, paused="unpriced", priced=False)
    priced = held("priced", blocked=True, paused="unpriced")
    names = ["gone", "off", "free", "priced"]
    assert compare(names, frozenset(names), [gone, off, free, priced]) == Plan(resume=(gone, priced))


def test_a_model_switched_on_by_hand_stays_on() -> None:
    model = held("a", paused="gone")
    assert compare(["b"], frozenset({"a", "b"}), [model]) == Plan()
    assert compare(["a", "b"], frozenset({"a", "b"}), [model]) == Plan(settle=(model,))


def test_models_from_the_configuration_file_are_left_alone() -> None:
    assert compare(["b"], frozenset({"a", "b"}), [held("a", editable=False)]) == Plan()


def test_where_the_list_is() -> None:
    assert list_url("openai", "https://relay.example/v1/") == "https://relay.example/v1/models"
    assert list_url("openai", "https://relay.example") == "https://relay.example/v1/models"
    assert list_url("ollama", "http://localhost:11434") == "http://localhost:11434/v1/models"
    assert list_url("deepseek", "https://api.deepseek.com/beta") == "https://api.deepseek.com/models"
    assert list_url("zai", "https://api.z.ai/api/paas/v4") == "https://api.z.ai/api/paas/v4/models"


def test_a_refusal_is_told_in_the_providers_words() -> None:
    assert reason(httpx.Response(401, json={"error": {"message": "Bad key", "code": "x"}})) == "401 Bad key"
    assert reason(httpx.Response(403, json={"error": "No"})) == "403 No"
    assert reason(httpx.Response(404, json={"detail": "Gone"})) == "404 Gone"
    assert reason(httpx.Response(502, text="<html>")) == "502 <html>"
