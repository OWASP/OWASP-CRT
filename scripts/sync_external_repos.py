"""Sync official OWASP projects hosted outside the OWASP GitHub orgs.

Reads the OWASP Project Inventory API, keeps every project whose `github_url`
points to GitHub outside the core orgs, checks each target with the GitHub API
and writes `config/external-repos.json`. Manual fixes live in
`config/external-repos.overrides.json`, which this script never writes.

The certificate workflow (.github/workflows/certificate.yml) reads the
generated file to decide which repositories count toward a certificate.

Environment:
    GH_TOKEN / GITHUB_TOKEN  GitHub token (strongly recommended: ~60+ API calls)
    SYNC_REPORT              Optional path; a Markdown summary is written there
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PROJECTS_API = "https://owasp.org/api/public/projects/list?limit=1000"
OUTPUT_FILE = Path("config/external-repos.json")
OVERRIDES_FILE = Path("config/external-repos.overrides.json")

# Keep in sync with ORG_NAMES in .github/workflows/certificate.yml.
CORE_ORGS = {"owasp", "genai-security-project"}

# The inventory currently lists ~350 projects. A response far below that is
# treated as an outage rather than mass removal.
MIN_EXPECTED_PROJECTS = 100

# First path segments on github.com that are not an owner.
NON_OWNER_PATHS = {"sponsors", "orgs", "users", "topics", "marketplace", "apps", "features"}

USER_AGENT = "OWASP-CRT-external-repo-sync"
TOKEN = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""


class SyncError(Exception):
    """A failure that must stop the sync instead of silently dropping entries."""


def http_get_json(url, github=False):
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if github:
        headers["Accept"] = "application/vnd.github+json"
        if TOKEN:
            headers["Authorization"] = f"Bearer {TOKEN}"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        if github and e.code == 404:
            return None
        raise SyncError(f"GET {url} failed: HTTP {e.code}") from e
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
        raise SyncError(f"GET {url} failed: {e}") from e


def parse_github_url(raw):
    """Return (owner, repo_or_None, problem_or_None) for a project's github_url."""
    url = (raw or "").strip()
    if not url:
        return None, None, "no github_url"
    if "://" not in url:
        url = "https://" + url
    parsed = urllib.parse.urlparse(url)
    host = parsed.netloc.lower()
    if host not in ("github.com", "www.github.com"):
        return None, None, f"not a github.com URL ({raw})"

    parts = [p for p in parsed.path.split("/") if p]
    if parts and parts[0].lower() == "orgs" and len(parts) > 1:
        return parts[1], None, None
    if not parts:
        return None, None, f"no owner in URL ({raw})"
    if parts[0].lower() in NON_OWNER_PATHS:
        return None, None, f"URL is not a repository or org ({raw})"

    owner = parts[0]
    repo = parts[1] if len(parts) > 1 else None
    if repo and repo.endswith(".git"):
        repo = repo[: -len(".git")]
    return owner, repo or None, None


def load_overrides():
    if not OVERRIDES_FILE.exists():
        return {"include": [], "exclude": []}
    data = json.loads(OVERRIDES_FILE.read_text(encoding="utf-8"))
    return {"include": data.get("include", []), "exclude": data.get("exclude", [])}


def main():
    payload = http_get_json(PROJECTS_API)
    projects = payload.get("projects") if isinstance(payload, dict) else None
    if not isinstance(projects, list) or len(projects) < MIN_EXPECTED_PROJECTS:
        count = len(projects) if isinstance(projects, list) else "no"
        raise SyncError(f"Project inventory returned {count} projects; refusing to sync.")

    overrides = load_overrides()
    excluded = {str(e.get("target", "")).strip().lower() for e in overrides["exclude"]}

    # target (lowercase "owner" or "owner/repo") -> {"kind", "projects"}
    candidates = {}
    skipped = []  # (slug, reason)

    for project in projects:
        if project.get("status") not in (None, "active"):
            continue
        slug = project.get("slug") or project.get("title") or "?"
        owner, repo, problem = parse_github_url(project.get("github_url"))
        if problem:
            skipped.append((slug, problem))
            continue
        if owner.lower() in CORE_ORGS:
            continue
        target = f"{owner}/{repo}" if repo else owner
        entry = candidates.setdefault(target.lower(), {"kind": "repo" if repo else "org", "name": target, "projects": set()})
        entry["projects"].add(slug)

    for inc in overrides["include"]:
        target = str(inc.get("target", "")).strip()
        if not target:
            continue
        kind = "repo" if "/" in target else "org"
        entry = candidates.setdefault(target.lower(), {"kind": kind, "name": target, "projects": set()})
        entry["projects"].add(inc.get("project") or "manual")

    orgs, repos = {}, {}
    for key, entry in sorted(candidates.items()):
        if key in excluded:
            skipped.append((", ".join(sorted(entry["projects"])), f"excluded by overrides ({entry['name']})"))
            continue

        if entry["kind"] == "org":
            info = http_get_json(f"https://api.github.com/users/{urllib.parse.quote(entry['name'])}", github=True)
            if info is None:
                skipped.append((", ".join(sorted(entry["projects"])), f"GitHub account not found ({entry['name']})"))
                continue
            if info.get("type") != "Organization":
                # Never trust a whole personal account.
                skipped.append((", ".join(sorted(entry["projects"])), f"{entry['name']} is a user account, not an org; list its repos instead"))
                continue
            name = info["login"]
            if name.lower() in CORE_ORGS or name.lower() in excluded:
                continue
            orgs.setdefault(name, set()).update(entry["projects"])
        else:
            owner, repo = entry["name"].split("/", 1)
            info = http_get_json(
                f"https://api.github.com/repos/{urllib.parse.quote(owner)}/{urllib.parse.quote(repo)}", github=True
            )
            if info is None or info.get("private"):
                skipped.append((", ".join(sorted(entry["projects"])), f"repository not found or private ({entry['name']})"))
                continue
            name = info["full_name"]  # canonical name after renames/transfers
            if name.split("/")[0].lower() in CORE_ORGS or name.lower() in excluded:
                continue
            repos.setdefault(name, set()).update(entry["projects"])

    # A repo inside an already-tracked org is redundant.
    org_keys = {o.lower() for o in orgs}
    repos = {r: p for r, p in repos.items() if r.split("/")[0].lower() not in org_keys}

    output = {
        "_comment": (
            "Generated by scripts/sync_external_repos.py from the OWASP Project Inventory. "
            "Do not edit by hand; put fixes in config/external-repos.overrides.json."
        ),
        "source": PROJECTS_API.split("?")[0],
        "orgs": [{"owner": o, "projects": sorted(p)} for o, p in sorted(orgs.items(), key=lambda i: i[0].lower())],
        "repos": [{"repo": r, "projects": sorted(p)} for r, p in sorted(repos.items(), key=lambda i: i[0].lower())],
    }

    previous = {}
    if OUTPUT_FILE.exists():
        try:
            previous = json.loads(OUTPUT_FILE.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            previous = {}
    prev_targets = {o["owner"] for o in previous.get("orgs", [])} | {r["repo"] for r in previous.get("repos", [])}
    new_targets = set(orgs) | set(repos)

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_FILE.write_text(json.dumps(output, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    lines = [
        f"Synced from {output['source']}: **{len(orgs)} orgs** and **{len(repos)} repos** outside the core OWASP orgs.",
        "",
    ]
    added, removed = sorted(new_targets - prev_targets, key=str.lower), sorted(prev_targets - new_targets, key=str.lower)
    if added:
        lines += ["### Added", *[f"- [{t}](https://github.com/{t})" for t in added], ""]
    if removed:
        lines += ["### Removed", *[f"- {t}" for t in removed], ""]
    if skipped:
        lines += ["### Skipped (review these)", *[f"- `{s}`: {r}" for s, r in sorted(skipped)], ""]
    lines += [
        "Before merging, check that every added entry is the project's own repo or org, "
        "not a shared repo, an unrelated tool or a personal account.",
        "",
        "---",
        "",
        "> [!NOTE]",
        "> This PR is generated automatically by `.github/workflows/sync-external-repos.yml` "
        "and is rebuilt every Monday while it is open, so commits pushed to this branch will be overwritten.",
        "> To fix an entry, open a separate PR that edits `config/external-repos.overrides.json`.",
    ]
    report = "\n".join(lines) + "\n"
    print(report)
    if os.environ.get("SYNC_REPORT"):
        Path(os.environ["SYNC_REPORT"]).write_text(report, encoding="utf-8")


if __name__ == "__main__":
    try:
        main()
    except SyncError as e:
        print(f"::error::{e}", file=sys.stderr)
        sys.exit(1)
