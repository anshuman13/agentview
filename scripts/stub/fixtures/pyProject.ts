// The project the stub's real pyright answers about (cookie av-py=1, binary in E2E_PYRIGHT); the test serves the
// same text as /api/file.
export const PY_PROJECT: Record<string, string> = {
  'server/src/session/util.py': 'def double(n: int) -> int:\n    """Doubles a number."""\n    return n * 2\n',
  'server/src/session/extra.py': 'def triple_value(n: int) -> int:\n    return n * 3\n',
  'server/src/session/jobs.py':
    'from util import double\n\nlimit = 10\ntotal = double(limit)\nbad: int = "x"\n',
};
