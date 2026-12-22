"""Tests du module de recherche et de l'interface. Lancement : pytest"""
import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import main
from src import recherche as r


@pytest.fixture(scope="module")
def client():
    with TestClient(main.app, raise_server_exceptions=False) as c:
        yield c


@pytest.fixture(scope="module")
def moteur(client):
    return main.etat["moteur"]


# --- Mesures, exemple calculé à la main --------------------------------------
# Pertinents : a (2), b (1), c (1). Classement : b, x, a.
# DCG  = 1/log2(2) + 0 + 2/log2(4) = 2
# IDCG = 2/log2(2) + 1/log2(3) + 1/log2(4) = 2,5 + 1/log2(3)
def test_ndcg_a_la_main():
    rel = {"a": 2, "b": 1, "c": 1}
    assert r.ndcg_at(["b", "x", "a"], rel) == pytest.approx(2 / (2.5 + 1 / math.log2(3)))
    assert r.ndcg_at(["a", "b", "c"], rel) == pytest.approx(1)
    assert r.ndcg_at(["x", "y"], rel) == 0


def test_ndcg_ignore_apres_10():
    assert r.ndcg_at([f"x{i}" for i in range(10)] + ["a"], {"a": 1}) == 0


def test_recall_a_la_main():
    rel = {"a": 2, "b": 1, "c": 1}
    assert r.recall_at(["b", "x", "a"], rel, 3) == pytest.approx(2 / 3)
    assert r.recall_at(["b", "x", "a"], rel, 1) == pytest.approx(1 / 3)


# --- Prétraitement et cache ---------------------------------------------------
def test_pretraitement_garde_les_negations():
    assert r.variant_A("Didn't the diet work without sugar?") == ["didn't", "diet", "work", "without", "sugar"]
    assert r.variant_B("avocados") == ["avocado"]


def test_cache_recalcule_si_le_corpus_ou_le_modele_change(tmp_path, monkeypatch):
    class Faux:
        appels = 0

        def encode(self, textes, **_):
            self.appels += 1
            return np.ones((len(textes), 2), dtype="float32")

    m = Faux()
    r.charger_embeddings("MiniLM", m, ["un"], tmp_path)
    r.charger_embeddings("MiniLM", m, ["un"], tmp_path)
    assert m.appels == 1
    assert len(r.charger_embeddings("MiniLM", m, ["un", "deux"], tmp_path)) == 2
    assert m.appels == 2
    monkeypatch.setitem(r.MODELES["MiniLM"], "name", "autre-modele")
    r.charger_embeddings("MiniLM", m, ["un", "deux"], tmp_path)
    assert m.appels == 3


# --- Recherche ----------------------------------------------------------------
@pytest.mark.parametrize("methode", r.METHODES)
def test_recherche_avec_chaque_methode(client, methode):
    rep = client.post("/api/recherche", json={"requete": "prostate cancer", "methode": methode, "k": 5})
    assert rep.status_code == 200
    res = rep.json()["resultats"]
    assert [d["rang"] for d in res] == [1, 2, 3, 4, 5]
    assert len({d["id"] for d in res}) == 5
    scores = [d["score"] for d in res]
    assert scores == sorted(scores, reverse=True)


@pytest.mark.parametrize("methode", [m for m in r.METHODES if m.startswith("BM25")])
def test_bm25_sans_correspondance(client, moteur, methode):
    rep = client.post("/api/recherche", json={"requete": "zzqxw", "methode": methode})
    assert rep.status_code == 200 and rep.json()["resultats"] == []
    assert len(moteur.classer(methode, "zzqxw")) == 100      # le calcul des mesures reste inchangé


@pytest.mark.parametrize("requete", ["", "   ", "a" * (main.LONGUEUR_MAX + 1)])
def test_requete_vide_ou_trop_longue(client, requete):
    rep = client.post("/api/recherche", json={"requete": requete})
    assert rep.status_code == 400 and rep.json()["erreur"]


def test_parametres_invalides(client):
    assert client.post("/api/recherche", json={"requete": "BPH", "methode": "inconnue"}).status_code == 422


def test_erreur_serveur(client, moteur, monkeypatch):
    def panne(*_):
        raise RuntimeError("panne")
    monkeypatch.setattr(moteur, "rechercher", panne)
    rep = client.post("/api/recherche", json={"requete": "BPH"})
    assert rep.status_code == 500 and "panne" not in rep.text


def test_jugements_de_test(client):
    rep = client.post("/api/recherche", json={"requete": "bph"}).json()
    assert rep["jugements"] == {"qid": "PLAIN-741", "total": 19}
    assert client.post("/api/recherche", json={"requete": "enlarged prostate"}).json()["jugements"] is None


# --- Vues de résultats --------------------------------------------------------
def test_resultats_viennent_des_csv(client):
    rep = client.get("/api/resultats").json()
    assert [s["Méthode"] for s in rep["synthese"]] == r.METHODES
    assert rep["synthese"] == main.lire_csv("resultats_synthese.csv")


def test_paraphrases(client):
    rep = client.get("/api/paraphrases").json()
    assert len(rep["paires"]) == 28
    assert all(set(p["scores"]) == set(r.METHODES) for p in rep["paires"])
