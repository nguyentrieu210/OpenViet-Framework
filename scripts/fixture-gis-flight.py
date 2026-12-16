"""Create a new synthetic dev fixture. Requires the Flycam Python env and FLYCAM_KERNEL."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "flycam"))
from fixture import make
from flight import run

base = Path(sys.argv[1]).resolve()
base.mkdir(mode=0o700)
root = base / "survey.ovfly"
cache = base / "cache"
project = make(root)
good = run(root, cache_dir=cache)
target = root / "project.json"
original = target.read_bytes()
try:
    check = project["marks"][-1]
    assert check["role"] == "check"
    check["xyz"][0] += 5
    target.write_text(json.dumps(project), encoding="utf8")
    bad = run(root, cache_dir=cache)
finally:
    target.write_bytes(original)

(base / "runs.json").write_text(json.dumps([good.name, bad.name]))
print("Synthetic control and shifted checkpoint ready", good.name, bad.name)
