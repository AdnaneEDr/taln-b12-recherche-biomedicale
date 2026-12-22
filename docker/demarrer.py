"""
B12 - Démarrage dans Docker.
Premier lancement : télécharge données et modèles avec setup_b12.py.
Les embeddings sont fournis dans l'image ; ils ne sont recalculés que si le corpus ou le modèle change.
Lancements suivants : tout est relu depuis le volume /donnees, sans connexion.
"""
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

PROJET = Path(__file__).resolve().parent.parent
DONNEES = Path("/donnees")
TEMOIN = DONNEES / ".telechargement_complet"
PAUSE = 10                  # secondes entre deux messages d'avancement
SANS_PROGRES = 5 * 60       # au-delà, le téléchargement est considéré comme bloqué
RELANCER = "relancez la même commande : docker compose up --build"

MOTS_VIDES = "from nltk.corpus import stopwords; stopwords.words('english')"
EMBEDDINGS = "from src.recherche import Moteur; Moteur().dense('{}')"


def dire(texte):
    print(f"[B12] {texte}", flush=True)


def abandonner(titre, conseil, detail=""):
    dire("")
    dire(f"ÉCHEC : {titre}")
    if detail:
        dire(f"Détail : {detail}")
    dire(conseil)
    sys.exit(1)


def taille(dossier):
    """Octets occupés sur le disque, fichiers en cours de téléchargement compris."""
    total = 0
    for racine, _, fichiers in os.walk(dossier):
        for f in fichiers:
            try:
                total += os.lstat(os.path.join(racine, f)).st_blocks * 512
            except FileNotFoundError:      # fichier temporaire déjà renommé
                pass
    return total


def executer(commande, suivi=None, **env):
    """Lance une commande en affichant l'avancement. Renvoie None, ou la dernière ligne d'erreur."""
    debut = progres = message = time.monotonic()
    vu = taille(DONNEES)
    with tempfile.TemporaryFile() as erreurs:
        p = subprocess.Popen(commande, cwd=PROJET, stdout=subprocess.DEVNULL, stderr=erreurs,
                             env={**os.environ, **env})
        while True:
            try:
                p.wait(timeout=1)
                break
            except subprocess.TimeoutExpired:
                pass
            t = time.monotonic()
            if t - message < PAUSE:
                continue
            message = t
            octets = taille(DONNEES)
            if octets != vu:
                vu, progres = octets, t
            recu = f"{octets / 1e6:.0f} Mo sur le disque, " if suivi else ""
            dire(f"      {recu}{t - debut:.0f} s")
            if suivi and t - progres > SANS_PROGRES:
                p.kill()
                p.wait()
                return f"aucune donnée reçue depuis {SANS_PROGRES // 60} minutes"
        if p.returncode == 0:
            return None
        erreurs.seek(0)
        lignes = erreurs.read().decode("utf-8", "replace").strip().splitlines()
        return lignes[-1][:300] if lignes else f"code de sortie {p.returncode}"


def telecharger():
    if TEMOIN.exists() and (DONNEES / "datasets/nfcorpus/corpus.jsonl").exists():
        dire("1/3  Données et modèles déjà présents, aucun téléchargement")
        return
    dire("1/3  Téléchargement des données et des modèles (premier lancement)")
    TEMOIN.unlink(missing_ok=True)
    # Une archive coupée en route serait gardée telle quelle : on repart de zéro pour ces petits fichiers.
    # Les modèles, plus lourds, sont conservés et complétés.
    for d in ("datasets", "nltk"):
        shutil.rmtree(DONNEES / d, ignore_errors=True)
        (DONNEES / d).mkdir()
    erreur = executer([sys.executable, "setup_b12.py"], suivi=True,
                      HF_HUB_DISABLE_XET="1",      # HTTP simple : écrit au fil de l'eau, donc suivi et reprise fiables
                      HF_HUB_DISABLE_PROGRESS_BARS="1", HF_HUB_VERBOSITY="error", TQDM_DISABLE="1")
    # nltk ne signale pas ses propres échecs
    if erreur is None and executer([sys.executable, "-c", MOTS_VIDES]) is not None:
        erreur = "la liste de mots vides de NLTK n'a pas été reçue"
    if erreur:
        abandonner("le téléchargement a échoué ou s'est interrompu.",
                   f"Vérifiez la connexion internet et l'espace disque, puis {RELANCER}", erreur)
    TEMOIN.touch()
    dire("      Téléchargement terminé")


def embeddings_a_recalculer():
    """Compare l'empreinte (modèle, corpus) enregistrée avec celle du corpus présent."""
    from src import recherche as r

    corpus = r.load_corpus().values()
    textes = [d["title"] + " " + d["text"] for d in corpus]
    absents = []
    for cle, cfg in r.MODELES.items():
        cache = PROJET / cfg["cache"]
        fiche = cache.with_suffix(".json")
        connue = json.loads(fiche.read_text(encoding="utf-8")).get("empreinte") if fiche.exists() else None
        if not cache.exists() or connue != r.empreinte(cfg["name"], textes):
            absents.append(cle)
    return absents


def preparer_embeddings():
    absents = embeddings_a_recalculer()
    if not absents:
        dire("2/3  Embeddings fournis et valides, aucun calcul")
        return
    dire("2/3  Corpus ou modèle modifié : calcul des embeddings (une dizaine de minutes)")
    for cle in absents:
        dire(f"      Modèle {cle}")
        erreur = executer([sys.executable, "-c", EMBEDDINGS.format(cle)])
        if erreur:
            abandonner("le calcul des embeddings n'a pas abouti.",
                       f"Vérifiez que Docker dispose d'au moins 4 Go de mémoire, puis {RELANCER}", erreur)


def lancer_interface():
    import uvicorn

    class Serveur(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets=sockets)
            if self.started:
                dire("")
                dire(f"Interface prête. Ouvrez http://localhost:{os.environ.get('B12_PORT', '8000')}")

    dire("3/3  Chargement des modèles et de l'interface")
    serveur = Serveur(uvicorn.Config("app.main:app", host="0.0.0.0", port=8000, log_level="warning", access_log=False))
    serveur.run()
    if not serveur.started:
        abandonner("l'interface n'a pas démarré.",
                   "Si l'erreur persiste, supprimez les données avec « docker compose down -v », puis relancez.")


def arreter(*_):
    dire("Arrêt demandé. Au prochain lancement, la préparation reprendra.")
    sys.exit(0)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, arreter)
    signal.signal(signal.SIGINT, arreter)
    telecharger()
    # Tout est sur place : plus aucune requête vers l'extérieur
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = os.environ["TQDM_DISABLE"] = "1"
    preparer_embeddings()
    lancer_interface()
