import base64
from decimal import Decimal

import litellm
import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from loom_server import failures
from loom_server.balance import BalanceChange, balance_of, signed_amount
from loom_server.channels import ChannelForm, Rules
from loom_server.google import as_litellm_expects
from loom_server.migrate import libpq_url
from loom_server.pricing import configured_model, offered_models, price_rows
from loom_server.privacy import _reword, opaque_ids
from loom_server.routing import Group, Markup, Plan, Tag
from loom_server.tags import converted
from loom_server.upstream import Asked, Attempt, Candidate, Served


def test_balance_is_credit_minus_spend() -> None:
    assert balance_of(10, 2.5).available == 7.5
    assert balance_of(None, 2.5).available is None
    assert not balance_of(None, 2.5).limited


@pytest.mark.parametrize(("kind", "expected"), [("topup", "5"), ("deduct", "-5"), ("clear", "0"), ("unlimit", "0")])
def test_signed_amount(kind: str, expected: str) -> None:
    assert signed_amount(BalanceChange(user_id="u", kind=kind, amount="5")) == Decimal(expected)


@pytest.mark.parametrize("kind", ["topup", "deduct"])
def test_moving_nothing_is_refused(kind: str) -> None:
    with pytest.raises(HTTPException):
        signed_amount(BalanceChange(user_id="u", kind=kind, amount="0"))


@pytest.mark.parametrize("amount", ["-1", "NaN", "Infinity", "1000001", "0.000000001"])
def test_bad_amounts_are_refused(amount: str) -> None:
    with pytest.raises(ValidationError):
        BalanceChange(user_id="u", kind="topup", amount=amount)


def test_prisma_only_url_parameters_are_dropped() -> None:
    url = "postgresql://db.example:5432/litellm?connection_limit=5&sslmode=require&schema=public"
    assert libpq_url(url) == "postgresql://db.example:5432/litellm?sslmode=require"


def test_price_rows_skip_the_sample_and_ignore_non_numbers() -> None:
    rows = price_rows(
        {
            "sample_spec": {"input_cost_per_token": 1},
            "m": {"litellm_provider": "p", "input_cost_per_token": 2e-6, "output_cost_per_token": "free"},
        }
    )
    assert rows == (
        {"model": "m", "provider": "p", "input": 2e-6, "output": None, "cache_read": None, "cache_write": None},
    )


def test_a_model_without_any_price_is_reported_as_unpriced() -> None:
    assert not configured_model({"model_name": "m", "model_info": {"input_cost_per_token": 0}})["priced"]
    assert configured_model({"model_name": "m", "model_info": {"output_cost_per_token": 1e-6}})["priced"]


def test_a_price_in_steps_is_shown_at_its_highest() -> None:
    tiers = [{"range": [0, 1e5], "input_cost_per_token": 1e-6}, {"range": [1e5, 1e6], "input_cost_per_token": 3e-6}]
    model = configured_model({"model_name": "m", "model_info": {"tiered_pricing": tiers}})
    assert (model["input"], model["output"], model["priced"], model["tiered"]) == (3e-6, None, True, True)


def test_an_emptied_rule_is_removed_from_the_models() -> None:
    patch = Rules(rpm=10).as_patch()
    assert patch["litellm_params"] == {"weight": 1, "rpm": 10}
    assert set(patch["litellm_params_to_remove"]) == {"tpm", "timeout", "cooldown_time"}


@pytest.mark.parametrize(
    "icon",
    ["<svg onload=alert(1)>", "data:image/svg+xml;base64,PHN2Zz4=", "https://example.com/a.png", "brand:../../secrets"],
)
def test_icons_are_letters_or_plain_images(icon: str) -> None:
    ChannelForm(name="c", icon="🚀")
    ChannelForm(name="c", icon="brand:siliconcloud")
    ChannelForm(name="c", icon="data:image/png;base64,iVBORw0KGgo=")
    with pytest.raises(ValidationError):
        ChannelForm(name="c", icon=icon)


EVERYTHING = frozenset({"gpt-5", "claude-opus", "o3-mini", "other"})
HELD = {"a": EVERYTHING, "b": EVERYTHING, "c": EVERYTHING, "closed": EVERYTHING, "q": frozenset({"qwen-max"})}
PLAN = Plan(
    groups={
        group.id: group
        for group in (
            Group("cheap", "Cheap", 0.5, {"a": 1, "b": 2}),
            Group("stable", "Stable", 1.5, {"c": 1, "b": 2}),
            Group("vip", "VIP", 3, {"c": 1}, selectable=False, automatic=False),
            Group("off", "Off", 1, {"a": 1}, enabled=False),
            Group("qwen", "Qwen", 2, {"q": 1}, automatic=False),
        )
    },
    channels={"a": True, "b": True, "c": True, "closed": False, "q": True},
    tags=(Tag("claude", ("claude",), markup=Markup(1.2, 0.01)), Tag("gpt", ("gpt", "o3")), Tag("late", ("gpt-5",))),
    other=Markup(2),
    access={("friend", "vip"): True, ("barred", "cheap"): False, ("barred boss", "vip"): False},
    admins=frozenset({"boss", "barred boss"}),
    offers=HELD,
    live=HELD,
)
DEPLOYMENTS = tuple(
    Candidate(*item) for item in {"a1": "a", "a2": "a", "b": "b", "c": "c", "x": "closed", "plain": None}.items()
)


def asked(*groups: str, user: str = "u", tried: str = "", **tags: list[str]) -> Asked:
    return Asked((user,), ({"groups": groups, "tags": tags},), frozenset(tried.split()))


def auto(user: str = "u", tried: str = "") -> Asked:
    return Asked((user,), (), frozenset(tried.split()))


@pytest.mark.parametrize(
    ("request_from", "model", "chosen", "ratio"),
    [
        (auto(), "gpt-5", "a1 a2", 0.5),
        (auto(tried="a1 a2"), "gpt-5", "b", 0.5),
        (auto(tried="a1 a2 b"), "gpt-5", "c", 1.5),
        (auto(tried="a1 a2 b c"), "gpt-5", "plain", None),
        (auto(tried="a1 a2 b c plain"), "gpt-5", "a1 a2", 0.5),
        (auto(user="barred"), "gpt-5", "c", 1.5),
        (asked("stable", "cheap"), "gpt-5", "c", 1.5),
        (asked("stable", "cheap", tried="c b"), "gpt-5", "a1 a2", 0.5),
        (asked("stable"), "gpt-5", "c", 1.5),
        (asked("stable", tried="c"), "gpt-5", "b", 1.5),
        (asked("stable", "cheap", claude=["cheap"]), "claude-opus", "a1 a2", 0.5),
        (asked("stable", "cheap", claude=["cheap"]), "o3-mini", "c", 1.5),
        (asked("vip"), "gpt-5", "", None),
        (asked("vip", user="friend"), "gpt-5", "c", 3),
        (asked("vip", user="boss"), "gpt-5", "c", 3),
        (asked("vip", user="barred boss"), "gpt-5", "", None),
        (asked("off", user="boss"), "gpt-5", "", None),
        (asked("vip", "stable", claude=["cheap"]), "claude-opus", "a1 a2", 0.5),
        (asked("off", "gone"), "gpt-5", "", None),
        # An order for everything says nothing about a tag that none of its groups has.
        (asked("qwen"), "gpt-5", "a1 a2", 0.5),
        (asked("gone"), "gpt-5", "a1 a2", 0.5),
        (Asked(("u",), ({"groups": None, "tags": {"gpt": ["stable"]}},)), "gpt-5", "c", 1.5),
        (Asked(("u",), ({"groups": None, "tags": {"gpt": ["stable"]}},)), "claude-opus", "a1 a2", 0.5),
        (Asked(("u",), ({"groups": None, "tags": {"gpt": ["gone"]}},)), "gpt-5", "", None),
        (Asked(("u",), ({"groups": None, "tags": {"": ["stable"]}},)), "other", "c", 1.5),
        (Asked(("u",), (None,)), "gpt-5", "a1 a2", 0.5),
        (asked(), "gpt-5", "", None),
        (Asked(("u",), ("broken",)), "gpt-5", "", None),
        (Asked(("u",), ({"groups": ["stable", "cheap"]}, {"groups": ["cheap"]})), "gpt-5", "a1 a2", 0.5),
    ],
)
def test_the_best_channel_of_the_best_group_answers_and_sets_the_price(
    request_from: Asked, model: str, chosen: str, ratio: float | None
) -> None:
    picked = PLAN.pick(request_from, model, DEPLOYMENTS)
    assert picked == set(chosen.split())
    channels = {candidate.channel for candidate in DEPLOYMENTS if candidate.id in picked}
    charges = {charge.ratio if (charge := PLAN.charge(request_from, model, c)) else None for c in channels}
    assert charges == ({ratio} if chosen else set())


def failed(channel: str, model: str = "gpt-5") -> Attempt:
    return Attempt(f"{channel}1", model, channel, "RateLimitError", 429, 0.1)


@pytest.mark.parametrize(
    ("request_from", "attempts", "answered", "steps"),
    [
        (auto(), (), "a", "cheap:answered"),
        (auto(), (failed("a"), failed("b")), "c", "cheap:failed cheap:failed stable:answered"),
        (auto(), (failed("a"),), None, "cheap:failed stable:skipped"),
        (asked("stable", "cheap"), (), "b", "stable:answered"),
        (asked("stable", "cheap"), (), "a", "stable:skipped cheap:answered"),
        (asked("stable"), (failed("a", "other"), failed("c", "other")), "b", "stable:failed stable:answered"),
    ],
)
def test_the_trail_names_every_group_in_order(
    request_from: Asked, attempts: tuple[Attempt, ...], answered: str | None, steps: str
) -> None:
    served = Served(f"{answered}1", "gpt-5", answered) if answered else None
    trail = PLAN.trail(request_from, attempts, "gpt-5", ("a", "b", "c"), served)
    assert " ".join(f"{step.group}:{step.result}" for step in trail) == steps


def test_the_advice_names_groups_but_no_provider() -> None:
    class OpenAIError(litellm.RateLimitError):
        pass

    error = OpenAIError("OpenAI says no", llm_provider="openai", model="gpt-5")
    steps = PLAN.trail(auto(), (failed("a"), failed("a")), "gpt-5", ("a", "c"), None)
    words = failures.advice(failures.kind_of(type(error)), steps)
    assert words == "Too many requests right now. Try again shortly. Groups: Cheap (429), Stable (not tried)"
    assert failures.kind_of(RuntimeError) == failures.known_kind("OpenAIError") == "APIError"
    assert failures.is_own(failures.kind_of(litellm.BudgetExceededError))


@pytest.mark.parametrize(
    "body",
    [
        {
            "error": {
                "message": "secret",
                "type": "t",
                "param": None,
                "code": "429",
                "provider_specific_fields": "secret",
            }
        },
        {"type": "error", "error": {"type": "t", "message": "secret"}},
        {"type": "error", "message": "secret"},
        {"type": "response.failed", "response": {"id": "r", "error": {"code": "c", "message": "secret"}}},
        {"detail": "secret"},
        {"error": "secret", "provider_specific_fields": {"x": "secret"}},
    ],
)
def test_every_error_shape_is_reworded(body: dict[str, object]) -> None:
    shown = str(_reword(body, "words"))
    assert "secret" not in shown
    assert "words" in shown


def test_ids_that_hold_a_provider_are_replaced() -> None:
    plain = base64.b64encode(b"litellm:custom_llm_provider:openai;model_id:1;response_id:x")
    body = b'{"id": "resp_' + plain + b'", "other": "resp_abc"}'
    shown = opaque_ids(body)
    assert plain not in shown
    assert shown.endswith(b'", "other": "resp_abc"}')
    assert len(shown) == len(body)
    assert shown == opaque_ids(body)


def test_the_highest_price_a_key_can_reach_is_held_back() -> None:
    everywhere = ("a", "b", "c", None)
    assert PLAN.highest(auto(), "gpt-5", everywhere) == 1.5 * 2
    assert PLAN.highest(auto(), "gpt-5", ("a",)) == 0.5 * 2
    assert PLAN.highest(asked("cheap"), "claude-opus", everywhere) == pytest.approx(0.5 * 1.2)
    assert PLAN.highest(asked("vip", "cheap"), "gpt-5", everywhere) == 0.5 * 2
    assert PLAN.highest(asked("vip", "cheap", user="friend"), "gpt-5", everywhere) == 3 * 2


@pytest.mark.parametrize(
    ("model", "tag"),
    [("GPT-5", "gpt"), ("o3-mini", "gpt"), ("openai/o3", "gpt"), ("max-pro3", ""), ("claude-gpt", "claude"), ("x", "")],
)
def test_a_model_has_the_first_tag_that_covers_it(model: str, tag: str) -> None:
    assert PLAN.kind_of(model) == tag


def test_groups_get_their_tags_from_their_models() -> None:
    assert PLAN.kinds(PLAN.groups["cheap"]) == ("claude", "gpt", "")
    assert PLAN.kinds(PLAN.groups["qwen"]) == ("",)
    assert PLAN.sources(PLAN.groups["cheap"], "gpt") == {"a", "b"}


def test_markups_by_provider_become_markups_by_tag() -> None:
    def model(name: str, provider: str) -> dict[str, object]:
        return {"name": name, "provider": provider}

    plan = Plan(tags=(Tag("Claude", ("claude",)), Tag("GPT", ("gpt",)), Tag("Qwen", ("qwen",))))
    models = (model("claude-opus", "anthropic"), model("gpt-5", "openai"), model("llama", "groq"))
    margins = {"global": 0.1, "anthropic": {"percentage": 0.3, "fixed_amount": 0.01}, "openai": 0.1, "dashscope": 0.5}
    same = converted(plan, margins, models)
    assert same.changes == ()
    assert same.other == Markup(1.1)
    assert [tag.markup for tag in same.tags] == [Markup(1.3, 0.01), None, Markup(1.5)]

    mixed = converted(plan, margins, (*models, model("claude-opus", "openai"), model("claude-haiku", "openai")))
    assert mixed.tags[0].markup == Markup(1.3, 0.01)
    assert [(change["model"], change["before"]["percentage"]) for change in mixed.changes] == [
        ("claude-opus", 0.1),
        ("claude-haiku", 0.1),
    ]


def test_each_group_shows_the_highest_price_of_its_channels() -> None:
    def entry(channel: str | None, price: float, **rest: object) -> dict[str, object]:
        plain = {"name": "m", "channel": channel, "blocked": False, "off_peak": None}
        plain["markup"] = {"factor": 1.0, "fee": 0.0}
        return {**plain, "input": price, "output": price, **rest}

    configured = (
        entry("a", 1),
        entry("b", 2, markup={"factor": 2.0, "fee": 0.5}),
        entry("c", 9, blocked=True),
        entry("closed", 9),
        entry(None, 3),
    )
    (model,) = offered_models(({"model_group": "m"}, {"model_group": "unserved"}), configured, PLAN, "u")
    offers = {offer["group"]: (offer["input"], offer["fee"]) for offer in model["offers"]}
    assert offers == {"cheap": (2, 0.25), "stable": (6, 0.75), None: (3, 0)}
    assert all(offer["off_peak"] is None for offer in model["offers"])

    # A group is cheaper only while all of its channels are.
    both = (
        entry("a", 1, off_peak={"input": 0.5, "output": 0.5, "hours": (1, 2)}),
        entry("b", 2, off_peak={"input": 1, "output": 2, "hours": (2, 3)}),
    )
    (model,) = offered_models(({"model_group": "m"},), both, PLAN, "u")
    assert {offer["group"]: offer["off_peak"] for offer in model["offers"]} == {
        "cheap": {"input": 0.5, "output": 1, "hours": [2]},
        "stable": {"input": 1.5, "output": 3, "hours": [2, 3]},
    }


def test_cheaper_hours_are_those_litellm_bills_by() -> None:
    lower = {
        "input_cost_per_token": 1e-6,
        "hours_utc": ["22:00-02:00"],
        "windows": [{"hours_utc": "00:00-00:00", "weekdays": [7]}],
    }
    info = {"input_cost_per_token": 2e-6, "output_cost_per_token": 4e-6, "off_peak_pricing": lower}
    found = configured_model({"model_name": "m", "model_info": info})["off_peak"]
    assert (found["input"], found["output"]) == (1e-6, 4e-6)
    assert set(found["hours"]) == {d * 24 + h for d in range(7) for h in (0, 1, 22, 23)} | {
        6 * 24 + h for h in range(24)
    }
    own = {**info, "pricing_overrides": {"input_cost_per_token": 2e-6}}
    assert configured_model({"model_name": "m", "model_info": own})["off_peak"] is None


@pytest.mark.parametrize(
    ("method", "path", "headers", "expected"),
    [
        ("POST", "/v1/models/a/b:generateContent", [], "/v1beta/models/a/b:generateContent"),
        ("POST", "/v1beta/models/a:countTokens", [], "/v1beta/models/a:countTokens"),
        ("POST", "/v1/models/a:embedContent", [], "/v1/models/a:embedContent"),
        ("GET", "/v1/models", [(b"x-goog-api-key", b"k")], "/v1beta/models"),
        ("GET", "/v1/models", [(b"authorization", b"Bearer k")], "/v1/models"),
        ("GET", "/v1/models", [], "/v1/models"),
    ],
)
def test_only_googles_requests_move_to_v1beta(
    method: str, path: str, headers: list[tuple[bytes, bytes]], expected: str
) -> None:
    scope = {"method": method, "path": path, "raw_path": path.encode(), "query_string": b"", "headers": headers}
    moved = as_litellm_expects(scope)
    assert (moved["path"], moved["raw_path"]) == (expected, expected.encode())
