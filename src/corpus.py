"""
B12 - Description du corpus, lue par l'interface.
Compte les mots des documents et des requêtes, et la taille des partitions. Aucun modèle n'est utilisé.
Régénérer les quatre CSV : python -m src.corpus
"""
import csv

import numpy as np

from src import recherche as r

LARGEUR_CLASSE = 25                                   # mots, comme l'histogramme de B12_starter
GROUPES = [("1 mot", 1, 1), ("2 mots", 2, 2), ("3-4 mots", 3, 4), ("5+ mots", 5, None)]      # B12_partie2, section 9


def longueurs_documents():
    """Nombre de mots de chaque document, titre non compté."""
    return np.array([len(d["text"].split()) for d in r.load_corpus().values()])


def tableaux():
    mots = longueurs_documents()
    bornes = np.arange(0, mots.max() + LARGEUR_CLASSE + 1, LARGEUR_CLASSE)
    effectifs, _ = np.histogram(mots, bins=bornes)
    q1, mediane, q3 = np.percentile(mots, [25, 50, 75])
    qrels = {jeu: r.load_qrels(jeu) for jeu in ("train", "dev", "test")}
    queries = r.load_queries()
    requetes = [len(queries[q].split()) for q in qrels["test"]]
    return {
        "resultats_corpus_longueurs.csv": [("Début", "Fin", "Documents"),
                                           *((int(a), int(b), int(n)) for a, b, n in zip(bornes, bornes[1:], effectifs))],
        "resultats_corpus_resume.csv": [("Mesure", "Valeur"), ("Documents", len(mots)), ("Premier quartile", float(q1)),
                                        ("Médiane", float(mediane)), ("Troisième quartile", float(q3)),
                                        ("Maximum", int(mots.max()))],
        "resultats_corpus_partitions.csv": [("Partition", "Requêtes", "Jugements"),
                                            *((jeu, len(q), sum(map(len, q.values()))) for jeu, q in qrels.items())],
        "resultats_corpus_requetes.csv": [("Longueur", "Requêtes"),
                                          *((nom, sum(a <= n and (b is None or n <= b) for n in requetes)) for nom, a, b in GROUPES)],
    }


if __name__ == "__main__":
    for nom, lignes in tableaux().items():
        with open(r.RACINE / nom, "w", encoding="utf-8", newline="") as f:
            csv.writer(f, lineterminator="\n").writerows(lignes)
        print(nom)
