"""Bac à sable d'exécution de code pour les agents Snowfall.

Le conteneur n'a AUCUN réseau (network_mode: none) : l'API lui parle par un
socket Unix sur un volume partagé, réservé à un groupe dont le code exécuté ne
fait pas partie. Chaque exécution :

- tourne sous un utilisateur dédié, non privilégié, distinct de ce serveur ;
- dans un dossier neuf (tmpfs), effacé ensuite ;
- avec des limites : temps CPU, mémoire, processus, taille et nombre de fichiers ;
- tuée avec tout son groupe de processus au-delà du délai ;
- sans variables d'environnement héritées (aucun secret à voler).

Bibliothèque standard uniquement : rien à installer pour le serveur lui-même.
"""

import base64
import grp
import json
import os
import re
import resource
import shutil
import signal
import stat
import socketserver
import subprocess
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler

SOCKET_PATH = os.environ.get("SANDBOX_SOCKET", "/run/sandbox/sandbox.sock")
SOCKET_GROUP = os.environ.get("SANDBOX_SOCKET_GROUP", "sandboxapi")
WORK_ROOT = os.environ.get("SANDBOX_WORK", "/work")
# Un utilisateur par emplacement d'exécution : à la fin, TOUS ses processus sont
# tués (même un processus qui s'est détaché de son groupe avec setsid).
RUNNER_UIDS = [int(uid) for uid in os.environ.get("SANDBOX_RUNNER_UIDS", "10001,10002").split(",")]

MAX_CODE_CHARS = 50_000
# Scripts d'une compétence : ses fichiers copiés dans skill/, ceux de
# l'utilisateur dans inputs/ (texte, ou binaire en base64), puis un script lancé
# avec des arguments (liste, jamais via un shell).
MAX_INPUT_FILES = 20
MAX_INPUT_BYTES = 8 * 1024 * 1024
MAX_ARGS = 20
MAX_ARG_CHARS = 2_000
MAX_BODY_BYTES = 12 * 1024 * 1024
# Chemin relatif simple sous skill/ ou inputs/ : segments [A-Za-z0-9_.-], 6 niveaux
# au plus ; « . », « .. » et fichiers cachés refusés à part. Rien n'arrive à la
# racine du dossier (là où sont les sorties et les fichiers internes).
SKILL_PATH = re.compile(r"^(skill|inputs)(/[A-Za-z0-9_.-]{1,80}){1,5}$")
MAX_SECONDS = 60
OUTPUT_CHARS = 20_000
MAX_FILES = 8
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_TOTAL_BYTES = 12 * 1024 * 1024
MEMORY_BYTES = 1536 * 1024 * 1024
MPL_CACHE = "/opt/mpl"
SHARED_TMP = "/var/tmp"

# Mode code : le code appelle des outils PENDANT qu'il tourne. Il écrit chaque
# appel (un JSON par ligne) dans un tube réservé à son exécution ; ce serveur
# vérifie le nom (liste fixée par l'API pour CETTE exécution) et le nombre
# d'appels, puis le transmet à l'API dans le flux de la réponse. L'API exécute
# l'outil (droits, quotas, règle de deux) et renvoie le résultat par POST
# /reply, que ce serveur écrit dans le second tube, lu par le code. Le code ne
# touche ni au socket (groupe réservé) ni au réseau (il n'y en a pas).
BRIDGE_TOOL = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
MAX_BRIDGE_TOOLS = 64
MAX_BRIDGE_CALLS = 50
# Délai total (attente des outils comprise) ; le temps CPU reste borné par MAX_SECONDS.
BRIDGE_WALL_SECONDS = 180
MAX_CALL_LINE = 256 * 1024
MAX_REPLY_CHARS = 110_000
MAX_REPLY_BYTES = 512 * 1024
RUN_ID = re.compile(r"^[a-f0-9]{32}$")
# Exécutions en Mode code en cours : identifiant → tube des réponses.
BRIDGES = {}
BRIDGES_LOCK = threading.Lock()

# Fichiers rendus à l'utilisateur : types connus seulement, jamais d'exécutable.
MEDIA_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".csv": "text/csv",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".json": "application/json",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".pdf": "application/pdf",
}

# gVisor (runtime « runsc ») intercepte les appels système : le code exécuté ne
# parle jamais directement au noyau de l'hôte. Son noyau simulé se reconnaît à
# une version fixe. En production, le serveur refuse de démarrer sans lui.
GVISOR_KERNEL = "#1 SMP Sun Jan 10 15:06:54 PST 2016"
REQUIRE_GVISOR = os.environ.get("SANDBOX_REQUIRE_GVISOR", "false").lower() == "true"


def isolation():
    try:
        with open("/proc/version", encoding="ascii", errors="replace") as handle:
            return "gvisor" if GVISOR_KERNEL in handle.read() else "native"
    except OSError:
        return "native"


# Emplacements libres (un utilisateur chacun) ; tous pris : refus immédiat.
FREE = list(RUNNER_UIDS)
FREE_LOCK = threading.Lock()


def take_slot():
    with FREE_LOCK:
        return FREE.pop() if FREE else None


def release_slot(uid):
    with FREE_LOCK:
        FREE.append(uid)


def kill_user(uid):
    """Tue tous les processus d'un utilisateur d'exécution (lecture de /proc)."""
    for _ in range(5):
        found = False
        for entry in os.listdir("/proc"):
            if not entry.isdigit():
                continue
            try:
                with open(f"/proc/{entry}/status", encoding="ascii", errors="replace") as handle:
                    owner = next((line.split()[1] for line in handle if line.startswith("Uid:")), None)
            except OSError:
                continue
            if owner == str(uid):
                found = True
                try:
                    os.kill(int(entry), signal.SIGKILL)
                except ProcessLookupError:
                    pass
        if not found:
            return
        time.sleep(0.05)


def limits(seconds, uid, workdir=None):
    """Appelé dans le processus enfant, avant exec : il devient l'utilisateur de l'emplacement."""

    def apply():
        os.setsid()
        resource.setrlimit(resource.RLIMIT_CPU, (seconds, seconds + 1))
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
        resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))
        resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_FILE_BYTES * 2, MAX_FILE_BYTES * 2))
        resource.setrlimit(resource.RLIMIT_NOFILE, (128, 128))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        os.setgroups([])
        os.setgid(uid)
        os.setuid(uid)
        # Tout fichier créé est privé : rien n'est lisible d'une exécution à l'autre.
        os.umask(0o077)
        # Après le changement d'utilisateur : le dossier n'est ouvert qu'à lui.
        if workdir:
            os.chdir(workdir)

    return apply


def clean_env(workdir):
    # Environnement minimal : aucune variable du conteneur (ni secret, ni configuration).
    return {
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "HOME": workdir,
        # Fichiers temporaires dans le dossier de l'exécution (/tmp est fermé aux exécutions).
        "TMPDIR": workdir,
        "LANG": "C.UTF-8",
        "MPLBACKEND": "Agg",
        "MPLCONFIGDIR": os.path.join(workdir, ".matplotlib"),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONUNBUFFERED": "1",
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
    }


# Relecture des résultats par l'utilisateur de l'emplacement lui-même (les fichiers
# sont privés) : sorties bornées et fichiers autorisés, en JSON sur sa sortie standard.
COLLECTOR = r"""
import base64, json, os, sys
workdir, chars, max_files, max_file, max_total = sys.argv[1], *map(int, sys.argv[2:6])
types = json.loads(sys.argv[6])
def text(name):
    try:
        with open(os.path.join(workdir, name), "rb") as handle:
            data = handle.read(chars * 4)
    except OSError:
        return ""
    value = data.decode("utf-8", errors="replace")
    return value if len(value) <= chars else value[:chars] + "\n[… sortie tronquée]"
files, total = [], 0
for entry in sorted(os.scandir(workdir), key=lambda item: item.name):
    if len(files) >= max_files:
        break
    # Ni lien symbolique (fichier hors du dossier), ni fichier caché, ni fichiers internes.
    if entry.name.startswith(".") or entry.name in ("main.py", "stdout.txt", "stderr.txt"):
        continue
    if entry.is_symlink() or not entry.is_file(follow_symlinks=False):
        continue
    media = types.get(os.path.splitext(entry.name)[1].lower())
    size = entry.stat(follow_symlinks=False).st_size
    if not media or size == 0 or size > max_file or total + size > max_total:
        continue
    with open(entry.path, "rb") as handle:
        data = handle.read(max_file + 1)
    total += len(data)
    files.append({"name": entry.name[:120], "mediaType": media, "size": len(data), "data": base64.b64encode(data).decode("ascii")})
json.dump({"stdout": text("stdout.txt"), "stderr": text("stderr.txt"), "files": files}, sys.stdout)
"""


def collect(workdir, uid):
    result = subprocess.run(
        ["python3", "-I", "-c", COLLECTOR, workdir, str(OUTPUT_CHARS), str(MAX_FILES), str(MAX_FILE_BYTES), str(MAX_TOTAL_BYTES), json.dumps(MEDIA_TYPES)],
        preexec_fn=limits(20, uid),
        env={"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8"},
        capture_output=True,
        timeout=30,
        check=False,
    )
    try:
        return json.loads(result.stdout)
    except ValueError:
        return {"stdout": "", "stderr": "", "files": []}

def wipe_shared_tmp(uid):
    """/var/tmp : seul dossier partagé, pour le canal de LibreOffice (chemin écrit en dur
    dans son code). Inscriptible mais pas listable (1733), fichiers privés : rien n'y
    survit à l'exécution qui les a créés."""
    try:
        names = os.listdir(SHARED_TMP)
    except OSError:
        return
    for name in names:
        path = os.path.join(SHARED_TMP, name)
        try:
            info = os.lstat(path)
        except OSError:
            continue
        if info.st_uid != uid:
            continue
        if stat.S_ISDIR(info.st_mode):
            # Dossier privé de l'exécution : vidé par son propriétaire (ce serveur n'y entre pas).
            subprocess.run(["rm", "-rf", "--", path], preexec_fn=limits(10, uid), env={"PATH": "/usr/bin:/bin"}, timeout=20, check=False)
        else:
            # Propriétaire du dossier à bit collant : ce serveur peut retirer le fichier.
            try:
                os.unlink(path)
            except OSError:
                pass


def remove_as_runner(workdir, uid):
    # Le serveur n'a pas le droit de passer outre les permissions : l'utilisateur
    # de l'emplacement vide son dossier, puis le serveur retire le dossier vide.
    subprocess.run(["find", workdir, "-mindepth", "1", "-delete"], preexec_fn=limits(10, uid), env={"PATH": "/usr/bin:/bin"}, timeout=20, check=False)
    try:
        os.rmdir(workdir)
    except OSError:
        shutil.rmtree(workdir, ignore_errors=True)


def valid_skill_path(path):
    if not isinstance(path, str) or len(path) > 200 or not SKILL_PATH.match(path):
        return False
    return not any(part in (".", "..") or part.startswith(".") for part in path.split("/"))


def parse_skill(body):
    """Fichiers, script et arguments d'une compétence ; None si absent, ValueError si invalide."""
    if "entry" not in body:
        return None
    files, entry, args = body.get("files"), body.get("entry"), body.get("args", [])
    if not isinstance(files, list) or not 0 < len(files) <= MAX_INPUT_FILES:
        raise ValueError("files")
    total, paths, prepared = 0, set(), []
    for item in files:
        if not isinstance(item, dict) or not valid_skill_path(item.get("path")):
            raise ValueError("file")
        # Texte (« content ») ou binaire (« data », base64 strict) : l'un des deux.
        if isinstance(item.get("content"), str) and "data" not in item:
            data = item["content"].encode("utf-8")
        elif isinstance(item.get("data"), str) and "content" not in item:
            data = base64.b64decode(item["data"], validate=True)
        else:
            raise ValueError("file")
        # Pas de doublon, ni de fichier qui serait aussi un dossier (« a » et « a/b »).
        if item["path"] in paths or any(other.startswith(item["path"] + "/") or item["path"].startswith(other + "/") for other in paths):
            raise ValueError("path")
        paths.add(item["path"])
        total += len(data)
        if total > MAX_INPUT_BYTES:
            raise ValueError("too_large")
        prepared.append({"path": item["path"], "data": data})
    # Le script lancé est un script de la compétence, jamais un fichier de l'utilisateur.
    if entry not in paths or not entry.startswith("skill/") or not entry.endswith(".py"):
        raise ValueError("entry")
    if not isinstance(args, list) or len(args) > MAX_ARGS or any(not isinstance(arg, str) or len(arg) > MAX_ARG_CHARS or "\x00" in arg for arg in args):
        raise ValueError("args")
    return {"files": prepared, "entry": entry, "args": args}


def parse_bridge(body):
    """Outils appelables et nombre d'appels du Mode code ; None si absent, ValueError si invalide."""
    if "bridge" not in body:
        return None
    bridge = body["bridge"]
    if not isinstance(bridge, dict):
        raise ValueError("bridge")
    tools, calls = bridge.get("tools"), bridge.get("maxCalls")
    if not isinstance(tools, list) or not 0 < len(tools) <= MAX_BRIDGE_TOOLS or any(not isinstance(name, str) or not BRIDGE_TOOL.match(name) for name in tools):
        raise ValueError("tools")
    if not isinstance(calls, int) or isinstance(calls, bool) or not 0 < calls <= MAX_BRIDGE_CALLS:
        raise ValueError("maxCalls")
    return {"tools": sorted(set(tools)), "maxCalls": calls}


def answer(bridge, content, is_error, call_id=None):
    """Réponse au code (une ligne JSON). False si le code n'écoute plus."""
    line = (json.dumps({"id": call_id, "content": content, "isError": is_error}) + "\n").encode("utf-8")
    with bridge["lock"]:
        if bridge["answers"] is None:
            return False
        try:
            write_all(bridge["answers"], line)
            return True
        except OSError:
            return False


def write_all(fd, data):
    view = memoryview(data)
    while view:
        written = os.write(fd, view)
        view = view[written:]


MAX_GROUP_CALLS = 10
GROUP_OPEN = "Appel refusé : un groupe d'appels (parallel) est en cours, ou ce groupe est invalide."


def group_of(call):
    """(identifiant, taille) d'un appel groupé ; None : appel isolé ; False : champs invalides."""
    group, size = call.get("group"), call.get("size")
    if group is None and size is None:
        return None
    ints = all(isinstance(value, int) and not isinstance(value, bool) for value in (group, size))
    if not ints or group < 1 or not 2 <= size <= MAX_GROUP_CALLS:
        return False
    return (group, size)


def pump_calls(calls_fd, bridge, emit, state):
    """Lit les appels du code ; les valides partent vers l'API, les autres sont refusés ici."""
    with os.fdopen(calls_fd, "rb") as reader:
        while True:
            line = reader.readline(MAX_CALL_LINE + 1)
            if not line:
                return
            if len(line) > MAX_CALL_LINE or not line.endswith(b"\n"):
                # Appel démesuré : plus rien n'est lu (le code attend jusqu'au délai, puis est tué).
                answer(bridge, "Appel trop long.", True)
                state["violation"] = True
                return
            try:
                call = json.loads(line)
            except ValueError:
                call = None
            valid = (
                isinstance(call, dict)
                and isinstance(call.get("id"), int)
                and not isinstance(call.get("id"), bool)
                and isinstance(call.get("name"), str)
                and isinstance(call.get("args", {}), dict)
            )
            if not valid:
                answer(bridge, "Appel invalide.", True)
                continue
            group = group_of(call)
            if group is False:
                answer(bridge, "Groupe d'appels invalide.", True, call["id"])
                continue
            # Groupe (parallel()) : gardé ici jusqu'au dernier appel, vérifié ENTIER, puis
            # transmis en entier ou refusé en entier (jamais à moitié : l'API attendrait un
            # appel qui ne viendra pas). Tant qu'un groupe est ouvert, aucun autre appel.
            opened = state.get("group")
            if group is None:
                if opened is not None:
                    answer(bridge, GROUP_OPEN, True, call["id"])
                    continue
                batch = [call]
            else:
                if opened is None and group[0] not in state.setdefault("closed", set()):
                    opened = state["group"] = {"id": group[0], "size": group[1], "calls": []}
                if opened is None or opened["id"] != group[0] or opened["size"] != group[1] or any(item["id"] == call["id"] for item in opened["calls"]):
                    answer(bridge, GROUP_OPEN, True, call["id"])
                    continue
                opened["calls"].append(call)
                if len(opened["calls"]) < opened["size"]:
                    continue
                batch = opened["calls"]
                state["group"] = None
                state["closed"].add(opened["id"])
            refusal = None
            for item in batch:
                if item["name"] not in bridge["tools"]:
                    refusal = f"Outil inconnu ou non permis : {item['name'][:64]}."
            if refusal is None and state["calls"] + len(batch) > bridge["maxCalls"]:
                refusal = f"Limite de {bridge['maxCalls']} appels atteinte pour cette exécution."
            if refusal is not None:
                for item in batch:
                    answer(bridge, refusal, True, item["id"])
                continue
            for item in batch:
                state["calls"] += 1
                with bridge["lock"]:
                    bridge["pending"].add(item["id"])
                event = {"type": "call", "id": item["id"], "name": item["name"], "args": item.get("args", {})}
                if group is not None:
                    event.update({"group": group[0], "size": group[1]})
                if not emit(event):
                    # L'API ne lit plus : l'exécution sera arrêtée.
                    state["gone"] = True
                    return


def close_link(link):
    """Fin d'une exécution en Mode code : plus aucune réponse ne peut lui parvenir."""
    with BRIDGES_LOCK:
        for key in [key for key, value in BRIDGES.items() if value is link]:
            BRIDGES.pop(key)
    with link["lock"]:
        if link["answers"] is not None:
            os.close(link["answers"])
            link["answers"] = None


def run(code, seconds, uid, skill=None, bridge=None, emit=None):
    link = None
    workdir = os.path.join(WORK_ROOT, uuid.uuid4().hex)
    os.mkdir(workdir, 0o700)
    # Fichiers internes privés eux aussi.
    os.umask(0o077)
    started = time.monotonic()
    timed_out = False
    try:
        # Fichiers préparés AVANT de céder le dossier : ensuite, ce serveur n'a
        # plus le droit d'y écrire (pas de contournement des permissions).
        if skill:
            # Compétence : ses fichiers dans skill/, ceux de l'utilisateur dans inputs/
            # (jamais rendus comme résultats : seuls les fichiers créés à la racine
            # du dossier le sont).
            roots = set()
            for item in skill["files"]:
                parts = item["path"].split("/")
                roots.add(os.path.join(workdir, parts[0]))
                target = os.path.join(workdir, *parts)
                os.makedirs(os.path.dirname(target), 0o700, exist_ok=True)
                with open(target, "wb") as handle:
                    handle.write(item["data"])
            # Tout est écrit : les arborescences sont relevées en entier, PUIS cédées
            # à l'utilisateur de l'emplacement, du plus profond au plus haut (une fois
            # cédé, un dossier n'est plus lisible par ce serveur).
            owned = list(roots)
            for root in roots:
                for current, folders, names in os.walk(root):
                    owned.extend(os.path.join(current, name) for name in folders + names)
            for path in sorted(owned, key=lambda item: item.count(os.sep), reverse=True):
                os.lchown(path, uid, uid)
            command = ["python3", "-E", "-s", "-X", "utf8", os.path.join(workdir, *skill["entry"].split("/")), *skill["args"]]
        else:
            with open(os.path.join(workdir, "main.py"), "w", encoding="utf-8") as handle:
                handle.write(code)
            os.chown(os.path.join(workdir, "main.py"), uid, uid)
            command = ["python3", "-I", "-X", "utf8", os.path.join(workdir, "main.py")]
        # Cache des polices de matplotlib (préparé au build) : sans lui, chaque
        # exécution relirait toutes les polices (plusieurs secondes).
        cache = os.path.join(workdir, ".matplotlib")
        os.mkdir(cache, 0o700)
        for name in os.listdir(MPL_CACHE) if os.path.isdir(MPL_CACHE) else []:
            if name.startswith("fontlist") and name.endswith(".json"):
                shutil.copyfile(os.path.join(MPL_CACHE, name), os.path.join(cache, name))
                os.chown(os.path.join(cache, name), uid, uid)
        os.chown(cache, uid, uid)
        stdout = open(os.path.join(workdir, "stdout.txt"), "wb")
        stderr = open(os.path.join(workdir, "stderr.txt"), "wb")
        for path in ("stdout.txt", "stderr.txt"):
            os.chown(os.path.join(workdir, path), uid, uid)
        # Dossier cédé à l'utilisateur de l'emplacement, fermé à tous les autres
        # (ce serveur compris : il relit les résultats par collect()).
        os.chown(workdir, uid, uid)
        env = clean_env(workdir)
        pass_fds = ()
        link = None
        if bridge:
            # Deux tubes propres à l'exécution : appels (code → serveur), réponses (serveur → code).
            calls_r, calls_w = os.pipe()
            answers_r, answers_w = os.pipe()
            run_id = uuid.uuid4().hex
            link = {"tools": set(bridge["tools"]), "maxCalls": bridge["maxCalls"], "answers": answers_w, "lock": threading.Lock(), "pending": set()}
            state = {"calls": 0, "gone": False, "violation": False}
            env["SNOWFALL_TOOLS_FDS"] = f"{calls_w},{answers_r}"
            env["SNOWFALL_TOOLS"] = ",".join(bridge["tools"])
            pass_fds = (calls_w, answers_r)
            with BRIDGES_LOCK:
                BRIDGES[run_id] = link
            if not emit({"type": "start", "run": run_id}):
                state["gone"] = True
        try:
            process = subprocess.Popen(
                command,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=stdout,
                stderr=stderr,
                preexec_fn=limits(seconds, uid, workdir),
                close_fds=True,
                pass_fds=pass_fds,
            )
        finally:
            if bridge:
                # Les extrémités du code ne restent ouvertes que chez lui.
                os.close(calls_w)
                os.close(answers_r)
        pump = None
        if bridge:
            pump = threading.Thread(target=pump_calls, args=(calls_r, link, emit, state), daemon=True)
            pump.start()
        try:
            if bridge:
                # Délai total plus long (attente des outils), arrêt immédiat si l'API ne lit plus.
                deadline = time.monotonic() + BRIDGE_WALL_SECONDS
                while True:
                    try:
                        exit_code = process.wait(timeout=0.5)
                        break
                    except subprocess.TimeoutExpired:
                        if state["gone"] or time.monotonic() > deadline:
                            timed_out = True
                            exit_code = -9
                            break
            else:
                exit_code = process.wait(timeout=seconds + 2)
        except subprocess.TimeoutExpired:
            timed_out = True
            exit_code = -9
        finally:
            # Tout ce que l'exécution a lancé, même détaché : rien ne survit.
            kill_user(uid)
            process.wait()
            stdout.close()
            stderr.close()
            if bridge:
                close_link(link)
                pump.join(timeout=5)
        kill_user(uid)
        return {
            "exitCode": exit_code,
            "timedOut": timed_out,
            "durationMs": int((time.monotonic() - started) * 1000),
            **collect(workdir, uid),
        }
    finally:
        kill_user(uid)
        if link is not None:
            close_link(link)
        remove_as_runner(workdir, uid)
        wipe_shared_tmp(uid)
        kill_user(uid)


class Handler(BaseHTTPRequestHandler):
    server_version = "snowfall-sandbox"
    sys_version = ""

    def reply(self, status, body):
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"status": "ok", "isolation": ISOLATION})
        return self.reply(404, {"error": "not_found"})

    def do_POST(self):
        if self.path == "/reply":
            return self.bridge_reply()
        if self.path != "/run":
            return self.reply(404, {"error": "not_found"})
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_BODY_BYTES:
            return self.reply(413, {"error": "too_large"})
        try:
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError("body")
            skill = parse_skill(body)
            bridge = parse_bridge(body)
            # Mode code : un programme seul (pas de script de compétence).
            if bridge and skill:
                raise ValueError("bridge")
            code = body.get("code", "") if skill else body["code"]
            seconds = int(body.get("timeoutSeconds", 30))
        except (ValueError, KeyError, TypeError):
            return self.reply(400, {"error": "invalid_request"})
        if not skill and (not isinstance(code, str) or not code.strip() or len(code) > MAX_CODE_CHARS):
            return self.reply(400, {"error": "invalid_request"})
        uid = take_slot()
        if uid is None:
            return self.reply(429, {"error": "busy"})
        try:
            if bridge:
                return self.stream(code, max(1, min(seconds, MAX_SECONDS)), uid, bridge)
            return self.reply(200, run(code, max(1, min(seconds, MAX_SECONDS)), uid, skill))
        except Exception as error:  # noqa: BLE001 - le détail reste dans le journal du conteneur
            print(f"Échec d'exécution : {type(error).__name__}", flush=True)
            if bridge:
                return None
            return self.reply(500, {"error": "internal"})
        finally:
            release_slot(uid)

    def stream(self, code, seconds, uid, bridge):
        """Mode code : réponse en flux, un événement JSON par ligne (start, call…, result)."""
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        lock = threading.Lock()

        def emit(event):
            data = (json.dumps(event) + "\n").encode("utf-8")
            with lock:
                try:
                    self.wfile.write(data)
                    self.wfile.flush()
                    return True
                except OSError:
                    return False

        try:
            result = run(code, seconds, uid, None, bridge, emit)
        except Exception as error:  # noqa: BLE001
            print(f"Échec d'exécution : {type(error).__name__}", flush=True)
            emit({"type": "error"})
            return None
        emit({"type": "result", **result})
        return None

    def bridge_reply(self):
        """Résultat d'un outil, renvoyé par l'API au code qui l'attend."""
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_REPLY_BYTES:
            return self.reply(413, {"error": "too_large"})
        try:
            body = json.loads(self.rfile.read(length))
            run_id, call_id, content, is_error = body["run"], body["id"], body["content"], body["isError"]
            if not (isinstance(run_id, str) and RUN_ID.match(run_id) and isinstance(call_id, int) and not isinstance(call_id, bool)):
                raise ValueError("reply")
            if not isinstance(content, str) or len(content) > MAX_REPLY_CHARS or not isinstance(is_error, bool):
                raise ValueError("reply")
        except (ValueError, KeyError, TypeError):
            return self.reply(400, {"error": "invalid_request"})
        with BRIDGES_LOCK:
            bridge = BRIDGES.get(run_id)
        # Seulement un appel réellement demandé par le code, et une seule fois.
        if bridge is None:
            return self.reply(404, {"error": "not_found"})
        with bridge["lock"]:
            expected = call_id in bridge["pending"]
            bridge["pending"].discard(call_id)
        if not expected:
            return self.reply(404, {"error": "not_found"})
        if not answer(bridge, content, is_error, call_id):
            return self.reply(410, {"error": "gone"})
        self.send_response(204)
        self.end_headers()
        return None

    def log_message(self, format, *args):
        # Journal minimal : jamais le code ni ses sorties.
        print(f"{self.command} {self.path} {args[1] if len(args) > 1 else ''}", flush=True)


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


ISOLATION = isolation()


def main():
    if REQUIRE_GVISOR and ISOLATION != "gvisor":
        print("Refus de démarrer : gVisor exigé (SANDBOX_REQUIRE_GVISOR=true) mais absent. Lancer le conteneur avec le runtime runsc.", flush=True)
        raise SystemExit(1)
    os.makedirs(os.path.dirname(SOCKET_PATH), exist_ok=True)
    if os.path.exists(SOCKET_PATH):
        os.unlink(SOCKET_PATH)
    server = Server(SOCKET_PATH, Handler)
    # Socket réservé au groupe de l'API : le code exécuté (autre utilisateur) ne peut pas s'y connecter.
    os.chown(SOCKET_PATH, 0, grp.getgrnam(SOCKET_GROUP).gr_gid)
    os.chmod(SOCKET_PATH, 0o660)
    print(f"Bac à sable prêt sur {SOCKET_PATH} (isolation : {ISOLATION})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
