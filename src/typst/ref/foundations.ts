/** Foundations: scripting functions and value types (typst.app/docs/reference/foundations). */
import type { RefEntry } from './types.ts';

const F = 'reference/foundations/';
const S = 'Scripting';
const T = 'Types';

const functions: RefEntry[] = [
  {
    name: 'calc', kind: 'function', category: S, sig: 'calc.round(x, digits)  calc.max(..)  calc.pow(b, e)  calc.sqrt(x)  calc.pi',
    desc: 'The math module for code.',
    methods: [
      'abs(x)  pow(base, exp)  exp(x)  sqrt(x)  root(x, n)  norm(p: 2.0, ..values)',
      'sin cos tan asin acos atan atan2(x, y)  sinh cosh tanh — angles or radians',
      'log(x, base: 10.0)  ln(x)',
      'fact(n)  perm(n, k)  binom(n, k)  gcd(a, b)  lcm(a, b)',
      'floor(x)  ceil(x)  trunc(x)  fract(x)  round(x, digits: 0)  clamp(x, min, max)',
      'min(..)  max(..)  even(n)  odd(n)  rem(a, b)  quo(a, b)  div-euclid(a, b)  rem-euclid(a, b)',
      'Constants: pi  tau  e  inf  nan',
    ],
    example: '#calc.round(calc.pi, digits: 3), #calc.max(1, 5, 3), #calc.pow(2, 10), #calc.sqrt(2), #calc.binom(5, 2), #calc.rem(17, 5), #calc.sin(30deg)',
    tags: 'math arithmetic round sqrt power max min trigonometry calculate number', see: ['Operators', 'int / float / decimal'], doc: F + 'calc/',
  },
  {
    name: 'type / repr', kind: 'function', category: S, sig: 'type(value)  /  repr(value)',
    desc: '`type` returns a value\'s type (compare with `str`, `int`, `array`, `content`…). `repr` shows the code representation of any value — great for debugging.',
    example: '#type(12), #type("a"), #(type(1.5) == float), #repr((a: 1, b: [x])), #repr(heading[Hi])',
    tags: 'typeof debug inspect print representation', doc: F + 'type/',
  },
  {
    name: 'assert / panic', kind: 'function', category: S, sig: 'assert(cond, message)  assert.eq(a, b)  assert.ne(a, b)  panic(..values)',
    desc: 'Stop compilation with an error when something is wrong — useful in templates and functions to validate arguments.',
    example: '#let ratio(a, b) = {\n  assert(b != 0, message: "b must not be zero")\n  a / b\n}\n#ratio(6, 3)\n#assert.eq(1 + 1, 2)',
    tags: 'error check validate test throw raise', doc: F + 'assert/',
  },
  {
    name: 'eval', kind: 'function', category: S, sig: 'eval(source, mode: "code", scope: (:))',
    desc: 'Evaluate a string as Typst code, markup (`mode: "markup"`) or math (`mode: "math"`). `scope` passes variables in.',
    example: '#eval("1 + 2 * 3"), #eval("*bold* and _it_", mode: "markup"), #eval("x^2", mode: "math"), #eval("n * 2", scope: (n: 21))',
    tags: 'evaluate string code dynamic', doc: F + 'eval/',
  },
  {
    name: 'range', kind: 'function', category: S, sig: 'range(end)  /  range(start, end, step: 1)',
    desc: 'An array of integers from `start` (default 0) up to but excluding `end`.',
    example: '#range(5), #range(1, 10, step: 3), #range(5, 0, step: -1)',
    tags: 'loop numbers sequence for', see: ['#for / #while', 'array'], doc: F + 'array/#definitions-range',
  },
  {
    name: 'sys.inputs / sys.version', kind: 'function', category: S, sig: 'sys.inputs  /  sys.version',
    desc: '`sys.version` is the compiler version (Typst 0.14 in Carbon). `sys.inputs` holds `--input key=value` values from the command line (empty in Carbon).',
    example: 'Compiled with Typst #sys.version. Inputs: #repr(sys.inputs)',
    tags: 'version compiler inputs cli', doc: F + 'sys/',
  },
  {
    name: 'Symbols (sym)', kind: 'code', category: S, sig: '#sym.arrow.r  #sym.copyright  #emoji.rocket',
    desc: 'Every math symbol is also available in markup and code through the `sym` module, and emoji through `emoji`. Browse them all in the Symbols tab.',
    example: '#sym.arrow.r #sym.copyright #sym.dagger #sym.checkmark #emoji.rocket #emoji.face.smile',
    tags: 'symbol emoji arrow unicode glyph special character', see: ['Greek & symbols', 'symbol'], doc: 'reference/symbols/sym/',
  },
  {
    name: 'plugin', kind: 'function', category: S, sig: 'plugin("lib.wasm")',
    desc: 'Load a WebAssembly plugin and call its exported functions with bytes. Most people use plugins indirectly through packages (e.g. diagraph, mmdr, tiaoma).',
    example: '// #let p = plugin("hello.wasm")\n// #str(p.hello())\nPlugins are WebAssembly modules; packages bundle them for you.',
    tags: 'wasm webassembly extension native', see: ['Using packages'], doc: F + 'plugin/',
  },
];

const types: RefEntry[] = [
  {
    name: 'str', kind: 'type', category: T, sig: '"text"  /  str(value, base: 10)',
    desc: 'Strings of Unicode text. `str(x)` converts numbers, labels, symbols and bytes. Indices are byte offsets; use `.clusters()` for characters.',
    methods: [
      'len()  first()  last()  at(i, default: ..)  slice(start, end, count: ..)',
      'clusters()  codepoints()  to-unicode()  str.from-unicode(n)',
      'contains(pat)  starts-with(pat)  ends-with(pat)  find(pat)  position(pat)',
      'match(pat)  matches(pat) — with regex: captures, start, end',
      'replace(pat, replacement, count: ..) — replacement can be a function of the match',
      'split(pat)  trim(pat, at: start | end, repeat: true)  rev()  normalize(form: "nfc")',
      'upper(s) / lower(s) — global functions',
    ],
    example: '#let s = "Hello, Typst"\n#s.len(), #s.slice(7), #s.split(", "), #s.replace("l", "L"), #s.contains("Typ"), #s.rev(), #str(42) + "!"',
    tags: 'string text chars substring replace split trim', see: ['regex', 'String literals'], doc: F + 'str/',
  },
  {
    name: 'array', kind: 'type', category: T, sig: '(1, 2, 3)  /  (single,)  /  ()',
    desc: 'Ordered lists of values. A one-element array needs a trailing comma. Indices start at 0; negative indices count from the end.',
    methods: [
      'len()  first()  last()  at(i, default: ..)  slice(start, end)  contains(v)  find(fn)  position(fn)',
      'push(v)  pop()  insert(i, v)  remove(i) — mutate a variable',
      'map(fn)  filter(fn)  fold(init, fn)  reduce(fn)  sum()  product()  any(fn)  all(fn)',
      'enumerate(start: 0)  zip(..others)  flatten()  rev()  join(sep, last: ..)  intersperse(sep)',
      'sorted(key: fn, by: fn)  dedup(key: fn)  split(v)  chunks(n)  windows(n)  to-dict()',
      'array.range(..) — same as range',
    ],
    example: '#let xs = (3, 1, 2)\n#xs.sorted(), #xs.map(x => x * 10), #xs.filter(calc.odd), #xs.sum(), #xs.rev().map(str).join(", ", last: " and "),\n#xs.enumerate().map(((i, x)) => [#i:#x]).join(" ")',
    tags: 'list tuple map filter sort join methods iterate', see: ['dictionary', '#for / #while', 'Spreading ..'], doc: F + 'array/',
  },
  {
    name: 'dictionary', kind: 'type', category: T, sig: '(key: value, "other key": 2)  /  (:)',
    desc: 'Key–value maps with string keys, kept in insertion order. Access with `.key` or `.at("key")`. An empty dictionary is `(:)`.',
    methods: ['len()  at(key, default: ..)  keys()  values()  pairs()', 'insert(key, v)  remove(key)', '"key" in dict — membership', 'd1 + d2 — merge (right wins)'],
    example: '#let d = (name: "Ada", year: 1815)\n#d.name, #d.at("year"), #d.keys(), #("name" in d), #d.at("x", default: "none")\n#for (k, v) in d [#k → #v; ]',
    tags: 'map dict object hash keys values record', see: ['array'], doc: F + 'dictionary/',
  },
  {
    name: 'int / float / decimal', kind: 'type', category: T, sig: '42  0xff  0b101  3.14  1e-3  decimal("0.1")',
    desc: 'Integers (64-bit, hex/octal/binary literals), floating point numbers, and exact decimals for money-like arithmetic. Convert with `int(x)`, `float(x)`, `decimal(x)`.',
    methods: ['int: signum()  bit-and / bit-or / bit-xor / bit-not / bit-lshift / bit-rshift  to-bytes()', 'float: is-nan()  is-infinite()  signum()', 'int("42")  float("3.5")  float(50%) → 0.5'],
    example: '#(int("42") + 1), #(float("2.5") * 2), #(0xff), #(7 / 2), #calc.quo(7, 2),\n#(decimal("0.1") + decimal("0.2")) vs #(0.1 + 0.2)',
    tags: 'number integer float decimal convert parse hex binary', see: ['calc'], doc: F + 'int/',
  },
  {
    name: 'bool', kind: 'type', category: T, sig: 'true  /  false',
    desc: 'Booleans from comparisons and `and`, `or`, `not`.',
    example: '#(1 < 2 and not false), #(true or false), #type(true)',
    tags: 'boolean true false logic', see: ['Operators'], doc: F + 'bool/',
  },
  {
    name: 'content', kind: 'type', category: T, sig: '[markup]  /  heading[..]',
    desc: 'The document tree. Every piece of markup is content made of elements; inspect it in show rules and functions.',
    methods: ['func() — the element function (heading, text, …)', 'fields() — all fields as a dictionary', 'has(field)  at(field, default: ..)', 'it.body / it.text / it.children — common fields', 'location() — where it ended up (needs a label/context)'],
    example: '#let c = [= Title]\n#c.func(), #c.fields().keys(), #c.body\n#let words(it) = if it.has("text") { it.text.split().len() } else { 0 }\n#words([three little words])',
    tags: 'element tree markup fields func ast', see: ['#show', 'type / repr'], doc: F + 'content/',
  },
  {
    name: 'function', kind: 'type', category: T, sig: 'f.with(..args)  /  elem.where(..fields)',
    desc: 'Functions are values: pass them around, store them, return them. `.with` pre-applies arguments; `.where` builds a selector for elements with given fields.',
    methods: ['with(..args) — partial application', 'where(..fields) — selector, e.g. heading.where(level: 1)'],
    example: '#let big = text.with(size: 18pt, weight: "bold")\n#big[Large]\n#show heading.where(level: 1): set text(fill: teal)\n= Teal',
    tags: 'function partial curry with where callback', see: ['Functions & closures', 'selector'], doc: F + 'function/',
  },
  {
    name: 'arguments', kind: 'type', category: T, sig: '(..args) => args.pos() / args.named()',
    desc: 'The value captured by an argument sink `..args`: positional and named arguments together. Spread it into another call with `..args`.',
    methods: ['pos() — positional arguments as an array', 'named() — named arguments as a dictionary', 'at(key or index, default: ..)'],
    example: '#let show-args(..args) = [pos: #repr(args.pos()), named: #repr(args.named())]\n#show-args(1, 2, color: red)',
    tags: 'varargs kwargs sink rest parameters', see: ['Spreading ..'], doc: F + 'arguments/',
  },
  {
    name: 'label', kind: 'type', category: T, sig: '<name>  /  label("name")',
    desc: 'Labels identify elements for references, show rules (`#show <name>: ..`), queries and links. `label("..")` builds one from a string.',
    example: '#show <special>: set text(fill: red)\n[Red text] <special> and [normal]. #let l = label("dyn")\n= Heading #l\n#repr(l)',
    tags: 'anchor id identifier reference', see: ['<label> and @ref'], doc: F + 'label/',
  },
  {
    name: 'selector', kind: 'type', category: T, sig: 'heading  heading.where(level: 1)  <label>  "text"  regex(..)  selector.or(..)',
    desc: 'Selects elements for show rules and queries. Built from element functions, `.where`, labels, strings and regexes, and combined.',
    methods: ['selector.or(a, b)  selector.and(a, b)', 'selector(x).before(loc) / .after(loc)'],
    example: '#show selector.or(heading.where(level: 1), heading.where(level: 2)): set text(fill: purple)\n= Purple\n== Also purple\n=== Not',
    tags: 'select filter show where query css', see: ['#show', '#query'], doc: F + 'selector/',
  },
  {
    name: 'regex', kind: 'type', category: T, sig: 'regex("pattern")',
    desc: 'Regular expressions for show rules and string methods (Rust regex syntax). Escape backslashes in the string: `regex("\\\\d+")`.',
    example: '#show regex("\\\\d+"): set text(fill: blue)\nCall 555 0123 now. #"a1b22c333".matches(regex("\\\\d+")).map(m => m.text)',
    tags: 'regular expression pattern match replace', see: ['str', '#show'], doc: F + 'regex/',
  },
  {
    name: 'datetime / duration', kind: 'type', category: T, sig: 'datetime.today()  datetime(year, month, day, hour, minute, second)  duration(days: 1)',
    desc: 'Dates and times. `.display(pattern)` formats with components like `[year]`, `[month repr:long]`, `[day padding:none]`, `[weekday]`, `[hour]:[minute]`. Subtracting dates gives a `duration`.',
    methods: ['display(pattern)  year()  month()  day()  weekday()  ordinal()  hour()  minute()  second()', 'datetime.today(offset: auto)', 'duration: seconds() minutes() hours() days() weeks()', 'date + duration(days: 7)'],
    example: '#let d = datetime(year: 2025, month: 3, day: 14)\n#d.display("[month repr:long] [day padding:none], [year]"), #d.display("[weekday]"),\n#(d + duration(weeks: 1)).display(), #(datetime(year: 2025, month: 12, day: 25) - d).days() days to go',
    tags: 'date time today format calendar day month year now', doc: F + 'datetime/',
  },
  {
    name: 'symbol', kind: 'type', category: T, sig: 'symbol("★", ("filled", "★"), ("stroked", "☆"))',
    desc: 'Symbols with variants (like `arrow.r.double`). Build your own symbol with modifiers.',
    example: '#let star = symbol("★", ("stroked", "☆"))\n#star #star.stroked $star.stroked$ #str(sym.arrow.r)',
    tags: 'glyph unicode custom symbol modifiers', see: ['Symbols (sym)'], doc: F + 'symbol/',
  },
  {
    name: 'bytes / version / module', kind: 'type', category: T, sig: 'bytes("text")  version(1, 2)  import "x.typ" as m',
    desc: '`bytes` holds binary data (from `read(.., encoding: none)`, for images and plugins). `version` compares version numbers. Modules hold the definitions of a file or package.',
    example: '#bytes("hé").len() bytes, #(version(0, 14) <= sys.version), #calc.pi via module #type(calc)',
    tags: 'binary data version module namespace', doc: F + 'bytes/',
  },
];

export const foundations: RefEntry[] = [...functions, ...types];
