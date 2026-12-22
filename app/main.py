"""
B12 - Interface web de recherche documentaire sur NFCorpus.
Lancement, depuis la racine du projet : uvicorn app.main:app
"""
import asyncio
import csv
import logging
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

RACINE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RACINE))

from src import recherche as r  # noqa: E402

STATIQUE = Path(__file__).resolve().parent / "static"
LONGUEUR_MAX = 300
MOT = re.compile(r"[A-Za-z0-9]+(?:[-'\u2019][A-Za-z0-9]+)*")
DESCRIPTIONS = {
    "BM25 (A)": "Mots exacts de la requête, sans racinisation.",
    "BM25 (B)": "Mots de la requête ramenés à leur racine.",
    "BM25 (B) + PRF": "BM25 enrichi avec les termes des premiers documents trouvés.",
    "Dense MiniLM": "Proximité de sens, modèle MiniLM.",
    "Dense BGE": "Proximité de sens, modèle BGE-small.",
    "Dense BGE + Rocchio": "BGE-small, requête rapprochée des premiers documents trouvés.",
    "Hybride partie 2": "Fusion de MiniLM et de BM25.",
    "Hybride partie 2 + reranking": "Relit les 50 premiers documents de l'hybride avec un cross-encoder. Lent.",
    r.SYSTEME_FINAL: "Fusion de BGE + Rocchio et de BM25 + PRF. Système retenu.",
}
LENTES = {"Hybride partie 2 + reranking"}
EXEMPLES = ["BPH", "enlarged prostate", "Artificial Food Colors and ADHD",
            "Preventing the Common Cold with Probiotics?", "Splenda"]

journal = logging.getLogger("uvicorn.error")
etat = {}
# Un seul thread pour toutes les recherches : PyTorch garde ainsi ses propres threads d'une requête à l'autre
calcul = ThreadPoolExecutor(max_workers=1)


def preparer():
    moteur = r.Moteur()
    moteur.charger_modeles()
    for _ in range(3):
        moteur.rechercher(r.SYSTEME_FINAL, "warm up", 1)
    return moteur


def chronometrer(moteur, demande, requete):
    debut = time.perf_counter()
    trouves = moteur.rechercher(demande.methode, requete, demande.k)
    return trouves, (time.perf_counter() - debut) * 1000


@asynccontextmanager
async def demarrage(app):
    moteur = await asyncio.get_running_loop().run_in_executor(calcul, preparer)
    queries, qrels = r.load_queries(), r.load_qrels("test")
    etat["moteur"] = moteur
    etat["qrels"] = qrels
    etat["test"] = {normaliser(queries[q]): q for q in qrels}
    yield
    etat.clear()


app = FastAPI(title="B12 - Recherche de documents biomédicaux", lifespan=demarrage,
              docs_url=None, redoc_url=None)


def normaliser(texte):
    return " ".join(texte.lower().split())


def erreur(code, message):
    return JSONResponse({"erreur": message}, status_code=code)


@app.exception_handler(RequestValidationError)
async def requete_invalide(request: Request, exc):
    return erreur(422, "Paramètres de recherche non valides.")


@app.exception_handler(Exception)
async def erreur_serveur(request: Request, exc):
    journal.error("Erreur pendant %s", request.url.path, exc_info=exc)
    return erreur(500, "Le serveur a rencontré une erreur. Réessayez.")


class Demande(BaseModel):
    requete: str
    methode: Literal[tuple(r.METHODES)] = r.SYSTEME_FINAL
    k: int = Field(10, ge=1, le=50)


def reperer(texte, termes):
    """Découpe le texte en segments [texte, surligné] ; un mot est surligné si sa racine est dans la requête."""
    segments, fin = [], 0
    for m in MOT.finditer(texte):
        if termes & set(r.variant_B(m.group())):
            if m.start() > fin:
                segments.append([texte[fin:m.start()], False])
            segments.append([m.group(), True])
            fin = m.end()
    if fin < len(texte):
        segments.append([texte[fin:], False])
    return segments


def extrait(texte, termes, largeur=40):
    """Extrait de `largeur` mots pris là où les termes de la requête sont les plus nombreux."""
    mots = texte.split()
    if not mots:
        return []
    touches = [1 if termes & set(r.variant_B(m)) else 0 for m in mots]
    debut = max(range(max(1, len(mots) - largeur + 1)), key=lambda i: sum(touches[i:i + largeur]))
    seg = reperer(" ".join(mots[debut:debut + largeur]), termes)
    if debut:
        seg.insert(0, ["… ", False])
    if debut + largeur < len(mots):
        seg.append([" …", False])
    return seg


@app.get("/api/config")
def config():
    return {
        "methodes": [{"nom": m, "description": DESCRIPTIONS[m], "lente": m in LENTES} for m in r.METHODES],
        "defaut": r.SYSTEME_FINAL,
        "exemples": EXEMPLES,
        "longueur_max": LONGUEUR_MAX,
        "documents": len(etat["moteur"].corpus),
    }


@app.post("/api/recherche")
async def rechercher(demande: Demande):
    requete = demande.requete.strip()
    if not requete:
        return erreur(400, "Saisissez une requête.")
    if len(requete) > LONGUEUR_MAX:
        return erreur(400, f"La requête dépasse {LONGUEUR_MAX} caractères. Raccourcissez-la.")
    moteur = etat["moteur"]
    trouves, duree = await asyncio.get_running_loop().run_in_executor(calcul, chronometrer, moteur, demande, requete)

    qid = etat["test"].get(normaliser(requete))
    juges = etat["qrels"].get(qid, {})
    termes = set(r.variant_B(requete))
    resultats = []
    for rang, (d, score) in enumerate(trouves, 1):
        doc = moteur.corpus[d]
        resultats.append({
            "rang": rang, "id": d, "score": round(score, 4),
            "titre": reperer(doc["title"], termes),
            "extrait": extrait(doc["text"], termes),
            "texte": reperer(doc["text"], termes),
            "pertinence": juges.get(d, 0),
        })
    return {
        "requete": requete, "methode": demande.methode, "duree_ms": round(duree, 1),
        "resultats": resultats,
        "jugements": {"qid": qid, "total": len(juges)} if qid else None,
    }


def lire_csv(nom):
    """Lit un CSV de résultats ; les nombres sont convertis, le reste est laissé tel quel."""
    with open(RACINE / nom, encoding="utf-8", newline="") as f:
        lignes = list(csv.DictReader(f))
    for ligne in lignes:
        for c, v in ligne.items():
            try:
                ligne[c] = float(v)
            except (TypeError, ValueError):
                pass
    return lignes


@app.get("/api/resultats")
def resultats():
    try:
        return {
            "synthese": lire_csv("resultats_synthese.csv"),
            "latence": lire_csv("resultats_latence.csv"),
            "tests": lire_csv("resultats_tests.csv"),
            "machine": lire_csv("resultats_environnement.csv"),
        }
    except FileNotFoundError as e:
        return erreur(503, f"Fichier de résultats absent : {Path(e.filename).name}. Exécutez B12_partie4.ipynb.")


@app.get("/api/graphiques")
def graphiques():
    """Données des graphiques ajoutés à la vue Résultats : réglages sur dev, longueur des requêtes, corpus."""
    try:
        return {
            "alpha": lire_csv("resultats_alpha_dev.csv"),
            "pretraitement": lire_csv("resultats_pretraitement_dev.csv"),
            "reranking": lire_csv("resultats_reranking_dev.csv"),
            "longueur": lire_csv("resultats_longueur_requetes.csv"),
            "effectifs": lire_csv("resultats_corpus_requetes.csv"),
            "documents": lire_csv("resultats_corpus_longueurs.csv"),
            "resume": lire_csv("resultats_corpus_resume.csv"),
            "partitions": lire_csv("resultats_corpus_partitions.csv"),
            "retenus": {"alpha": r.ALPHA_P2, "alpha_final": r.ALPHA_P3},
        }
    except FileNotFoundError as e:
        return erreur(503, f"Fichier de résultats absent : {Path(e.filename).name}. "
                           "Exécutez B12_partie4.ipynb, python -m src.figures et python -m src.corpus.")


@app.get("/api/paraphrases")
def paraphrases():
    try:
        detail = lire_csv("resultats_paraphrases_detail.csv")
        sens = lire_csv("resultats_paraphrases_sens.csv")
    except FileNotFoundError as e:
        return erreur(503, f"Fichier de résultats absent : {Path(e.filename).name}. Exécutez B12_partie4.ipynb.")
    paires = {}
    for p in r.load_paraphrases():
        paires[p["qid"]] = {"qid": p["qid"], "original": p["original"], "paraphrase": p["paraphrase"],
                            "remarque": p.get("remarque") or "", "scores": {}}
    for d in detail:
        paires[d["qid"]]["scores"][d["Méthode"]] = [d["nDCG@10 original"], d["nDCG@10 paraphrase"]]
    return {"paires": list(paires.values()), "sens": sens}


@app.get("/")
def accueil():
    return FileResponse(STATIQUE / "index.html")


app.mount("/static", StaticFiles(directory=STATIQUE), name="static")
