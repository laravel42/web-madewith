"""quality.stages.texts: mechanical repairs."""
import _setup  # noqa: F401
from quality.stages.texts import repair


def test_relative_links_point_at_github():
    out, _ = repair("See [setup](docs/setup.md) and ![logo](./img/logo.svg).", "https://github.com/a/b")
    assert out == "See [setup](https://github.com/a/b/blob/HEAD/docs/setup.md) and ![logo](https://github.com/a/b/raw/HEAD/img/logo.svg)."


def test_localhost_links_become_text_and_fences_close():
    assert repair("Open [the docs](http://localhost:5000/docs).", "https://github.com/a/b")[0] == "Open the docs."
    assert repair("```bash\nnpm start\n", "")[0] == "```bash\nnpm start\n```"
    text = "Supports code fences (`` ``` ``) and tables."  # uiwjs/react-md-editor: not a fence
    assert repair(text, "https://github.com/a/b") == (text, [])
