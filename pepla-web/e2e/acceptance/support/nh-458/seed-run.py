"""NH-458: NH-389's stand-in for the dev seed, which also knows the two tables this card's company needs. Usage: as nh-389/seed-run.py, after its path."""
import pathlib
import sys

run = pathlib.Path(sys.argv[1])
text = run.read_text(encoding="utf-8")
start = "KEYS = {\n"
if text.count(start) != 1:
    sys.exit("nh-389/seed-run.py no longer has its list of tables")
text = text.replace(start, start + '    "naleko-people-dev-core-people": ["pk", "sk"],\n    "naleko-people-dev-help-desk": ["pk", "sk"],\n')
sys.argv = [str(run), *sys.argv[2:]]
exec(compile(text, str(run), "exec"), {"__name__": "__main__", "__file__": str(run)})
