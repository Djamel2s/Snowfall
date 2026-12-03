"""Mode code : appeler les outils de l'agent depuis un programme.

    from snowfall_tools import tools, ToolError
    texte = tools.web_search(query="prix du cuivre")

Chaque appel part au serveur du bac à sable par un tube propre à cette
exécution, puis à l'API, qui exécute l'outil avec ses contrôles et renvoie le
résultat (un texte). Aucun réseau ici : le programme ne voit que ce texte.
"""

import json
import os

__all__ = ["tools", "call", "parallel", "available", "ToolError"]


class ToolError(Exception):
    """L'outil a échoué, ou l'appel a été refusé (outil non permis, limite, règle de deux)."""


_FDS = os.environ.get("SNOWFALL_TOOLS_FDS", "")
_NAMES = tuple(name for name in os.environ.get("SNOWFALL_TOOLS", "").split(",") if name)
_channel = {"out": None, "in": None, "next": 0}


def available():
    """Outils appelables par ce programme."""
    return list(_NAMES)


def _open():
    if _channel["out"] is None:
        if not _FDS:
            raise ToolError("Outils indisponibles : ce programme ne tourne pas en Mode code.")
        calls, answers = (int(value) for value in _FDS.split(","))
        _channel["out"] = os.fdopen(calls, "w", encoding="utf-8", buffering=1)
        _channel["in"] = os.fdopen(answers, "r", encoding="utf-8")
    return _channel["out"], _channel["in"]


def call(name, arguments=None, **kwargs):
    """Appelle l'outil `name` avec ses arguments ; renvoie son résultat (texte)."""
    if name not in _NAMES:
        raise ToolError(f"Outil inconnu ou non permis : {name}. Outils : {', '.join(_NAMES) or 'aucun'}.")
    writer, reader = _open()
    _channel["next"] += 1
    payload = dict(arguments or {})
    payload.update(kwargs)
    writer.write(json.dumps({"id": _channel["next"], "name": name, "args": payload}) + "\n")
    writer.flush()
    line = reader.readline()
    if not line:
        raise ToolError("Le canal des outils est fermé.")
    reply = json.loads(line)
    if reply.get("isError"):
        raise ToolError(str(reply.get("content", "")))
    return str(reply.get("content", ""))


MAX_GROUP = 10


def parallel(*calls):
    """Appelle plusieurs outils ENSEMBLE, avant d'en lire un seul résultat.

        comptes, tickets = parallel(("crm_list", {}), ("jira_list", {"status": "ouvert"}))

    Renvoie les résultats dans l'ordre ; un appel qui échoue y figure comme une
    ToolError (elle n'est pas levée). Les arguments sont tous fixés avant toute
    lecture : l'API peut donc les juger comme des appels indépendants (règle de
    deux), ce qu'elle ne peut pas faire pour des appels faits l'un après l'autre.
    """
    if not 2 <= len(calls) <= MAX_GROUP:
        raise ToolError(f"parallel() prend de 2 à {MAX_GROUP} appels.")
    requests = []
    for item in calls:
        if not isinstance(item, (tuple, list)) or not 1 <= len(item) <= 2 or not isinstance(item[0], str):
            raise ToolError('Chaque appel est un couple ("nom", {arguments}).')
        name, arguments = item[0], (item[1] if len(item) == 2 else {}) or {}
        if name not in _NAMES:
            raise ToolError(f"Outil inconnu ou non permis : {name}. Outils : {', '.join(_NAMES) or 'aucun'}.")
        if not isinstance(arguments, dict):
            raise ToolError(f"Arguments de {name} : un dictionnaire.")
        requests.append((name, dict(arguments)))
    writer, reader = _open()
    _channel["group"] = _channel.get("group", 0) + 1
    ids = []
    # Tout est écrit d'abord ; aucune réponse n'arrive avant le dernier appel du groupe.
    for name, arguments in requests:
        _channel["next"] += 1
        ids.append(_channel["next"])
        writer.write(json.dumps({"id": _channel["next"], "name": name, "args": arguments, "group": _channel["group"], "size": len(requests)}) + "\n")
    writer.flush()
    replies = {}
    while len(replies) < len(ids):
        line = reader.readline()
        if not line:
            raise ToolError("Le canal des outils est fermé.")
        reply = json.loads(line)
        replies[reply.get("id")] = reply
    results = []
    for call_id in ids:
        reply = replies.get(call_id, {"isError": True, "content": "Pas de réponse."})
        content = str(reply.get("content", ""))
        results.append(ToolError(content) if reply.get("isError") else content)
    return results


class _Tools:
    """tools.NOM(argument=valeur) : raccourci de call("NOM", argument=valeur)."""

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return lambda arguments=None, **kwargs: call(name, arguments, **kwargs)

    def __dir__(self):
        return list(_NAMES)


tools = _Tools()
