"""
Carbon's Python kernel: runs note cells in one persistent namespace.

Protocol: one JSON object per line.
  in  (stdin):  {"id": "...", "code": "..."}
  out (stdout): {"type": "ready", "version": "3.12.1"}
                {"type": "stream", "id": ..., "name": "stdout" | "stderr", "text": ...}
                {"type": "done", "id": ..., "ok": bool, "count": n, "outputs": [...]}
Outputs, in order: {"kind": "text", "text"}, {"kind": "error", "text"},
{"kind": "result", "text"}, {"kind": "svg", "data"}, {"kind": "png", "data" (base64)}.

The protocol uses a private copy of the original stdout; file descriptor 1 is
pointed at stderr so output from C extensions or subprocesses cannot corrupt it.
"""

import ast
import base64
import io
import json
import linecache
import os
import sys
import traceback

os.environ.setdefault("MPLBACKEND", "Agg")

_proto = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
os.dup2(2, 1)


def _send(msg):
    _proto.write(json.dumps(msg) + "\n")
    _proto.flush()


class _Run:
    """Collects one cell's outputs, merging consecutive text from the same stream."""

    def __init__(self, rid):
        self.id = rid
        self.outputs = []

    def text(self, kind, text):
        if not text:
            return
        last = self.outputs[-1] if self.outputs else None
        if last and last["kind"] == kind:
            last["text"] += text
        else:
            self.outputs.append({"kind": kind, "text": text})

    def add(self, out):
        self.outputs.append(out)


_run = None


class _Stream(io.TextIOBase):
    def __init__(self, name):
        self.name = name

    def writable(self):
        return True

    def write(self, s):
        if not isinstance(s, str):
            s = str(s)
        if _run is not None and s:
            _run.text("text", s)
            _send({"type": "stream", "id": _run.id, "name": self.name, "text": s})
        return len(s)

    def flush(self):
        pass


def _figure_svg(fig):
    buf = io.StringIO()
    fig.savefig(buf, format="svg", bbox_inches="tight", facecolor="white")
    return buf.getvalue()


def display(*objs):
    """Show rich output under the cell (SVG, PNG, matplotlib figures, or repr)."""
    for obj in objs:
        _display(obj, "text")


def _display(obj, plain_kind):
    if _run is None:
        return
    try:
        from matplotlib.figure import Figure  # noqa: PLC0415

        if isinstance(obj, Figure):
            _run.add({"kind": "svg", "data": _figure_svg(obj)})
            return
    except ImportError:
        pass
    svg = getattr(obj, "_repr_svg_", None)
    if callable(svg):
        data = svg()
        if data:
            _run.add({"kind": "svg", "data": data})
            return
    png = getattr(obj, "_repr_png_", None)
    if callable(png):
        data = png()
        if data:
            _run.add({"kind": "png", "data": base64.b64encode(data).decode("ascii")})
            return
    text = repr(obj)
    if not text.endswith("\n"):
        text += "\n"
    _run.text(plain_kind, text)


def _flush_figures():
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    for num in plt.get_fignums():
        _run.add({"kind": "svg", "data": _figure_svg(plt.figure(num))})
    plt.close("all")


namespace = {"__name__": "__main__", "__builtins__": __builtins__, "display": display}
_count = 0


def _execute(code):
    global _count
    _count += 1
    filename = f"<cell {_count}>"
    linecache.cache[filename] = (len(code), None, code.splitlines(True), filename)
    tree = ast.parse(code, filename, "exec")
    last = None
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last = ast.Expression(tree.body.pop().value)
    exec(compile(tree, filename, "exec"), namespace)
    if last is not None:
        value = eval(compile(last, filename, "eval"), namespace)
        if value is not None:
            namespace["_"] = value
            _display(value, "result")


def _format_error(e):
    tb = traceback.TracebackException.from_exception(e)
    # Hide the kernel's own frames; keep the user's cell and library frames.
    tb.stack = traceback.StackSummary.from_list(
        [f for f in tb.stack if f.filename != __file__]
    )
    return "".join(tb.format())


def _handle(msg):
    global _run
    _run = _Run(msg.get("id"))
    ok = True
    try:
        try:
            _execute(msg.get("code", ""))
        finally:
            sys.stdout.flush()
            try:
                _flush_figures()
            except Exception as fe:  # noqa: BLE001
                _run.text("error", f"Could not render figure: {fe}\n")
    except KeyboardInterrupt:
        ok = False
        _run.text("error", "KeyboardInterrupt\n")
    except SystemExit:
        ok = False
        _run.text("error", "SystemExit is ignored in cells\n")
    except BaseException as e:  # noqa: BLE001
        ok = False
        _run.text("error", _format_error(e))
    run, _run = _run, None
    _send({"type": "done", "id": run.id, "ok": ok, "count": _count, "outputs": run.outputs})


def main():
    global _run
    sys.stdout = _Stream("stdout")
    sys.stderr = _Stream("stderr")
    _send({"type": "ready", "version": sys.version.split()[0]})
    stdin = sys.stdin
    while True:
        try:
            line = stdin.readline()
        except KeyboardInterrupt:
            continue  # interrupted while idle
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        try:
            _handle(msg)
        except KeyboardInterrupt:
            _run = None
            _send({"type": "done", "id": msg.get("id"), "ok": False, "count": _count,
                   "outputs": [{"kind": "error", "text": "KeyboardInterrupt\n"}]})


if __name__ == "__main__":
    main()
