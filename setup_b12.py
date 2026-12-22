"""
B12 - Classement de documents biomedicaux (TALN, Groupe 2)
Downloads everything the project needs:
  1. NFCorpus (BEIR): corpus, queries, qrels
  2. Pretrained models: dense retrievers (MiniLM, BGE) + cross-encoder (for reranking)
  3. NLTK stopwords (for preprocessing)

Run once:  pip install -r requirements.txt  then  python setup_b12.py
In Colab:  !pip install -q beir rank_bm25 sentence-transformers  then run this file's code.
"""
import os

# 1. Dataset ---------------------------------------------------------------
from beir import util
from beir.datasets.data_loader import GenericDataLoader

url = "https://public.ukp.informatik.tu-darmstadt.de/thakur/BEIR/datasets/nfcorpus.zip"
data_path = util.download_and_unzip(url, "datasets")
print("Dataset saved in:", os.path.abspath(data_path))

corpus, queries, qrels = GenericDataLoader(data_folder=data_path).load(split="test")
print(f"Documents: {len(corpus)} | Test queries: {len(queries)} | Queries with judgments: {len(qrels)}")

# Quick look at one example (useful for section 6 of the report)
qid = next(iter(queries))
print("\nExample query:", qid, "->", queries[qid])
for doc_id, score in list(qrels[qid].items())[:3]:
    print(f"  relevant doc {doc_id} (score {score}):", corpus[doc_id]["title"])

# 2. Pretrained models (downloaded once, then cached) ----------------------
from sentence_transformers import SentenceTransformer, CrossEncoder

SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2")   # dense search
SentenceTransformer("BAAI/bge-small-en-v1.5")                    # dense search (final system)
CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")             # reranking (pair extension)
print("\nModels downloaded.")

# 3. NLTK resources for preprocessing --------------------------------------
import nltk
nltk.download("stopwords", quiet=True)
nltk.download("punkt", quiet=True)
print("NLTK resources downloaded. Setup complete.")
