"""
B12 - Classement de documents biomedicaux (TALN, Groupe 2, Équipe 12)
Code commun aux expériences de la partie 4 et à l'interface web.

La logique est celle de B12_partie2.ipynb et B12_partie3.ipynb :
chargement, prétraitements A et B, BM25, PRF, recherche dense, Rocchio,
hybrides, reranking, nDCG@10 et Recall@k.
"""
import collections
import csv
import hashlib
import json
import math
import os
import re
from pathlib import Path

# Les threads de numpy et de PyTorch se gênent : un seul suffit à numpy. À fixer avant son import.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import numpy as np  # noqa: E402

RACINE = Path(__file__).resolve().parent.parent
DATA = RACINE / "datasets" / "nfcorpus"

# Modèles denses : nom, fichier de cache, préfixe ajouté à la requête, taille de lot
MODELES = {
    "MiniLM": dict(name="sentence-transformers/all-MiniLM-L6-v2", cache="embeddings_minilm.npy",
                   q_prefix="", batch_size=64),
    "BGE":    dict(name="BAAI/bge-small-en-v1.5", cache="embeddings_bge.npy",
                   q_prefix="Represent this sentence for searching relevant passages: ", batch_size=32),
}
RERANKER = "cross-encoder/ms-marco-MiniLM-L-6-v2"
RERANK_K = 50

# Réglages retenus sur dev (parties 2 et 3, variante B confirmée sur dev en partie 4)
ALPHA_P2 = 0.7                                       # B12_partie2, section 5
PRF = (5, 20, 0.3)                                   # fb_docs, fb_terms, beta : B12_partie3, section 2
ROCCHIO = {"MiniLM": (3, 0.5), "BGE": (5, 0.3)}      # fb_docs, gamma : B12_partie3, section 4
ALPHA_P3 = 0.8                                       # B12_partie3, section 5

SYSTEME_FINAL = "Hybride partie 3"
METHODES = [
    "BM25 (A)", "BM25 (B)", "BM25 (B) + PRF",
    "Dense MiniLM", "Dense BGE", "Dense BGE + Rocchio",
    "Hybride partie 2", "Hybride partie 2 + reranking", SYSTEME_FINAL,
]


# --- Chargement -------------------------------------------------------------
def load_corpus():
    corpus = {}
    with open(DATA / "corpus.jsonl", encoding="utf-8") as f:
        for line in f:
            d = json.loads(line)
            corpus[d["_id"]] = {"title": d.get("title", ""), "text": d["text"]}
    return corpus


def load_queries():
    with open(DATA / "queries.jsonl", encoding="utf-8") as f:
        return {d["_id"]: d["text"] for d in map(json.loads, f)}


def load_qrels(split):
    qrels = collections.defaultdict(dict)
    with open(DATA / "qrels" / f"{split}.tsv", encoding="utf-8") as f:
        r = csv.reader(f, delimiter="\t")
        next(r)
        for q, d, s in r:
            qrels[q][d] = int(s)
    return dict(qrels)


def load_paraphrases():
    with open(RACINE / "paraphrases.csv", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


# --- Mesures (gains = scores de pertinence 1/2) -----------------------------
def ndcg_at(ranked, rel, k=10):
    dcg = sum(rel.get(d, 0) / math.log2(i + 2) for i, d in enumerate(ranked[:k]))
    idcg = sum(g / math.log2(i + 2) for i, g in enumerate(sorted(rel.values(), reverse=True)[:k]))
    return dcg / idcg if idcg else 0.0


def recall_at(ranked, rel, k):
    return len(set(ranked[:k]) & set(rel)) / len(rel)


def evaluate(run, qrels):
    """run : {qid: [doc_id classés]} -> moyennes + nDCG@10 par requête"""
    per_q = {q: ndcg_at(run[q], qrels[q]) for q in run}
    return {
        "nDCG@10":    round(float(np.mean(list(per_q.values()))), 4),
        "Recall@10":  round(float(np.mean([recall_at(run[q], qrels[q], 10) for q in run])), 4),
        "Recall@100": round(float(np.mean([recall_at(run[q], qrels[q], 100) for q in run])), 4),
    }, per_q


# --- Prétraitement ----------------------------------------------------------
def _stopwords():
    from nltk.corpus import stopwords
    try:
        return set(stopwords.words("english"))
    except LookupError:
        import nltk
        nltk.download("stopwords", quiet=True)
        return set(stopwords.words("english"))


from nltk.stem import PorterStemmer  # noqa: E402

STOP = _stopwords()
NEG = {"no", "not", "nor", "without", "against"} | {
    w for w in STOP if w.endswith("n't") or (w.endswith("n") and w + "'t" in STOP)}
STOP_KEEP_NEG = STOP - NEG
_stem = PorterStemmer().stem


def tokenize(text):
    text = re.sub(r"https?://\S+", " ", text.lower()).replace("\u2019", "'")
    return re.findall(r"[a-z0-9]+(?:[-'][a-z0-9]+)*", text)


def variant_A(text):
    return [t for t in tokenize(text) if t not in STOP_KEEP_NEG]


def variant_B(text):
    return [_stem(t) for t in variant_A(text)]


VARIANTES = {"A": variant_A, "B": variant_B}


# --- Outils sur les scores --------------------------------------------------
def minmax(s):
    lo, hi = s.min(), s.max()
    return (s - lo) / (hi - lo) if hi > lo else np.zeros_like(s)


def _charger_modele(classe, nom):
    """Utilise la copie locale du modèle ; ne le télécharge que s'il est absent."""
    try:
        return classe(nom, local_files_only=True)
    except Exception:
        return classe(nom)


def empreinte(nom_modele, docs_txt):
    """Identifie un couple (modèle, corpus) : change dès que l'un des deux change."""
    h = hashlib.sha256(nom_modele.encode("utf-8"))
    for t in docs_txt:
        h.update(b"\0" + t.encode("utf-8"))
    return h.hexdigest()


def charger_embeddings(cle, model, docs_txt, dossier=RACINE):
    """Lit les embeddings en cache, ou les recalcule si le modèle ou le corpus a changé."""
    cfg = MODELES[cle]
    cache = Path(dossier) / cfg["cache"]
    fiche = cache.with_suffix(".json")
    attendu = empreinte(cfg["name"], docs_txt)
    if cache.exists() and fiche.exists():
        if json.loads(fiche.read_text(encoding="utf-8")).get("empreinte") == attendu:
            return np.load(cache)
    emb = model.encode(docs_txt, batch_size=cfg["batch_size"], show_progress_bar=False,
                       normalize_embeddings=True)
    np.save(cache, emb)
    fiche.write_text(json.dumps({"modele": cfg["name"], "documents": len(docs_txt), "empreinte": attendu},
                                indent=2), encoding="utf-8")
    return emb


# --- Moteur -----------------------------------------------------------------
class Moteur:
    """Regroupe le corpus, les index et les modèles. Chaque élément est chargé une seule fois."""

    def __init__(self):
        from rank_bm25 import BM25Okapi
        self.corpus = load_corpus()
        self.doc_ids = list(self.corpus)
        self.docs_txt = [self.corpus[d]["title"] + " " + self.corpus[d]["text"] for d in self.doc_ids]
        self.doc_index = {d: i for i, d in enumerate(self.doc_ids)}
        self.tokens = {v: [prep(t) for t in self.docs_txt] for v, prep in VARIANTES.items()}
        self.bm25 = {v: BM25Okapi(toks) for v, toks in self.tokens.items()}
        n = len(self.doc_ids)
        self.idf = {}
        for v, toks in self.tokens.items():
            df = collections.Counter(w for t in toks for w in set(t))
            self.idf[v] = {w: math.log(n / c) for w, c in df.items()}
        self._dense = {}
        self._reranker = None

    def charger_modeles(self):
        for cle in MODELES:
            self.dense(cle)
        self.reranker()

    # Classement
    def top_k(self, scores, k=100):
        idx = np.argpartition(-scores, k)[:k]
        return [self.doc_ids[i] for i in idx[np.argsort(-scores[idx])]]

    # Recherche lexicale
    def bm25_scores(self, query, v="B"):
        return self.bm25[v].get_scores(VARIANTES[v](query))

    def expansion_terms(self, q_tokens, first_scores, fb_docs, fb_terms, v="B"):
        weights = collections.Counter()
        for i in np.argsort(-first_scores)[:fb_docs]:
            toks = self.tokens[v][i]
            for w, c in collections.Counter(toks).items():
                if w not in q_tokens and len(w) > 2 and not w.isdigit():
                    weights[w] += (c / len(toks)) * self.idf[v][w]
        return [w for w, _ in weights.most_common(fb_terms)]

    def bm25_prf_scores(self, query, fb_docs=PRF[0], fb_terms=PRF[1], beta=PRF[2], v="B"):
        qt = VARIANTES[v](query)
        s0 = self.bm25[v].get_scores(qt)
        if s0.max() == 0:                  # aucun terme reconnu : pas de feedback possible
            return s0
        exp = self.expansion_terms(set(qt), s0, fb_docs, fb_terms, v)
        return s0 + beta * self.bm25[v].get_scores(exp) / max(len(exp), 1) * len(qt)

    # Recherche dense
    def dense(self, cle):
        if cle not in self._dense:
            from sentence_transformers import SentenceTransformer
            model = _charger_modele(SentenceTransformer, MODELES[cle]["name"])
            self._dense[cle] = (model, charger_embeddings(cle, model, self.docs_txt))
        return self._dense[cle]

    def q_vec(self, cle, query):
        return self.dense(cle)[0].encode([MODELES[cle]["q_prefix"] + query], normalize_embeddings=True,
                                         show_progress_bar=False)[0]

    def dense_scores(self, cle, query):
        return self.dense(cle)[1] @ self.q_vec(cle, query)

    def dense_prf_scores(self, cle, query, fb_docs=None, gamma=None):
        fb_docs = ROCCHIO[cle][0] if fb_docs is None else fb_docs
        gamma = ROCCHIO[cle][1] if gamma is None else gamma
        emb, qv = self.dense(cle)[1], self.q_vec(cle, query)
        v = qv + gamma * emb[np.argsort(-(emb @ qv))[:fb_docs]].mean(axis=0)
        return emb @ (v / np.linalg.norm(v))

    # Fusion
    def hybride_p2(self, query, alpha=ALPHA_P2):
        return alpha * minmax(self.dense_scores("MiniLM", query)) + (1 - alpha) * minmax(self.bm25_scores(query))

    def hybride_p3(self, query, alpha=ALPHA_P3):
        return alpha * minmax(self.dense_prf_scores("BGE", query)) + (1 - alpha) * minmax(self.bm25_prf_scores(query))

    # Reranking
    def reranker(self):
        if self._reranker is None:
            from sentence_transformers import CrossEncoder
            self._reranker = _charger_modele(CrossEncoder, RERANKER)
        return self._reranker

    def rerank(self, query, candidates, k=RERANK_K):
        """Reclasse les k premiers documents ; renvoie le classement et les scores du cross-encoder."""
        cand = candidates[:k]
        s = self.reranker().predict([(query, self.docs_txt[self.doc_index[d]][:2000]) for d in cand],
                                    batch_size=32, show_progress_bar=False)
        order = np.argsort(-s)
        return [cand[i] for i in order] + candidates[k:], [float(s[i]) for i in order]

    # Accès par nom de méthode
    def scores(self, methode, query):
        return {
            "BM25 (A)":            lambda: self.bm25_scores(query, "A"),
            "BM25 (B)":            lambda: self.bm25_scores(query, "B"),
            "BM25 (B) + PRF":      lambda: self.bm25_prf_scores(query),
            "Dense MiniLM":        lambda: self.dense_scores("MiniLM", query),
            "Dense BGE":           lambda: self.dense_scores("BGE", query),
            "Dense BGE + Rocchio": lambda: self.dense_prf_scores("BGE", query),
            "Hybride partie 2":    lambda: self.hybride_p2(query),
            SYSTEME_FINAL:         lambda: self.hybride_p3(query),
        }[methode]()

    def classer(self, methode, query, k=100):
        """Classement complet, utilisé pour les mesures."""
        if methode == "Hybride partie 2 + reranking":
            return self.rerank(query, self.top_k(self.hybride_p2(query), k))[0]
        return self.top_k(self.scores(methode, query), k)

    def rechercher(self, methode, query, k=10):
        """Résultats à afficher : [(doc_id, score)]. Avec BM25, les documents de score nul sont écartés."""
        if methode == "Hybride partie 2 + reranking":
            ranked, s = self.rerank(query, self.top_k(self.hybride_p2(query)))
            return list(zip(ranked, s))[:k]
        s = self.scores(methode, query)
        res = [(d, float(s[self.doc_index[d]])) for d in self.top_k(s, max(k, 100))[:k]]
        if methode.startswith("BM25"):
            res = [(d, x) for d, x in res if x > 0]
        return res
