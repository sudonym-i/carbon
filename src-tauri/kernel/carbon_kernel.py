"""
Carbon's Python kernel: runs note cells in one persistent namespace.

Protocol: one JSON object per line.
  in  (stdin):  {"id": "...", "code": "..."}
                {"type": "input_reply", "value": "...", "eof": false}
  out (stdout): {"type": "ready", "version": "3.12.1"}
                {"type": "stream", "id": ..., "name": "stdout" | "stderr", "text": ...}
                {"type": "input", "id": ..., "prompt": "...", "password": bool}
                {"type": "done", "id": ..., "ok": bool, "count": n, "outputs": [...]}
`input()`, `getpass()` and `sys.stdin` ask the note for a line ("input"); the
reply comes back on stdin. Matplotlib uses an inline backend: `plt.show()` and
`fig.show()` put the figure under the cell, like Jupyter.
Outputs, in order: {"kind": "text", "text"}, {"kind": "error", "text"},
{"kind": "result", "text"}, {"kind": "svg", "data"}, {"kind": "png", "data" (base64)}.

The protocol uses a private copy of the original stdout; file descriptor 1 is
pointed at stderr so output from C extensions or subprocesses cannot corrupt it.
"""

import ast
import base64
import builtins
import collections
import getpass
import importlib.abc
import importlib.util
import io
import json
import linecache
import os
import signal
import sys
import traceback

os.environ["MPLBACKEND"] = "module://carbon_inline"

_proto = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
os.dup2(2, 1)
_proto_in = sys.stdin
# Protocol lines read while waiting for an input reply, handled afterwards.
_backlog = collections.deque()


def _send(msg):
    _proto.write(json.dumps(msg) + "\n")
    _proto.flush()


class _Run:
    """Collects one cell's outputs, merging consecutive text from the same stream."""

    def __init__(self, rid):
        self.id = rid
        # Text is kept as the pieces it was written in: adding each one to a
        # growing string would copy everything printed so far, every time.
        self._outputs = []

    def text(self, kind, text):
        if not text:
            return
        last = self._outputs[-1] if self._outputs else None
        if last and last["kind"] == kind:
            last["text"].append(text)
        else:
            self._outputs.append({"kind": kind, "text": [text]})

    def add(self, out):
        self._outputs.append(out)

    def outputs(self):
        return [{**o, "text": "".join(o["text"])} if "text" in o else o for o in self._outputs]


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
    # Only if matplotlib is already loaded: a Figure cannot exist otherwise, and
    # importing it here would be slow (and, the first time on a machine, print
    # "building the font cache" into the cell's output).
    mpl_figure = sys.modules.get("matplotlib.figure")
    if mpl_figure is not None and isinstance(obj, mpl_figure.Figure):
        _run.add({"kind": "svg", "data": _figure_svg(obj)})
        return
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


# ---------------------------------------------------------------- matplotlib


class _InlineBackend(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    """Provides `carbon_inline`, an Agg backend whose show() puts figures under
    the cell. Built when matplotlib imports it, so matplotlib loads only if used."""

    NAME = "carbon_inline"

    def find_spec(self, name, path=None, target=None):
        return importlib.util.spec_from_loader(name, self) if name == self.NAME else None

    def create_module(self, spec):
        return None

    def exec_module(self, mod):
        from matplotlib.backend_bases import FigureManagerBase  # noqa: PLC0415
        from matplotlib.backends.backend_agg import FigureCanvasAgg  # noqa: PLC0415

        class FigureManager(FigureManagerBase):
            def show(self):  # fig.show()
                _show_figure(self.canvas.figure)

        class FigureCanvas(FigureCanvasAgg):
            manager_class = FigureManager

        def show(*args, **kwargs):  # plt.show()
            _flush_figures()

        mod.FigureCanvas = FigureCanvas
        mod.FigureManager = FigureManager
        mod.show = show


def _show_figure(fig):
    if _run is None:
        return
    _run.add({"kind": "svg", "data": _figure_svg(fig)})
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is not None:
        plt.close(fig)


sys.meta_path.append(_InlineBackend())


def _flush_figures():
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    if _run is None:
        return
    for num in plt.get_fignums():
        _run.add({"kind": "svg", "data": _figure_svg(plt.figure(num))})
    plt.close("all")


# ---------------------------------------------------------------- input


def _read_line():
    """Next protocol line: one set aside earlier, else from stdin."""
    return _backlog.popleft() if _backlog else _proto_in.readline()


def _input(prompt="", password=False):
    if _run is None:
        raise EOFError("No input outside a running cell")
    prompt = str(prompt)
    _send({"type": "input", "id": _run.id, "prompt": prompt, "password": password})
    while True:
        line = _proto_in.readline()
        if not line:
            raise EOFError
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        if msg.get("type") == "input_reply":
            break
        _backlog.append(line)
    if msg.get("eof"):
        raise EOFError
    value = str(msg.get("value", ""))
    echo = prompt + ("" if password else value) + "\n"
    _run.text("text", echo)
    _send({"type": "stream", "id": _run.id, "name": "stdout", "text": echo})
    return value


class _Stdin(io.TextIOBase):
    """sys.stdin for cells: each line is asked for in the note."""

    def readable(self):
        return True

    def readline(self, size=-1):
        try:
            return _input() + "\n"
        except EOFError:
            return ""

    def read(self, size=-1):
        return self.readline()


def _getpass(prompt="Password: ", stream=None):
    return _input(prompt, password=True)


namespace = {"__name__": "__main__", "__builtins__": __builtins__, "display": display}
_count = 0


def _execute(code):
    global _count
    _count += 1
    filename = f"<cell {_count}>"
    linecache.cache[filename] = (len(code), None, code.splitlines(True), filename)
    tree = ast.parse(code, filename, "exec")
    last = None
    # A trailing `;` hides the last value, as in Jupyter.
    quiet = code.rstrip().endswith(";")
    if tree.body and isinstance(tree.body[-1], ast.Expr) and not quiet:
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
    _send({"type": "done", "id": run.id, "ok": ok, "count": _count, "outputs": run.outputs()})


def main():
    global _run
    # Python only turns SIGINT into KeyboardInterrupt if the parent left it at
    # its default; an app launched with SIGINT ignored would make Stop a no-op.
    signal.signal(signal.SIGINT, signal.default_int_handler)
    sys.stdout = _Stream("stdout")
    sys.stderr = _Stream("stderr")
    sys.stdin = _Stdin()
    builtins.input = _input
    getpass.getpass = _getpass
    _send({"type": "ready", "version": sys.version.split()[0]})
    while True:
        try:
            line = _read_line()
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
        if "code" not in msg:
            continue  # a stray input reply
        try:
            _handle(msg)
        except KeyboardInterrupt:
            _run = None
            _send({"type": "done", "id": msg.get("id"), "ok": False, "count": _count,
                   "outputs": [{"kind": "error", "text": "KeyboardInterrupt\n"}]})


if __name__ == "__main__":
    main()
