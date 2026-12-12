#!/usr/bin/env python3
"""Documentation-tree lint for DOC-G01..DOC-G07.

Rule home: docs/architecture/documentation.md. Reports violations by rule ID
and exits non-zero if any; DOC-G05 violations require a human verdict, so the
script prints DOC-G05 hits as INFO and never fails on them. Never edits files.
"""
import re
import subprocess
import sys
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATUS_WORDS = ["PLANNED", "IN REVIEW", "IMPLEMENTED", "VERIFIED-LIVE", "DONE",
                "CANCELLED", "ARCHIVED"]
ID_PREFIXES = {
    "G": "docs/prd.md", "M": "docs/prd.md", "FR": "docs/prd.md",
    "NFR": "docs/prd.md", "SR": "docs/prd.md", "UR": "docs/prd.md",
    "ADR": "docs/tech-spec.md", "API": "docs/tech-spec.md", "TH": "docs/tech-spec.md",
    "TC": "docs/test-report.md", "BUG": "docs/test-report.md",
    "DOC-G": "docs/architecture/documentation.md",
}
MODULE_READMES = ["README.md", "contracts/README.md", "backend/README.md", "frontend/README.md"]
BOILERPLATE_MARKERS = ["create-next-app", "deployed to Vercel", "Editing `app/page.tsx`"]
DOCS_DIRS = ["docs", "docs/plans", "docs/architecture", "docs/archive",
             "docs/diagrams", "docs/diagrams/ui"]
G07_FILES = ["docs/prd.md", "docs/tech-spec.md", "docs/test-report.md",
             "docs/architecture/documentation.md"]


def tracked_markdown():
    out = subprocess.run(["git", "ls-files", "-z", "--", "*.md"], cwd=ROOT,
                         capture_output=True, check=True).stdout
    return [p.decode() for p in out.split(b"\0") if p]


def is_exempt_status(path):
    # Archive content files carry no status of their own; the archive index does.
    return path.startswith("docs/archive/") and Path(path).name != "README.md"


def strip_code(text):
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    return re.sub(r"`[^`\n]*`", "", text)


def check_g01(rel, lines, v):
    if is_exempt_status(rel):
        return
    title = next((i for i, l in enumerate(lines) if l.startswith("# ")), None)
    window = lines[title + 1:title + 6] if title is not None else lines[:5]
    for l in window:
        m = re.match(r"\s*Status:\s*(.+)", l, re.I)
        if m and any(w in m.group(1).upper() for w in STATUS_WORDS) \
                and re.search(r"\d{4}-\d{2}-\d{2}", m.group(1)):
            return
    v.append(f"DOC-G01 {rel}: no status line (vocabulary + date) within 5 lines of the title")


def check_g02(rel, raw, v):
    body = strip_code(raw)
    for m in re.finditer(r"\[[^\]]*\]\(<?([^)>\s]+)>?(?:\s+\"[^\"]*\")?\)", body):
        target = m.group(1)
        if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", target) or target.startswith("#"):
            continue
        target = urllib.parse.unquote(target.split("#")[0])
        if not target:
            continue
        resolved = (ROOT / Path(rel).parent / target).resolve()
        if not resolved.exists():
            v.append(f"DOC-G02 {rel}: link target missing -> {m.group(1)}")


def check_g03(v):
    for rel in MODULE_READMES:
        path = ROOT / rel
        if not path.exists():
            v.append(f"DOC-G03 {rel}: missing")
            continue
        lines = [l for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]
        if len(lines) < 15:
            v.append(f"DOC-G03 {rel}: only {len(lines)} non-empty lines (floor is 15)")
        text = path.read_text(encoding="utf-8")
        for marker in BOILERPLATE_MARKERS:
            if marker.lower() in text.lower():
                v.append(f"DOC-G03 {rel}: boilerplate marker '{marker}'")


def check_g04(files, v):
    for d in DOCS_DIRS:
        index = ROOT / d / "README.md"
        if not index.exists():
            v.append(f"DOC-G04 {d}/: no README.md index")
            continue
        index_text = index.read_text(encoding="utf-8")
        for f in files:
            p = Path(f)
            if p.parent.as_posix() == d and p.name != "README.md" and p.name not in index_text:
                v.append(f"DOC-G04 {d}/README.md: does not list {p.name}")


def check_g05(files):
    info = []
    pat = re.compile(r"\bCI\b|\bdeploy\w*\b|not yet", re.I)
    for f in files:
        if f.startswith("docs/plans/") or not f.endswith(".md"):
            continue
        for n, l in enumerate(Path(ROOT / f).read_text(encoding="utf-8").splitlines(), 1):
            if pat.search(strip_code(l)) and not l.lstrip().startswith(("#", "|", ">")):
                info.append(f"INFO DOC-G05 {f}:{n}: {l.strip()[:100]}")
    return info


def check_g06(rel, raw, v):
    body = strip_code(raw)
    for line in body.splitlines():
        if not line.startswith("#"):
            continue
        # parenthesised citations and link labels are references, not restatements
        scrubbed = re.sub(r"\([^)]*\)", " ", re.sub(r"\[[^\]]*\]\([^)]*\)", " ", line))
        for prefix, home in ID_PREFIXES.items():
            if home != rel and re.search(rf"(?<![A-Za-z-]){prefix}-?\d", scrubbed):
                v.append(f"DOC-G06 {rel}: heading restates foreign IDs ({prefix}): {line.strip()[:80]}")


def check_g07(rel, raw, v):
    headings = [(n, l) for n, l in enumerate(raw.splitlines()) if re.match(r"^##\s", l)]
    if not headings or not re.search(r"change\s*log", headings[-1][1], re.I):
        v.append(f"DOC-G07 {rel}: final '## ' section is not a Change Log")
        return
    tail = "\n".join(raw.splitlines()[headings[-1][0] + 1:])
    if not re.search(r"\d{4}-\d{2}-\d{2}", tail):
        v.append(f"DOC-G07 {rel}: Change Log has no dated entry")


def main():
    files = tracked_markdown()
    if not files:
        print("no tracked Markdown found (run from a git checkout)", file=sys.stderr)
        return 2
    violations = []
    for rel in files:
        raw = (ROOT / rel).read_text(encoding="utf-8")
        lines = raw.splitlines()
        check_g01(rel, lines, violations)
        check_g02(rel, raw, violations)
        check_g06(rel, raw, violations)
    check_g03(violations)
    check_g04(files, violations)
    for rel in G07_FILES:
        check_g07(rel, (ROOT / rel).read_text(encoding="utf-8"), violations)
    for line in violations:
        print(line)
    for line in check_g05(files):
        print(line)
    print(f"\n{len(files)} tracked Markdown files; {len(violations)} violation(s); "
          "DOC-G05/G06 full audits remain review checks")
    return 1 if violations else 0


if __name__ == "__main__":
    sys.exit(main())
