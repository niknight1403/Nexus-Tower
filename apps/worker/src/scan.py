import json
import pathlib
import re
import subprocess
import sys
sys.dont_write_bytecode = True
from content_checks import ContentChecks

root = pathlib.Path(sys.argv[1]).resolve()
files = subprocess.check_output(["git", "ls-files", "-z"], cwd=root).decode().split("\0")[:-1]
deps, keys, markers = set(), set(), []
invalid_manifests = 0
has_tests = False
checks = ContentChecks()
for name in files:
    path = root / name
    try:
        # Reject symlinks before resolving paths, including symlink cycles.
        if path.is_symlink() or not path.is_file() or path.resolve() != path or path.stat().st_size > 250000:
            continue
        checks.inspect(name, path)
    except (OSError, RuntimeError):
        continue
    # A filename alone, e.g. a broken symlink, must not qualify as a test.
    if path.suffix in (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".py") and re.search(r"(^|[./_])(spec|tests?)[./_]", name):
        has_tests = True
    if path.name == "package.json":
        try:
            doc = json.loads(path.read_bytes())
            if not isinstance(doc, dict):
                raise ValueError("manifest is not an object")
            sections = [doc.get(section, {}) for section in ("dependencies", "devDependencies")]
            if any(not isinstance(value, dict) for value in sections):
                raise ValueError("dependencies are not an object")
            for value in sections:
                deps.update(value)
        except (ValueError, UnicodeDecodeError, RecursionError):
            invalid_manifests += 1
    if path.name in (".env.example", ".env.template", ".env.sample"):
        keys.update(re.findall(r"^([A-Za-z_]\w*)=", path.read_text(errors="ignore"), re.M))
    if path.suffix in (".ts", ".tsx", ".js", ".py", ".jsx") and re.search(
        r"\b(TODO|FIXME|NotImplementedError)\b", path.read_text(errors="ignore")
    ):
        markers.append(name)
print(json.dumps(dict(
    contentChecks=checks.report(), files=files, dependencies=sorted(deps), envKeys=sorted(keys), markers=markers,
    tests=has_tests, ci=any(s.startswith(".github/workflows/") for s in files),
    invalidManifests=invalid_manifests,
)))
