import type { LanguageAdapter } from "./types";

/**
 * CPython adapter.
 * - `/usr/bin/python3` is the interpreter path *inside* the isolate sandbox.
 * - `-I` isolates from user site/env, `-B` avoids writing .pyc files.
 */
const SYNTAX_CHECK =
  "import ast,sys; ast.parse(open(sys.argv[1],'rb').read(), sys.argv[1])";

export const pythonAdapter: LanguageAdapter = {
  id: "python3",
  sourceFilename: "main.py",
  syntaxCheck: (sourcePath) => ["/usr/bin/python3", "-I", "-B", "-c", SYNTAX_CHECK, sourcePath],
  run: (sourcePath) => ["/usr/bin/python3", "-I", "-B", sourcePath],
  env: {
    PYTHONIOENCODING: "utf-8",
    PYTHONDONTWRITEBYTECODE: "1",
  },
};
