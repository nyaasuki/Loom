from loom_server.official import match

TABLE = {
    "claude-sonnet-4-5": {"litellm_provider": "anthropic"},
    "gemini-2.5-pro": {"litellm_provider": "vertex_ai-language-models"},
    "gemini/gemini-2.5-pro": {"litellm_provider": "gemini"},
    "deepseek-chat": {"litellm_provider": "deepseek"},
    "deepseek/deepseek-chat": {"litellm_provider": "deepseek"},
    "dashscope/deepseek-v4": {"litellm_provider": "dashscope"},
    "minimax/MiniMax-M2": {"litellm_provider": "minimax"},
    "zai/glm-4.6": {"litellm_provider": "zai"},
}


def row(target: str) -> str | None:
    return match([target], TABLE).get(target)


def test_names_are_matched_with_their_maker() -> None:
    assert row("gemini-2.5-pro") == "gemini/gemini-2.5-pro"
    assert row("deepseek-chat") == "deepseek/deepseek-chat"
    assert row("minimax-m2") == "minimax/MiniMax-M2"
    assert row("z-ai/glm-4.6") == "zai/glm-4.6"


def test_claude_is_written_in_several_ways() -> None:
    for name in ("claude-sonnet-4-5", "anthropic/claude-sonnet-4.5", "claude-sonnet-4-5-thinking"):
        assert row(name) == "claude-sonnet-4-5"


def test_a_price_is_never_guessed() -> None:
    for name in (
        "deepseek-v4",  # Only another host has it.
        "groq/deepseek-chat",  # Comes from another host.
        "deepseek-chat:free",
        "gemini-2.5-pro-search",
        "claude-sonnet-4-6",
        "my-claude-sonnet-4-5",
    ):
        assert row(name) is None
