"""Build the Spotify-keyed artwork and hash index without playing audio."""
import argparse
import collections
import concurrent.futures
import hashlib
import http.client
import json
import pathlib
import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "liberty-db" / "catalog.json"
RAW = "https://raw.githubusercontent.com/"
SOURCES = {
    "YM": "gagayhhad-tech/ym-liberty-db/main/list.json",
    "Hazzz895": "Hazzz895/FckCensorData/main/list_v2.json",
    "fcensor": "fcensor-data/FkCensorData/main/list_v2.json",
    "Diramix": "Diramix/FckCensorData/main/list.json",
    "seuyh": "seuyh/FckCensorDataAdditional/main/list.json",
    "S4YN3X": "S4YN3X/FkCensorData/main/list_v2.json",
    "Mag1c3R": "Mag1c3R/Yandex-Music-UnCensored-Data/main/index.json",
}

def read(url):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=25) as response:
                return response.read(16000000)
        except OSError as error:
            if attempt == 2 or getattr(error, "code", None) in (403, 429):
                raise
            time.sleep(2 ** attempt)

def source_ids(path):
    data = json.loads(read(RAW + path))
    tracks = data.get("tracks", {})
    if isinstance(tracks, list):
        return {str(t["id"]) for t in tracks if t.get("kind") == "yandex_candidate"}
    ids = set(tracks)
    for source in data.get("sources", []):
        for storage in source.get("tracksStorages", []):
            for item in storage["trackIds"]:
                ids.add(str(item["id"] if isinstance(item, dict) else item))
    return ids

def git_tree(repo):
    # Read only the tree, without checking out or downloading the audio blobs.
    if not re.fullmatch(r"Hazzz895/FckCensorData|fcensor-data/FkCensorData_\d+", repo):
        raise ValueError(repo)
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run(["git", "clone", "--quiet", "--filter=blob:none", "--no-checkout",
                        "--depth=1", "--branch=main", f"https://github.com/{repo}.git", folder],
                       check=True, timeout=90)
        tree = subprocess.check_output(["git", "-C", folder, "ls-tree", "-r", "HEAD", "tracks"], timeout=20)
    entries = {}
    for line in tree.decode().splitlines():
        meta, name = line.split("\t", 1)
        mode, kind, oid = meta.split()
        if mode == "100644" and kind == "blob" and oid != "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391":
            entries[name] = ("git-sha1", oid, 0)
    return entries


def hashes(repo):
    if repo == "HF":
        files = json.loads(read("https://huggingface.co/api/datasets/naloz/YMliberty/tree/main/tracks"))
        return {x["path"]: ("sha256", x["lfs"]["oid"], x["size"]) for x in files if "lfs" in x and x["size"] > 0}
    try:
        tree = json.loads(read(f"https://api.github.com/repos/{repo}/git/trees/main?recursive=1"))
    except urllib.error.HTTPError as error:
        if error.code not in (403, 429):
            raise
        return git_tree(repo)
    if tree["truncated"]:
        raise ValueError(repo)
    return {x["path"]: ("git-sha1", x["sha"], x["size"]) for x in tree["tree"] if x["type"] == "blob" and x["size"] > 0}

def locate(url):
    if re.fullmatch(r"https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/\d+\.mp3", url):
        return "HF", "tracks/" + url.split("/")[-1]
    match = re.fullmatch(r"https://raw\.githubusercontent\.com/(Hazzz895/FckCensorData|fcensor-data/FkCensorData_\d+)/(?:refs/heads/)?main/(tracks/\d+)", url)
    if not match:
        raise ValueError("Unsupported audio host or path")
    return match.groups()

def covers(batch):
    result = {}
    try:
        data = json.loads(read("https://api.music.yandex.net/tracks?track-ids=" + ",".join(batch)))
    except OSError as error:
        print("Artwork unavailable", error)
        return {}
    for track in data["result"]:
        uri = track.get("coverUri", "")
        if re.fullmatch(r"avatars\.yandex\.net/[\w./%-]+", uri):
            result[str(track["id"])] = "https://" + uri.replace("%%", "200x200")
    return result

def verify(item):
    url, (algorithm, expected, size) = item

    try:
        with urllib.request.urlopen(url, timeout=25) as response:
            size = size or int(response.headers.get("Content-Length", 0))
            if size > 100 * 1024 * 1024:
                return url, "oversize"
            if not size:
                return url, "unknown size"
            digest = hashlib.sha256() if algorithm == "sha256" else hashlib.sha1(f"blob {size}\0".encode())
            total = 0
            while chunk := response.read(262144):
                total += len(chunk)
                if total > size:
                    return url, "size mismatch"
                digest.update(chunk)
        return url, "ok" if total == size and digest.hexdigest() == expected else "mismatch"
    except (OSError, http.client.HTTPException) as error:
        return url, type(error).__name__

def audit_results(log_path):
    results = {}
    if log_path.exists():
        for line in log_path.read_text("utf8").splitlines():
            url, checksum, status = json.loads(line)
            results[url, checksum] = status
    return results


def report(tracks, pinned, log_path):
    results = audit_results(log_path)
    labels = set(json.loads((OUT.parent / "censored-hashes.json").read_text("utf8")))
    flagged = []
    statuses = {}
    details = {}
    files = {}
    issues = []
    for key, track in tracks.items():
        row = pinned["tracks"][key]
        url = row.get("alternate", track["audioUrl"])
        status = results.get((url, row["hash"]), "pending") if row["hash"] else "no_reference"
        if status == "ok" and row["hash"] in labels:
            flagged.append(key)
        statuses[key] = status
        details[key] = dict(title=track["title"], artists=track["artists"], status=status,
                            hash=row["hash"], alternate=bool(row.get("alternate")),
                            catalogs=row["catalogs"])
        files[url] = status
        if status != "ok":
            issues.append(dict(spotifyTrackId=key, title=track["title"], artists=track["artists"], status=status))
    summary = dict(sha256=pinned["sha256"], files=collections.Counter(files.values()),
                   spotifyIds=collections.Counter(statuses.values()), censoredMatches=flagged, issues=issues)
    print(summary["files"], summary["spotifyIds"])
    (log_path.parent / "statuses.json").write_text(json.dumps(statuses, indent=2), "utf8")
    (log_path.parent / "report.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), "utf8")
    (log_path.parent / "tracks.json").write_text(json.dumps(details, ensure_ascii=False, indent=2), "utf8")
    if issues:
        raise SystemExit(1)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--accept", action="store_true", help="Update trusted manifest after review")
    parser.add_argument("--full", action="store_true", help="Stream all files and verify bytes")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--report", action="store_true", help="Summarize last audit without requesting audio")
    args = parser.parse_args()
    if sum((args.accept, args.full, args.report)) > 1 or (args.resume and not args.full):
        parser.error("Use --accept separately and --resume only with --full")
    raw = read(RAW + "wemkk1/SpotifyLibertyDB/main/list.json")
    tracks = json.loads(raw)["tracks"]
    if not tracks or any(not re.fullmatch(r"[a-zA-Z0-9]{22}", key) or key != row.get("spotifyTrackId")
                         or any(src.get("url") != row["audioUrl"] for src in row.get("sources", []))
                         for key, row in tracks.items()):
        raise SystemExit("Unexpected track ID or multiple source URLs. Review the schema before indexing.")
    locations = {t["audioUrl"]: locate(t["audioUrl"]) for t in tracks.values()}
    audit = ROOT / ".catalog-audit"
    audit.mkdir(exist_ok=True)
    candidate = audit / "candidate.json"
    if args.accept:
        reviewed = json.loads(candidate.read_text("utf8"))
        if reviewed["sha256"] != hashlib.sha256(raw).hexdigest() or reviewed["tracks"].keys() != tracks.keys():
            raise SystemExit("Source changed since review. Regenerate the candidate.")
        tmp = OUT.with_suffix(".tmp")
        tmp.write_bytes(candidate.read_bytes())
        tmp.replace(OUT)
        return
    if args.full or args.report:
        pinned = json.loads(OUT.read_text("utf8"))
        if pinned["sha256"] != hashlib.sha256(raw).hexdigest():
            raise SystemExit("Catalog digest mismatch")
        log_path = audit / "files.jsonl"
        if args.report:
            report(tracks, pinned, log_path)
            return
        targets = {}
        for key, track in tracks.items():
            checksum = pinned["tracks"][key]["hash"]
            if checksum:
                url = pinned["tracks"][key].get("alternate", track["audioUrl"])
                locate(url)
                targets[url] = ("sha256" if len(checksum)==64 else "git-sha1", checksum, 0)
        if log_path.exists() and not args.resume:
            log_path.rename(audit / f"files-{time.time_ns()}.jsonl")
        results = audit_results(log_path)
        targets = {url: info for url, info in targets.items() if results.get((url, info[1])) != "ok"}
        with concurrent.futures.ThreadPoolExecutor(12) as pool, log_path.open("a") as log:
            jobs = [pool.submit(verify, item) for item in targets.items()]
            for count, job in enumerate(concurrent.futures.as_completed(jobs), start=1):
                url, status = job.result()
                if count % 100 == 0 or count == len(jobs):
                    print(f"Checked {count}/{len(jobs)}", flush=True)
                print(json.dumps([url, targets[url][1], status]), file=log, flush=True)
        report(tracks, pinned, log_path)
        return
    repos = sorted({repo for repo, path in locations.values()})
    ids = sorted({path.split("/")[-1].split(".")[0] for _, path in locations.values() if len(path.split("/")[-1].split(".")[0]) <= 9})
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        trees = dict(zip(repos, pool.map(hashes, repos)))
        references = dict(zip(SOURCES, pool.map(source_ids, SOURCES.values())))
        art = {}
        for group in pool.map(covers, [ids[i:i+80] for i in range(0,len(ids),80)]):
            art.update(group)
    community = json.loads(read(RAW + SOURCES["fcensor"]))["sources"][0]
    for album in community["albums"].values():
        uri = album.get("coverUri", "")
        if re.fullmatch(r"raw\.githubusercontent\.com/fcensor-data/FkCensorData/refs/heads/main/covers/\d+\.(?:jpg|jpeg|png|webp)", uri):
            for volume in album.get("volumes", []):
                for song in volume:
                    art.setdefault(str(song["id"]), "https://" + uri)
    alternates = {}
    for storage in community["tracksStorages"]:
        for item in storage["trackIds"]:
            number = str(item["id"] if isinstance(item, dict) else item)
            url = "https://" + storage["urlTemplate"].replace("%%", number)
            if re.fullmatch(r"https://raw\.githubusercontent\.com/fcensor-data/FkCensorData_\d+/refs/heads/main/tracks/\d+", url):
                alternates[number] = url
    index = {}
    targets = {}
    for key, track in tracks.items():
        url = track["audioUrl"]
        repo, path = locations[url]
        number = path.split("/")[-1].split(".")[0]
        ref = trees[repo].get(path)
        alternate = None
        if not ref and number in alternates:
            alt_repo, alt_path = locate(alternates[number])
            if alt_repo not in trees:
                trees[alt_repo] = hashes(alt_repo)
            ref = trees[alt_repo].get(alt_path)
            if ref:
                alternate = alternates[number]
        if ref:
            targets[alternate or url] = ref
        index[key] = dict(hash=ref[1] if ref else None, cover=art.get(number),
                          catalogs=[name for name, items in references.items() if number in items])
        if alternate:
            index[key]["alternate"] = alternate
    manifest = dict(sha256=hashlib.sha256(raw).hexdigest(), tracks=index)
    previous = json.loads(OUT.read_text("utf8")) if OUT.exists() else {}
    changed = [key for key, row in index.items() if previous.get("tracks", {}).get(key, {}).get("hash") != row["hash"]]
    missing = [key for key,row in index.items() if not row["hash"]]
    print("Spotify IDs",len(index),"Files",len(locations),"Hashes",len(targets),"Covers",sum(bool(r["cover"]) for r in index.values()),"Missing",len(missing),"New/changed",len(changed))
    print(collections.Counter(name for row in index.values() for name in row["catalogs"]))
    linked = {path.split("/")[-1].split(".")[0] for _,path in locations.values()}
    queue = {name: sorted(items - linked) for name, items in references.items()}
    (audit/"unlinked.json").write_text(json.dumps(queue, indent=2), "utf8")
    (audit/"changes.json").write_text(json.dumps(dict(changed=changed, missing=missing)), "utf8")
    if missing:
        print("Missing references", missing[:5])
    candidate.write_text(json.dumps(manifest,ensure_ascii=False,indent=2,sort_keys=True), "utf8")
    if previous != manifest:
        raise SystemExit("Index changed. Review before --accept.")

if __name__ == "__main__":
    main()
