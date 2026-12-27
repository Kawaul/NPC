export type PythonTokenKind =
  | "kw"
  | "ctrl"
  | "const"
  | "str"
  | "com"
  | "num"
  | "fn"
  | "cls"
  | "mod"
  | "dec"
  | "op"
  | "id"
  | "ws";

export interface PythonToken {
  kind: PythonTokenKind;
  text: string;
}

/** Keywords that declare/import things (VS Code blue). */
const STORAGE = new Set([
  "def",
  "class",
  "import",
  "from",
  "as",
  "global",
  "nonlocal",
  "async",
  "await",
]);

/** Control-flow keywords (VS Code magenta). */
const CONTROL = new Set([
  "if",
  "elif",
  "else",
  "for",
  "while",
  "break",
  "continue",
  "return",
  "yield",
  "pass",
  "try",
  "except",
  "finally",
  "raise",
  "with",
  "assert",
  "del",
  "lambda",
  "match",
  "case",
  "in",
  "is",
  "not",
  "and",
  "or",
]);

const CONSTANTS = new Set(["True", "False", "None"]);

/** Built-in functions (VS Code yellow). */
const BUILTIN_FN = new Set([
  "abs",
  "aiter",
  "all",
  "anext",
  "any",
  "ascii",
  "bin",
  "breakpoint",
  "callable",
  "chr",
  "compile",
  "delattr",
  "dir",
  "divmod",
  "enumerate",
  "eval",
  "exec",
  "filter",
  "format",
  "getattr",
  "globals",
  "hasattr",
  "hash",
  "help",
  "hex",
  "id",
  "input",
  "isinstance",
  "issubclass",
  "iter",
  "len",
  "locals",
  "map",
  "max",
  "min",
  "next",
  "oct",
  "open",
  "ord",
  "pow",
  "print",
  "range",
  "repr",
  "reversed",
  "round",
  "setattr",
  "sorted",
  "sum",
  "super",
  "vars",
  "zip",
]);

/** Built-in types and exceptions (VS Code teal). */
const BUILTIN_CLASS = new Set([
  "ArithmeticError",
  "AssertionError",
  "AttributeError",
  "BaseException",
  "EOFError",
  "Exception",
  "FileNotFoundError",
  "FloatingPointError",
  "ImportError",
  "IndentationError",
  "IndexError",
  "KeyError",
  "KeyboardInterrupt",
  "LookupError",
  "MemoryError",
  "NameError",
  "NotImplementedError",
  "OSError",
  "OverflowError",
  "RecursionError",
  "RuntimeError",
  "StopIteration",
  "SyntaxError",
  "SystemExit",
  "TypeError",
  "UnboundLocalError",
  "UnicodeError",
  "ValueError",
  "ZeroDivisionError",
  "bool",
  "bytearray",
  "bytes",
  "classmethod",
  "complex",
  "dict",
  "float",
  "frozenset",
  "int",
  "list",
  "memoryview",
  "object",
  "property",
  "set",
  "slice",
  "staticmethod",
  "str",
  "tuple",
  "type",
]);

const IDENT = /[A-Za-z_\u00C0-\uFFFF][A-Za-z0-9_\u00C0-\uFFFF]*/y;
const NUMBER =
  /(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[jJ]?)/y;
const STRING_START = /[rRbBuUfF]{0,2}(?:'''|"""|'|")/y;
const DECORATOR = /@[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/y;
const OPERATOR = /[+\-*/%=<>!&|^~:,.;()[\]{}@\\]+/y;
const WHITESPACE = /[ \t\r\n\f\v]+/y;

function matchAt(re: RegExp, src: string, index: number): string | null {
  re.lastIndex = index;
  const m = re.exec(src);
  return m ? m[0] : null;
}

/**
 * Lightweight, synchronous Python tokenizer used only for editor coloring.
 * It never throws and always returns tokens that concatenate back to `src`.
 */
export function tokenizePython(src: string): PythonToken[] {
  const tokens: PythonToken[] = [];
  const len = src.length;
  let i = 0;

  let expectDef: "fn" | "cls" | null = null;
  let moduleMode: "module" | "alias" | null = null;
  let moduleParen = 0;

  const push = (kind: PythonTokenKind, text: string) => {
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind && kind !== "ws") {
      prev.text += text;
    } else {
      tokens.push({ kind, text });
    }
  };

  while (i < len) {
    const ch = src[i]!;

    // Comments
    if (ch === "#") {
      let j = i + 1;
      while (j < len && src[j] !== "\n") j++;
      push("com", src.slice(i, j));
      i = j;
      continue;
    }

    // Strings (with optional r/b/u/f prefixes and triple quotes)
    const strStart = matchAt(STRING_START, src, i);
    if (strStart) {
      const triple = strStart.endsWith('"""') || strStart.endsWith("'''");
      const quote = triple ? strStart.slice(-3) : strStart.slice(-1);
      let j = i + strStart.length;
      if (triple) {
        while (j < len) {
          if (src[j] === "\\") {
            j += 2;
            continue;
          }
          if (src.startsWith(quote, j)) {
            j += 3;
            break;
          }
          j++;
        }
      } else {
        while (j < len) {
          const c = src[j]!;
          if (c === "\\") {
            j += 2;
            continue;
          }
          if (c === quote) {
            j++;
            break;
          }
          if (c === "\n" || c === "\r") break;
          j++;
        }
      }
      const end = Math.min(j, len);
      push("str", src.slice(i, end));
      moduleMode = null;
      i = end;
      continue;
    }

    // Decorators
    if (ch === "@") {
      const dec = matchAt(DECORATOR, src, i);
      if (dec) {
        push("dec", dec);
        i += dec.length;
        continue;
      }
    }

    // Whitespace
    const ws = matchAt(WHITESPACE, src, i);
    if (ws) {
      push("ws", ws);
      i += ws.length;
      if (ws.includes("\n")) {
        if (moduleParen === 0) moduleMode = null;
        expectDef = null;
      }
      continue;
    }

    // Numbers (checked before operators so `.5` is a number)
    if ((ch >= "0" && ch <= "9") || (ch === "." && src[i + 1] >= "0" && src[i + 1] <= "9")) {
      const num = matchAt(NUMBER, src, i);
      if (num) {
        push("num", num);
        moduleMode = null;
        i += num.length;
        continue;
      }
    }

    // Identifiers and keywords
    if (/[A-Za-z_\u00C0-\uFFFF]/.test(ch)) {
      const ident = matchAt(IDENT, src, i) ?? ch;
      const end = i + ident.length;

      if (expectDef) {
        push(expectDef, ident);
        expectDef = null;
        i = end;
        continue;
      }

      if (STORAGE.has(ident)) {
        push("kw", ident);
        if (ident === "def") expectDef = "fn";
        else if (ident === "class") expectDef = "cls";
        else if (ident === "from" || ident === "import") {
          moduleMode = "module";
          moduleParen = 0;
        } else if (ident === "as") {
          moduleMode = "alias";
        }
        i = end;
        continue;
      }

      if (moduleMode === "alias") {
        push("id", ident);
        moduleMode = null;
        i = end;
        continue;
      }

      if (moduleMode === "module") {
        push("mod", ident);
        i = end;
        continue;
      }

      if (CONSTANTS.has(ident)) {
        push("const", ident);
        i = end;
        continue;
      }

      if (CONTROL.has(ident)) {
        push("ctrl", ident);
        i = end;
        continue;
      }

      // Look ahead to see whether this is a function/type call.
      let k = end;
      while (k < len && (src[k] === " " || src[k] === "\t")) k++;
      const isCall = src[k] === "(";

      if (isCall && (BUILTIN_CLASS.has(ident) || /^[A-Z]/.test(ident))) {
        push("cls", ident);
      } else if (isCall || BUILTIN_FN.has(ident)) {
        push("fn", ident);
      } else if (BUILTIN_CLASS.has(ident)) {
        push("cls", ident);
      } else {
        push("id", ident);
      }
      i = end;
      continue;
    }

    // Operators and punctuation
    const op = matchAt(OPERATOR, src, i);
    if (op) {
      if (moduleMode === "module") {
        for (const c of op) {
          if (c === "(") moduleParen++;
          else if (c === ")") moduleParen = Math.max(0, moduleParen - 1);
          else if (c !== "." && c !== ",") {
            moduleMode = null;
            break;
          }
        }
      } else {
        moduleMode = null;
      }
      push("op", op);
      i += op.length;
      continue;
    }

    // Fallback (unknown character): keep it as plain identifier-colored text.
    push("id", ch);
    i++;
  }

  // Second pass: color references to functions/classes defined anywhere in the file.
  const declared = new Map<string, "fn" | "cls">();
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.kind === "kw" && (t.text === "def" || t.text === "class")) {
      let j = k + 1;
      while (j < tokens.length && tokens[j]!.kind === "ws") j++;
      const nameTok = tokens[j];
      if (nameTok && nameTok.kind !== "ws" && nameTok.kind !== "str" && nameTok.kind !== "com") {
        declared.set(nameTok.text, t.text === "def" ? "fn" : "cls");
      }
    }
  }
  if (declared.size > 0) {
    for (const t of tokens) {
      if (t.kind === "id") {
        const kind = declared.get(t.text);
        if (kind) t.kind = kind;
      }
    }
  }

  return tokens;
}
