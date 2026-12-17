"""
Protocol tests for carbon_kernel.py: start the real script and speak JSON lines
to it, like src-tauri/src/kernel.rs does. Standard library only.

    python3 -m unittest discover -s src-tauri/kernel/tests -v
"""

import json
import os
import signal
import subprocess
import sys
import threading
import time
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "carbon_kernel.py"


def has_module(name):
    import importlib.util

    return importlib.util.find_spec(name) is not None


class Kernel:
    def __init__(self):
        self.proc = subprocess.Popen(
            [sys.executable, "-u", str(SCRIPT)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        self.ready = self.recv()
        self.seq = 0

    def send(self, msg):
        self.proc.stdin.write(json.dumps(msg) + "\n")
        self.proc.stdin.flush()

    def recv(self, timeout=20):
        result = {}

        def read():
            result["line"] = self.proc.stdout.readline()

        t = threading.Thread(target=read, daemon=True)
        t.start()
        t.join(timeout)
        if t.is_alive():
            raise TimeoutError("kernel did not answer")
        if not result["line"]:
            raise EOFError("kernel exited: " + self.proc.stderr.read())
        return json.loads(result["line"])

    def run(self, code, on_message=None, timeout=20):
        """Execute a cell; returns (done, other messages seen before it)."""
        self.seq += 1
        rid = f"r{self.seq}"
        self.send({"id": rid, "code": code})
        seen = []
        while True:
            msg = self.recv(timeout)
            if msg["type"] == "done" and msg["id"] == rid:
                return msg, seen
            seen.append(msg)
            if on_message:
                on_message(msg)

    def close(self):
        self.proc.stdin.close()
        self.proc.wait(timeout=10)
        self.proc.stdout.close()
        self.proc.stderr.close()


class KernelTest(unittest.TestCase):
    # Text outputs (results, reprs) always end with a newline.

    def setUp(self):
        self.k = Kernel()

    def tearDown(self):
        self.k.close()

    def test_ready_reports_version(self):
        self.assertEqual(self.k.ready["type"], "ready")
        self.assertEqual(self.k.ready["version"], sys.version.split()[0])

    def test_print_streams_and_is_collected(self):
        done, seen = self.k.run('print("a")\nprint("b")')
        self.assertTrue(done["ok"])
        self.assertEqual(done["count"], 1)
        self.assertEqual(done["outputs"], [{"kind": "text", "text": "a\nb\n"}])  # merged
        streams = [m for m in seen if m["type"] == "stream"]
        self.assertEqual("".join(m["text"] for m in streams), "a\nb\n")
        self.assertTrue(all(m["id"] == "r1" and m["name"] == "stdout" for m in streams))

    def test_last_expression_is_the_result_unless_semicolon(self):
        done, _ = self.k.run("x = 21\nx * 2")
        self.assertEqual(done["outputs"], [{"kind": "result", "text": "42\n"}])
        done, _ = self.k.run("x * 2;")
        self.assertEqual(done["outputs"], [])
        done, _ = self.k.run("None")
        self.assertEqual(done["outputs"], [])

    def test_state_persists_and_count_increments(self):
        self.k.run("import math\ny = math.pi")
        done, _ = self.k.run("round(y, 2)")
        self.assertEqual(done["outputs"][0]["text"], "3.14\n")
        self.assertEqual(done["count"], 2)

    def test_errors_have_tracebacks_without_kernel_frames(self):
        done, _ = self.k.run("def f():\n    raise ValueError('bad')\nf()")
        self.assertFalse(done["ok"])
        err = done["outputs"][-1]
        self.assertEqual(err["kind"], "error")
        self.assertIn("ValueError: bad", err["text"])
        self.assertIn("<cell 1>", err["text"])
        self.assertNotIn("carbon_kernel.py", err["text"])

    def test_syntax_error(self):
        done, _ = self.k.run("def (:")
        self.assertFalse(done["ok"])
        self.assertIn("SyntaxError", done["outputs"][-1]["text"])

    def test_stderr_and_order(self):
        done, _ = self.k.run('import sys\nprint("out")\nprint("err", file=sys.stderr)\n1 + 1')
        kinds = [o["kind"] for o in done["outputs"]]
        self.assertEqual(kinds[-1], "result")
        self.assertIn("err\n", "".join(o.get("text", "") for o in done["outputs"]))

    def test_long_output_is_collected_in_order(self):
        # Quadratic collecting made this take several seconds.
        n = 100_000
        code = f"import sys\nfor i in range({n}): print(i)\nprint('e', file=sys.stderr)\ndisplay(1)\n'end'"
        streamed = []
        done, _ = self.k.run(code, lambda m: streamed.append(m["text"]), timeout=60)
        text = "".join(f"{i}\n" for i in range(n)) + "e\n"
        self.assertEqual("".join(streamed), text)
        self.assertEqual(done["outputs"], [{"kind": "text", "text": text + "1\n"}, {"kind": "result", "text": "'end'\n"}])

    def test_system_exit_is_ignored(self):
        done, _ = self.k.run("raise SystemExit(3)")
        self.assertFalse(done["ok"])
        self.assertIn("SystemExit is ignored", done["outputs"][-1]["text"])
        done, _ = self.k.run("1")
        self.assertTrue(done["ok"])  # kernel still alive

    def test_input_round_trip(self):
        def answer(msg):
            if msg["type"] == "input":
                self.assertEqual(msg["prompt"], "Name? ")
                self.assertFalse(msg["password"])
                self.k.send({"type": "input_reply", "value": "Ada"})

        done, _ = self.k.run('name = input("Name? ")\nprint("hi", name)', answer)
        self.assertTrue(done["ok"])
        self.assertEqual(done["outputs"][0]["text"], "Name? Ada\nhi Ada\n")

    def test_getpass_hides_the_answer(self):
        def answer(msg):
            if msg["type"] == "input":
                self.assertTrue(msg["password"])
                self.k.send({"type": "input_reply", "value": "s3cret"})

        done, _ = self.k.run("import getpass\np = getpass.getpass('PW: ')\nlen(p)", answer)
        self.assertNotIn("s3cret", json.dumps(done))
        self.assertEqual(done["outputs"][-1]["text"], "6\n")

    def test_input_eof(self):
        def answer(msg):
            if msg["type"] == "input":
                self.k.send({"type": "input_reply", "eof": True})

        done, _ = self.k.run("input()", answer)
        self.assertFalse(done["ok"])
        self.assertIn("EOFError", done["outputs"][-1]["text"])

    def test_sys_stdin_reads_via_input(self):
        def answer(msg):
            if msg["type"] == "input":
                self.k.send({"type": "input_reply", "value": "line"})

        done, _ = self.k.run("import sys\nsys.stdin.readline()", answer)
        self.assertEqual(done["outputs"][-1]["text"], "'line\\n'\n")

    @unittest.skipIf(os.name == "nt", "SIGINT delivery differs on Windows")
    def test_interrupt(self):
        self.k.seq += 1
        self.k.send({"id": "long", "code": "import time\nwhile True: time.sleep(0.05)"})
        time.sleep(0.5)
        self.k.proc.send_signal(signal.SIGINT)
        while True:
            msg = self.k.recv()
            if msg["type"] == "done":
                break
        self.assertFalse(msg["ok"])
        self.assertIn("KeyboardInterrupt", msg["outputs"][-1]["text"])
        done, _ = self.k.run("'alive'\n")
        self.assertEqual(done["outputs"][0]["text"], "'alive'\n")

    def test_display_rich_reprs(self):
        code = (
            "class S:\n    def _repr_svg_(self): return '<svg width=\"10\"></svg>'\n"
            "class P:\n    def _repr_png_(self): return b'\\x89PNG'\n"
            "display(S())\ndisplay(P())\ndisplay('plain')"
        )
        done, _ = self.k.run(code)
        kinds = [o["kind"] for o in done["outputs"]]
        self.assertEqual(kinds[:2], ["svg", "png"])
        self.assertIn("plain", json.dumps(done["outputs"][2:]))

    def test_fd_1_writes_do_not_corrupt_the_protocol(self):
        done, _ = self.k.run("import os\nos.write(1, b'raw fd write\\n')\n'ok'")
        self.assertEqual(done["outputs"][-1]["text"], "'ok'\n")

    def test_garbage_lines_are_ignored(self):
        self.k.send("not json")  # json.dumps → a JSON string, not an object
        self.k.proc.stdin.write("{broken\n\n")
        self.k.proc.stdin.flush()
        done, _ = self.k.run("1")
        self.assertTrue(done["ok"])

    @unittest.skipUnless(has_module("matplotlib"), "matplotlib not installed")
    def test_matplotlib_inline(self):
        # The first import on a fresh machine builds matplotlib's font cache,
        # which takes over 20 s on a slow CI runner.
        done, _ = self.k.run("import matplotlib.pyplot as plt\nplt.plot([1, 2, 3])\nplt.show()", timeout=180)
        self.assertTrue(done["ok"], done)
        svgs = [o for o in done["outputs"] if o["kind"] == "svg"]
        self.assertEqual(len(svgs), 1)
        self.assertIn("<svg", svgs[0]["data"])
        # Figures not shown explicitly are flushed at the end of the cell.
        done, _ = self.k.run("plt.figure()\nplt.plot([3, 2])")
        self.assertEqual(sum(o["kind"] == "svg" for o in done["outputs"]), 1)


if __name__ == "__main__":
    unittest.main()
