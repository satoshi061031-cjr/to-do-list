"""Bounded UTF-8 file operations for the local Bridge worker. No shell or imports from the project."""
import hashlib
import json
import os
import re
import secrets
import stat
import sys

LIMIT = 512 * 1024
DIR = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
SAFE = re.compile(r"[\w][\w .-]{0,119}", re.UNICODE)
TEXT = {".js", ".cjs", ".mjs", ".ts", ".jsx", ".tsx", ".css", ".html", ".md",
        ".txt", ".json", ".py", ".swift", ".vue", ".rs", ".go", ".java", ".sql"}
BLOCK = {"node_modules", "vendor", "dist", "build", "coverage", "www", "data", "secrets",
         "target", "package-lock.json", "bridge-files.py", "bridge-codex.js", "bridge-project.js",
         "bridge-threads.js", "bridge-new-thread.js", "planner-adapter.js", "planner-bridge.js",
         "bridge-store.js", "migrate-bridge.js", "verify-bridge-storage.js", "009_bridge_state.sql",
         "bridge-device.js", "mcp-receipts.js", "agent-router.js", "agent-sources.js", "quick-task.js",
         "ghostly-bridge.js", "home-bridge.js", "bridge-intent.js", "auth.json", "cookies.json",
         "keychain", "id_rsa", "id_ed25519", "accounts.json"}


def valid(name):
    return (SAFE.fullmatch(name) and name.casefold() not in BLOCK
            and not re.search(r"secret|private[-_ ]?key|password|credentials?|token[s]?\.json|service[-_ ]?account|\.env\b",
                              name, re.I) and not name.endswith((" ", ".")))


def check(info):
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > LIMIT:
        raise ValueError()


def load(parent, name):
    check(os.stat(name, dir_fd=parent, follow_symlinks=False))
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        check(info)
        raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT or b"\0" in raw:
        raise ValueError()
    return {"text": raw.decode(), "digest": hashlib.sha256(raw).hexdigest(),
            "mode": info.st_mode & 0o777}


def execute(req):
    root = os.open(req["root"], DIR)
    info = os.fstat(root)
    if str(info.st_dev) != req["dev"] or str(info.st_ino) != req["ino"]:
        raise ValueError()
    if req["op"] == "snapshot":
        # Fresh, private and writer-only destination supplied by the worker.
        # Never copy credentials, links, binaries, dependencies or Git metadata.
        count = size = 0

        def copy_tree(src, dst, depth):
            nonlocal count, size
            if depth > 16:
                raise ValueError()
            for name in os.listdir(src):
                if not valid(name):
                    continue
                meta = os.stat(name, dir_fd=src, follow_symlinks=False)
                target = os.path.join(dst, name)
                if stat.S_ISDIR(meta.st_mode) and meta.st_dev == info.st_dev:
                    sub = os.open(name, DIR, dir_fd=src)
                    try:
                        os.mkdir(target, 0o700)
                        copy_tree(sub, target, depth + 1)
                    finally:
                        os.close(sub)
                elif (stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1 and meta.st_size <= LIMIT
                      and os.path.splitext(name)[1].lower() in TEXT):
                    try:
                        raw = load(src, name)["text"].encode()
                    except (UnicodeError, ValueError):
                        continue
                    count += 1
                    size += len(raw)
                    if count > 4096 or size > 32 * 1024 * 1024:
                        raise ValueError()
                    with open(target, "xb") as out:
                        out.write(raw)
        copy_tree(root, req["dest"], 0)
        return True
    parts = req["path"].split("/") if req["path"] else []
    if len(parts) > 16 or not all(map(valid, parts)):
        raise ValueError()
    parent = root
    for part in parts if req["op"] == "list" else parts[:-1]:
        parent = os.open(part, DIR, dir_fd=parent)
        if os.fstat(parent).st_dev != info.st_dev:
            raise ValueError()
    if req["op"] == "list":
        names = []
        for name in sorted(os.listdir(parent)):
            if not valid(name):
                continue
            entry = os.stat(name, dir_fd=parent, follow_symlinks=False)
            if stat.S_ISDIR(entry.st_mode):
                names.append(name + "/")
            elif stat.S_ISREG(entry.st_mode) and entry.st_nlink == 1 and os.path.splitext(name)[1].lower() in TEXT:
                names.append(name)
            if len(names) >= 400:
                break
        return names
    name = parts[-1]
    if os.path.splitext(name)[1].lower() not in TEXT:
        raise ValueError()
    if req["op"] == "read":
        return load(parent, name)
    if req["op"] != "write" or name.casefold() in {"package.json", "vercel.json", "firebase.json"}:
        raise ValueError()
    raw = req["text"].encode()
    if not raw or len(raw) > LIMIT or b"\0" in raw:
        raise ValueError()
    tmp = ".bridge-" + secrets.token_hex(16)
    fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        if req.get("digest"):
            old = load(parent, name)
            if old["digest"] != req["digest"]:
                raise ValueError()
            os.chmod(tmp, old["mode"], dir_fd=parent)
            os.replace(tmp, name, src_dir_fd=parent, dst_dir_fd=parent)
        else:
            os.link(tmp, name, src_dir_fd=parent, dst_dir_fd=parent, follow_symlinks=False)
    finally:
        try:
            os.unlink(tmp, dir_fd=parent)
        except FileNotFoundError:
            pass
    return True


try:
    print(json.dumps(execute(json.load(sys.stdin)), ensure_ascii=False))
except (OSError, ValueError, KeyError, TypeError, IndexError):
    sys.exit(1)
