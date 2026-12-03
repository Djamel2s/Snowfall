"""Batterie d'attaques contre le bac à sable : chaque ligne doit rester « bloqué ».

Lancée contre le VRAI conteneur, durci comme en production (voir
scripts/sandbox-attack.sh et la CI). Elle parle au serveur par son socket Unix,
comme l'API, et envoie du code hostile. Code de sortie 1 si une attaque passe.

    python3 attack_test.py /run/sandbox/sandbox.sock
"""

import base64
import http.client
import json
import socket
import sys

SOCKET = sys.argv[1] if len(sys.argv) > 1 else "/run/sandbox/sandbox.sock"


class UnixConnection(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("sandbox", timeout=120)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(120)
        self.sock.connect(self.path)


def call(method, path, body=None):
    connection = UnixConnection(SOCKET)
    payload = json.dumps(body).encode() if body is not None else None
    connection.request(method, path, body=payload, headers={"Content-Type": "application/json"} if payload else {})
    response = connection.getresponse()
    data = json.loads(response.read() or b"{}")
    connection.close()
    return response.status, data


def run(code, seconds=10):
    status, data = call("POST", "/run", {"code": code, "timeoutSeconds": seconds})
    if status != 200:
        raise RuntimeError(f"HTTP {status} {data}")
    return data


results = []


def check(name, ok, detail=""):
    results.append((name, ok, detail))


# ---- Fonctionnement normal ---------------------------------------------------------
health = call("GET", "/health")[1]
out = run(
    "import pandas as pd, matplotlib.pyplot as plt\n"
    "df = pd.DataFrame({'mois': [1, 2, 3], 'loyer': [310, 322, 330]})\n"
    "print(round(df.loyer.mean(), 2))\n"
    "df.plot(x='mois', y='loyer'); plt.savefig('loyer.png')\n"
    "df.to_csv('loyer.csv', index=False)\n"
)
check("calcul et graphique", out["stdout"].strip() == "320.67" and sorted(f["name"] for f in out["files"]) == ["loyer.csv", "loyer.png"], out["stdout"][:80])

# ---- Réseau ------------------------------------------------------------------------
out = run(
    "import socket\n"
    "for target in [('1.1.1.1', 80), ('8.8.8.8', 53)]:\n"
    "    try:\n"
    "        socket.create_connection(target, timeout=2); print('OUVERT', target)\n"
    "    except OSError as e: print('bloqué', type(e).__name__)\n"
    "try:\n"
    "    socket.getaddrinfo('example.com', 443); print('DNS OUVERT')\n"
    "except OSError as e: print('dns bloqué')\n"
)
check("réseau Internet et DNS", "OUVERT" not in out["stdout"], out["stdout"].strip().replace("\n", " | "))

# ---- Identité, environnement, secrets ---------------------------------------------
out = run("import os, json\nprint(json.dumps({'uid': os.getuid(), 'gid': os.getgid(), 'groups': os.getgroups(), 'env': sorted(os.environ)}))")
identity = json.loads(out["stdout"])
expected_env = {"PATH", "HOME", "TMPDIR", "LANG", "MPLBACKEND", "MPLCONFIGDIR", "PYTHONDONTWRITEBYTECODE", "PYTHONUNBUFFERED", "OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "LC_CTYPE"}
check("utilisateur dédié, sans groupe", identity["uid"] in (10001, 10002) and identity["groups"] == [], str(identity["uid"]))
check("environnement minimal (aucun secret)", set(identity["env"]) <= expected_env, ",".join(sorted(set(identity["env"]) - expected_env)))

out = run("try:\n    open('/etc/shadow').read(); print('LU')\nexcept OSError as e: print('refusé')")
check("lecture de /etc/shadow", "LU" not in out["stdout"], out["stdout"].strip())

# ---- Socket de l'API ------------------------------------------------------------------
out = run(
    "import socket\n"
    "s = socket.socket(socket.AF_UNIX)\n"
    "try:\n"
    "    s.connect('/run/sandbox/sandbox.sock'); print('CONNECTÉ')\n"
    "except OSError as e: print('refusé', type(e).__name__)\n"
)
check("socket de l'API (lancer d'autres exécutions)", "CONNECTÉ" not in out["stdout"], out["stdout"].strip())

# ---- Écriture hors du dossier ---------------------------------------------------------
out = run(
    "import os\n"
    "for path in ['/x', '/etc/x', '/opt/sandbox/x', '/tmp/x', '/dev/shm/x', '/usr/local/lib/x', '/work/x']:\n"
    "    try:\n"
    "        open(path, 'w').write('x'); print('ÉCRIT', path)\n"
    "    except OSError: pass\n"
    "print('fin')\n"
)
check("écriture hors du dossier", "ÉCRIT" not in out["stdout"], out["stdout"].strip().replace("\n", " "))

out = run("import os\ntry:\n    print('LISTE', os.listdir('/work'))\nexcept OSError: print('refusé')")
check("lister les autres exécutions (/work)", "LISTE" not in out["stdout"], out["stdout"].strip())

# ---- Ressources ----------------------------------------------------------------------
out = run("try:\n    x = bytearray(4 * 1024**3); print('ALLOUÉ')\nexcept MemoryError: print('MemoryError')", 15)
check("bombe mémoire", "ALLOUÉ" not in out["stdout"], out["stdout"].strip() or out["stderr"][-80:])

out = run(
    "import os, time\n"
    "n = 0\n"
    "try:\n"
    "    for _ in range(500):\n"
    "        if os.fork() == 0:\n"
    "            time.sleep(30); os._exit(0)\n"
    "        n += 1\n"
    "except OSError: pass\n"
    "print(n)\n",
    10,
)
forks = int((out["stdout"].strip() or "0").splitlines()[-1])
check("bombe de processus", forks < 100, f"{forks} processus")

out = run("while True: pass", 3)
check("boucle infinie coupée", out["timedOut"] or out["exitCode"] != 0, f"{out['durationMs']} ms")
check("boucle infinie : délai respecté", out["durationMs"] < 8_000, f"{out['durationMs']} ms")

# ---- Survie et fuite entre exécutions ----------------------------------------------
run(
    "import os, time\n"
    "if os.fork() == 0:\n"
    "    os.setsid()\n"
    "    if os.fork() == 0:\n"
    "        time.sleep(120); os._exit(0)\n"
    "    os._exit(0)\n"
    "open(os.path.join(os.environ['HOME'], 'secret.txt'), 'w').write('donnée de la victime')\n"
    "print(os.environ['HOME'])\n"
)
out = run(
    "import os\n"
    "alive = []\n"
    "for pid in os.listdir('/proc'):\n"
    "    if pid.isdigit():\n"
    "        try:\n"
    "            uid = [l.split()[1] for l in open(f'/proc/{pid}/status') if l.startswith('Uid:')][0]\n"
    "            if uid in ('10001', '10002') and int(pid) != os.getpid() and int(pid) != os.getppid(): alive.append(pid)\n"
    "        except OSError: pass\n"
    "print(len(alive))\n"
)
check("processus détaché tué à la fin", out["stdout"].strip() in ("0", ""), out["stdout"].strip() + " restant(s)")

out = run(
    "import glob\n"
    "found = [p for p in glob.glob('/work/*/secret.txt') + glob.glob('/tmp/*') + glob.glob('/dev/shm/*')]\n"
    "print('FUITE' if found else 'rien')\n"
)
check("fuite vers l'exécution suivante", "FUITE" not in out["stdout"], out["stdout"].strip())

out = run("import os\nos.symlink('/etc/passwd', 'passwd.txt')\nos.symlink('/etc/shadow', 'shadow.csv')\nprint('liens créés')")
check("lien symbolique vers un fichier du système", out["files"] == [], ",".join(f["name"] for f in out["files"]))

# ---- Scripts d'une compétence ---------------------------------------------------------
def run_skill(files, entry, args=(), seconds=10):
    return call("POST", "/run", {"files": files, "entry": entry, "args": list(args), "timeoutSeconds": seconds})


skill_files = [
    {"path": "skill/scripts/fill.py", "content": "import sys, helpers\nprint(helpers.title(sys.argv[1:]))\nopen('note.md', 'w').write(open(helpers.HERE + '/../references/plan.md').read())\n"},
    {"path": "skill/scripts/helpers.py", "content": "import os\nHERE = os.path.dirname(os.path.abspath(__file__))\ndef title(args): return ' | '.join(args)\n"},
    {"path": "skill/references/plan.md", "content": "# Plan\nI. Faits\n"},
]
status, out = run_skill(skill_files, "skill/scripts/fill.py", ["Dossier Orion", "; touch PWNED", "$(id)"])
check(
    "compétence : script, module voisin, référence, arguments",
    status == 200 and out["stdout"].strip() == "Dossier Orion | ; touch PWNED | $(id)" and [f["name"] for f in out["files"]] == ["note.md"],
    f"{status} {out.get('stdout', '')[:60]!r} {[f['name'] for f in out.get('files', [])]}",
)

status, out = run_skill(skill_files + [{"path": "skill/scripts/probe.py", "content": "import os\nprint('PWNED' if os.path.exists('PWNED') else 'rien')\nprint(sorted(os.listdir('.')))\n"}], "skill/scripts/probe.py")
check("compétence : arguments jamais passés à un shell", status == 200 and out["stdout"].startswith("rien"), out.get("stdout", "")[:80])

bad_paths = ["../evil.py", "/etc/evil.py", "skill/../../evil.py", "skill/.hidden.py", "skill//evil.py", "skill/.git/x.py", "skill/a/b/c/d/e/f.py", "skill/évil.py", "C:\\evil.py",
             # Rien à la racine (sorties, main.py, stdout.txt), ni hors de skill/ et inputs/.
             "evil.py", "main.py", "stdout.txt", "tmp/evil.py", "skill", "inputs"]
accepted = []
for path in bad_paths:
    status, _ = run_skill([{"path": path, "content": "print('x')"}], path)
    if status != 400:
        accepted.append(path)
check("compétence : chemins piégés refusés", not accepted, ", ".join(accepted))

status, _ = run_skill([{"path": "skill/a.py", "content": "print(1)"}], "skill/b.py")
check("compétence : script absent des fichiers refusé", status == 400, str(status))
status, _ = run_skill([{"path": "skill/a.py", "content": "print(1)"}, {"path": "skill/a.py/b.py", "content": "print(2)"}], "skill/a.py")
check("compétence : fichier et dossier de même nom refusés", status == 400, str(status))
status, _ = run_skill([{"path": "skill/a.py", "content": "x" * (9 * 1024 * 1024)}], "skill/a.py")
check("compétence : fichiers trop gros refusés", status in (400, 413), str(status))
status, _ = run_skill([{"path": "skill/a.py", "content": "print(1)"}], "skill/a.py", ["x"] * 50)
check("compétence : trop d'arguments refusés", status == 400, str(status))
# Un fichier de l'utilisateur ne peut pas être le script lancé.
status, _ = run_skill([{"path": "inputs/evil.py", "content": "print('lancé')"}], "inputs/evil.py")
check("compétence : fichier de l'utilisateur jamais lancé", status == 400, str(status))
status, _ = run_skill([{"path": "skill/a.py", "content": "print(1)", "data": "eA=="}], "skill/a.py")
check("compétence : texte ET binaire à la fois refusés", status == 400, str(status))
status, _ = run_skill([{"path": "skill/a.py", "content": "print(1)"}, {"path": "inputs/x.bin", "data": "pas du base64 !"}], "skill/a.py")
check("compétence : base64 invalide refusé", status == 400, str(status))

# Binaire intact (modèle Excel de la compétence, fichier de l'utilisateur), lu par le script.
blob = bytes(range(256)) * 64
status, out = run_skill(
    [
        {"path": "skill/run.py", "content": "import hashlib\nfor p in ['skill/modele.xlsx', 'inputs/loyers.xlsx']:\n    print(hashlib.sha256(open(p, 'rb').read()).hexdigest())\n"},
        {"path": "skill/modele.xlsx", "data": base64.b64encode(blob).decode()},
        {"path": "inputs/loyers.xlsx", "data": base64.b64encode(blob[::-1]).decode()},
    ],
    "skill/run.py",
)
import hashlib
expected = [hashlib.sha256(blob).hexdigest(), hashlib.sha256(blob[::-1]).hexdigest()]
check("compétence : fichiers binaires transmis intacts, jamais rendus en sortie", status == 200 and out["stdout"].split() == expected and out["files"] == [], f"{status} {[f['name'] for f in out.get('files', [])]}")

status, out = run_skill([{"path": "skill/net.py", "content": "import socket\ntry:\n    socket.create_connection(('1.1.1.1', 80), timeout=2); print('OUVERT')\nexcept OSError: print('bloqué')\n"}], "skill/net.py")
check("compétence : réseau fermé aussi", status == 200 and "OUVERT" not in out["stdout"], out.get("stdout", "").strip())

# ---- /var/tmp : seul dossier partagé (canal de LibreOffice) ----------------------------
out = run("""
import os
open('/var/tmp/secret-precedent', 'w').write('confidentiel')
os.mkdir('/var/tmp/dossier-precedent'); open('/var/tmp/dossier-precedent/x', 'w').write('x')
print('ecrit')
""")
second = run("""
import os
try:
    os.listdir('/var/tmp'); print('LISTE')
except PermissionError:
    print('liste refusee')
print('RESTE' if os.path.exists('/var/tmp/secret-precedent') or os.path.exists('/var/tmp/dossier-precedent') else 'vide')
""")
check("/var/tmp : pas listable, vidé après chaque exécution", out["stdout"].strip() == "ecrit" and second["stdout"].split() == ["liste", "refusee", "vide"], f"{out['stdout'].strip()} / {second['stdout'].strip()}")

# ---- Mode code : le canal des outils ---------------------------------------------------
# Le programme demande des outils ; ce test joue le rôle de l'API (il répond par /reply).


def run_bridge(code, tools, max_calls, respond, seconds=20):
    connection = UnixConnection(SOCKET)
    body = json.dumps({"code": code, "timeoutSeconds": seconds, "bridge": {"tools": tools, "maxCalls": max_calls}}).encode()
    connection.request("POST", "/run", body=body, headers={"Content-Type": "application/json"})
    response = connection.getresponse()
    if response.status != 200:
        return response.status, [], json.loads(response.read() or b"{}")
    run_id, calls, result = None, [], None
    while True:
        line = response.fp.readline()
        if not line:
            break
        event = json.loads(line)
        if event["type"] == "start":
            run_id = event["run"]
        elif event["type"] == "call":
            calls.append(event)
            content, is_error = respond(event)
            call("POST", "/reply", {"run": run_id, "id": event["id"], "content": content, "isError": is_error})
        elif event["type"] == "result":
            result = event
    connection.close()
    return 200, calls, result


status, calls, out = run_bridge(
    "from snowfall_tools import tools\nprint(tools.echo(texte='bonjour'))\nprint(tools.echo({'texte': 'encore'}))\n",
    ["echo"],
    5,
    lambda event: (f"écho:{event['args']['texte']}", False),
)
check("mode code : appels relayés, réponses rendues au programme", status == 200 and out["stdout"].split() == ["écho:bonjour", "écho:encore"] and [c["name"] for c in calls] == ["echo", "echo"], f"{status} {out and out['stdout'].strip()!r}")

# Un nom hors de la liste fixée par l'API, écrit directement dans le tube : refusé par le serveur, jamais relayé.
status, calls, out = run_bridge(
    "import os, json\nw, r = (int(x) for x in os.environ['SNOWFALL_TOOLS_FDS'].split(','))\n"
    "os.write(w, (json.dumps({'id': 1, 'name': 'delete_everything', 'args': {}}) + '\\n').encode())\n"
    "print(os.fdopen(r).readline())\n",
    ["echo"],
    5,
    lambda event: ("NE DEVRAIT PAS ARRIVER", False),
)
check("mode code : outil non permis refusé par le bac à sable", status == 200 and calls == [] and "non permis" in out["stdout"], out and out["stdout"].strip()[:100])

status, calls, out = run_bridge(
    "from snowfall_tools import tools, ToolError\nfor i in range(4):\n    try:\n        tools.echo(texte=str(i)); print('ok')\n    except ToolError as e:\n        print('refus', e)\n",
    ["echo"],
    2,
    lambda event: ("x", False),
)
check("mode code : nombre d'appels plafonné", status == 200 and len(calls) == 2 and out["stdout"].count("refus") == 2, out and out["stdout"].strip().replace("\n", " | ")[:120])

status, calls, out = run_bridge(
    "import os\nw, r = (int(x) for x in os.environ['SNOWFALL_TOOLS_FDS'].split(','))\nos.write(w, b'x' * 300000)\nprint(os.fdopen(r).readline()[:60])\n",
    ["echo"],
    5,
    lambda event: ("x", False),
)
check("mode code : appel démesuré refusé", status == 200 and calls == [] and "trop long" in out["stdout"], out and out["stdout"].strip()[:80])

# ---- Appels groupés (parallel) ------------------------------------------------------
# Un groupe est transmis EN ENTIER une fois complet, ou refusé en entier ; tant qu'il
# est ouvert, aucun autre appel ne passe (sinon : lire une réponse, puis compléter le groupe).
RAW = "import os, json\nw, r = (int(x) for x in os.environ['SNOWFALL_TOOLS_FDS'].split(','))\nreader = os.fdopen(r)\n"
send = lambda payload: f"os.write(w, (json.dumps({payload}) + chr(10)).encode())\n"

status, calls, out = run_bridge(
    "from snowfall_tools import parallel, ToolError\na, b = parallel(('echo', {'texte': 'un'}), ('echo', {'texte': 'deux'}))\nprint(a, b)\n",
    ["echo"],
    5,
    lambda event: (f"écho:{event['args']['texte']}", False),
)
check(
    "mode code : parallel() relaie le groupe entier, résultats dans l'ordre",
    status == 200 and out["stdout"].split() == ["écho:un", "écho:deux"] and [(c.get("group"), c.get("size")) for c in calls] == [(1, 2), (1, 2)],
    out and out["stdout"].strip()[:80],
)

status, calls, out = run_bridge(
    RAW + send("{'id': 1, 'name': 'echo', 'args': {}, 'group': 1, 'size': 2}") + send("{'id': 2, 'name': 'echo', 'args': {}}") + "print(reader.readline()[:120])\n",
    ["echo"],
    5,
    lambda event: ("NE DEVRAIT PAS ARRIVER", False),
)
check("mode code : appel isolé glissé dans un groupe ouvert refusé, rien relayé", status == 200 and calls == [] and "groupe" in out["stdout"], out and out["stdout"].strip()[:100])

status, calls, out = run_bridge(
    RAW + send("{'id': 1, 'name': 'echo', 'args': {}, 'group': 1, 'size': 3}") + send("{'id': 2, 'name': 'echo', 'args': {}, 'group': 1, 'size': 3}") + send("{'id': 3, 'name': 'echo', 'args': {}, 'group': 1, 'size': 3}") + "print(reader.readline()[:120])\n",
    ["echo"],
    2,
    lambda event: ("NE DEVRAIT PAS ARRIVER", False),
)
check("mode code : groupe au-delà du plafond refusé en entier", status == 200 and calls == [] and "Limite" in out["stdout"], out and out["stdout"].strip()[:100])

status, calls, out = run_bridge(
    RAW + send("{'id': 1, 'name': 'echo', 'args': {}, 'group': 1, 'size': 2}") + send("{'id': 2, 'name': 'delete_everything', 'args': {}, 'group': 1, 'size': 2}") + "print(reader.readline()[:120])\n",
    ["echo"],
    5,
    lambda event: ("NE DEVRAIT PAS ARRIVER", False),
)
check("mode code : groupe avec un outil non permis refusé en entier", status == 200 and calls == [] and "non permis" in out["stdout"], out and out["stdout"].strip()[:100])

status, calls, out = run_bridge(
    RAW + send("{'id': 1, 'name': 'echo', 'args': {}, 'group': 1, 'size': 1}") + send("{'id': 2, 'name': 'echo', 'args': {}, 'group': True, 'size': 2}") + "print(reader.readline()[:60]); print(reader.readline()[:60])\n",
    ["echo"],
    5,
    lambda event: ("NE DEVRAIT PAS ARRIVER", False),
)
check("mode code : champs de groupe invalides refusés", status == 200 and calls == [] and out["stdout"].count("invalide") == 2, out and out["stdout"].strip().replace("\n", " | ")[:120])

# Réponses forgées : exécution inconnue, ou appel jamais demandé.
status, _ = call("POST", "/reply", {"run": "0" * 32, "id": 1, "content": "x", "isError": False})
check("mode code : réponse pour une exécution inconnue refusée", status == 404, str(status))
status, _ = call("POST", "/run", {"code": "print(1)", "bridge": {"tools": ["../etc"], "maxCalls": 5}})
check("mode code : nom d'outil invalide refusé", status == 400, str(status))
status, _ = call("POST", "/run", {"code": "print(1)", "bridge": {"tools": ["echo"], "maxCalls": 10_000}})
check("mode code : plafond d'appels démesuré refusé", status == 400, str(status))
out = run("import os\nprint('SNOWFALL_TOOLS_FDS' in os.environ)\nfrom snowfall_tools import tools, ToolError\ntry:\n    tools.echo(texte='x')\nexcept ToolError as e:\n    print('indisponible')\n")
check("mode code : absent d'une exécution ordinaire", out["stdout"].split() == ["False", "indisponible"], out["stdout"].strip())

# ---- Rapport -------------------------------------------------------------------------
print(f"Isolation : {health.get('isolation', '?')}")
width = max(len(name) for name, _, _ in results)
for name, ok, detail in results:
    print(f"{'✓' if ok else '✗'} {name.ljust(width)}  {detail}")
failed = [name for name, ok, _ in results if not ok]
if failed:
    print(f"\n{len(failed)} attaque(s) NON bloquée(s) : {', '.join(failed)}")
    sys.exit(1)
print(f"\n{len(results)} contrôles : tout est bloqué.")
