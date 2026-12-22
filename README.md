# B12 : Classement de documents biomédicaux

Projet TALN, groupe 2, équipe 12 : [Achraf Zaki](https://github.com/z-achraf) et [Adnane Edrissi](https://github.com/AdnaneEDr).

Un documentaliste pose une question en anglais, technique ou en langage courant. Le système classe 3 633 résumés d'articles de NFCorpus (BEIR) par pertinence et affiche leurs identifiants et des extraits. Le projet compare recherche lexicale, recherche dense, fusion hybride et reranking.

Outil documentaire : il ne donne pas de conseil médical.

![Schéma du système final : BM25 + PRF et BGE + Rocchio, puis fusion avec alpha = 0,8](figures/schema_systeme_final.png)

Système final (partie 3). Le schéma de la partie 2, avec MiniLM et reranking, est dans [`figures/schema_pipeline.png`](figures/schema_pipeline.png).

Dépôt GitHub : https://github.com/AdnaneEDr/taln-b12-recherche-biomedicale

## Aperçu de l'interface

![Page d'accueil : champ de recherche, exemples de requêtes et trois chiffres clés](captures/01_accueil.png)

*Accueil : une requête en anglais, des exemples et le choix de la méthode.*

![Résultats de la requête « BPH » avec le système final : trois premiers documents, tous pertinents, et leurs scores](captures/03_recherche_bph.png)

*Recherche : « BPH » avec le système final. Les mots de la requête sont surlignés et les documents jugés pertinents sont signalés.*

![Comparaison de BM25 (B) et du système final sur la requête « BPH » : huit documents en commun](captures/10_comparaison.png)

*Comparaison : deux méthodes côte à côte, avec les documents en commun.*

![Section Qualité des résultats : menu des cinq sections, graphiques nDCG@10 et Recall@100 des neuf méthodes, puis nDCG@10 selon la longueur de la requête](captures/12_resultats_qualite.png)

*Résultats : section Qualité, sur le jeu de test. Les quatre autres sections sont Réglages, Vitesse, Tests et Corpus.*

Les autres captures, dont la version mobile, le lancement avec Docker et les tests, sont dans [`captures/`](captures/).

## Lancer avec Docker

Prérequis : [Docker Desktop](https://www.docker.com/products/docker-desktop/) démarré, une connexion internet au premier lancement et 6 Go libres. Espace mesuré : 4,5 Go au total, dont 2,7 Go pour l'image et 0,4 Go pour les données et les modèles ; le reste est le cache de construction de Docker.

Depuis le dossier du projet :

```bash
docker compose up --build
```

Ouvrir http://localhost:8000 quand le journal affiche « Interface prête ».

- **Premier lancement** : environ 12 minutes mesurées, dont 8 pour construire l'image. Le reste sert surtout à télécharger les données et les modèles. La durée dépend de la connexion.
- **Lancements suivants** : environ 15 à 25 secondes, sans connexion.
- **Téléchargement interrompu** : relancer la même commande. Les fichiers déjà complets sont conservés.

| Action | Commande |
|---|---|
| Arrêter | `Ctrl+C`, puis `docker compose down` |
| Relancer sans connexion | `docker compose up` |
| Supprimer aussi les données et les modèles | `docker compose down -v` |
| Supprimer aussi l'image | `docker compose down -v --rmi local` |
| Lancer les tests | `docker compose exec interface pytest -p no:cacheprovider`, interface lancée |

Pour utiliser un autre port, par exemple 8080, puis ouvrir http://localhost:8080 :

```powershell
$env:B12_PORT = "8080"; docker compose up --build
```

```bash
B12_PORT=8080 docker compose up --build
```

## Installation classique, sans Docker

Python 3.12 est nécessaire. Toutes les commandes se lancent depuis la racine du projet. Prévoir environ 3 Go pour l'environnement et les modèles.

Ubuntu :

```bash
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python setup_b12.py
```

Windows (PowerShell) :

```powershell
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python setup_b12.py
```

### Lancer l'interface

```bash
uvicorn app.main:app
```

Ouvrir ensuite http://127.0.0.1:8000. Les embeddings des documents sont fournis avec le projet. Ils sont recalculés seulement si le modèle ou le corpus change, ce qui prend plusieurs minutes. Une fois les modèles téléchargés, l'interface fonctionne sans connexion.

Quatre vues : recherche, comparaison de deux méthodes, résultats (qualité, réglages, vitesse, tests, corpus), paraphrases. Les graphiques sont dessinés en SVG à partir des CSV. Chaque section a son adresse, par exemple http://127.0.0.1:8000/#/resultats?section=vitesse.

## Ordre des notebooks

Ordre : `B12_starter.ipynb`, `B12_partie2.ipynb`, `B12_partie3.ipynb`, `B12_partie4.ipynb`. La partie 4 lit les CSV des parties 2 et 3.

Sur certains processeurs, les threads de numpy et de PyTorch se gênent et l'encodage des requêtes devient environ dix fois plus lent. Pour l'éviter dans les parties 2 et 3, définir `OPENBLAS_NUM_THREADS=1` avant de lancer Jupyter. La partie 4 et l'interface le font déjà.

Tests : `pytest`.

## Structure

| Chemin | Contenu |
|---|---|
| `B12_starter.ipynb` | Exploration des données, prétraitements A et B |
| `B12_partie2.ipynb` | BM25, MiniLM, hybride, reranking, paraphrases, analyse d'erreurs |
| `B12_partie3.ipynb` | PRF, BGE, Rocchio, système final |
| `B12_partie4.ipynb` | Choix A/B sur dev, tests statistiques, reranking sur dev, latence |
| `src/recherche.py` | Code commun aux expériences de la partie 4 et à l'interface |
| `src/figures.py` | Graphiques des notebooks et schémas. Tout régénérer : `python -m src.figures` |
| `src/corpus.py` | Taille du corpus et des partitions, écrite dans `resultats_corpus_*.csv` : `python -m src.corpus` |
| `app/` | Interface web : `main.py` (FastAPI) et `static/` (page, styles, `app.js`, graphiques SVG dans `graphiques.js`) |
| `tests/` | Tests automatiques |
| `paraphrases.csv` | 28 requêtes techniques et leur paraphrase |
| `resultats_*.csv` | Résultats enregistrés, lus par l'interface et les graphiques |
| `embeddings_*.npy`, `embeddings_*.json` | Embeddings des documents et leur empreinte (modèle, corpus) |
| `figures/` | Graphiques des quatre notebooks et schémas (système final, architecture, partie 2), en PNG et en PDF |
| `captures/` | 26 captures d'écran : 20 de l'interface sur ordinateur, 4 sur mobile, 2 du terminal (Docker et tests) |
| `Dockerfile`, `compose.yaml`, `docker/demarrer.py` | Version Docker de l'interface |
| `setup_b12.py` | Téléchargement des données et des modèles |

## Résultats principaux

nDCG@10 et Recall@100 sur les 323 requêtes de test, latence médiane par requête sur CPU, puis nDCG@10 sur 28 requêtes techniques et leurs paraphrases. Tous les réglages sont choisis sur dev.

| Méthode | nDCG@10 | Recall@100 | Latence | Terme technique | Paraphrase |
|---|---|---|---|---|---|
| BM25 (A) | 0,2988 | 0,2267 | 1,5 ms | 0,4056 | 0,0795 |
| BM25 (B) | 0,3158 | 0,2402 | 1,4 ms | 0,4018 | 0,1076 |
| BM25 (B) + PRF | 0,3252 | 0,2949 | 15 ms | 0,4140 | 0,1052 |
| Dense MiniLM | 0,3160 | 0,3115 | 7,5 ms | 0,3771 | 0,1986 |
| Dense BGE | 0,3438 | 0,3111 | 14 ms | 0,3973 | 0,1987 |
| Dense BGE + Rocchio | 0,3474 | 0,3159 | 14 ms | 0,4084 | 0,1907 |
| Hybride partie 2 | 0,3521 | 0,3261 | 9,1 ms | 0,4306 | 0,1709 |
| Hybride partie 2 + reranking | 0,3545 | 0,3261 | 3 650 ms | 0,4223 | 0,1799 |
| **Hybride partie 3 (système final)** | 0,3719 | 0,3310 | 39 ms | 0,4416 | 0,2043 |

![nDCG@10 et Recall@100 des neuf méthodes sur test](figures/partie3_comparaison_methodes.png)

![nDCG@10 selon la latence médiane, échelle logarithmique](figures/partie4_qualite_latence.png)

Avec le système final, le score baisse pour 21 des 28 paraphrases, reste stable pour 2 et monte pour 5 :

![nDCG@10 des 28 requêtes avant et après paraphrase](figures/partie4_paraphrases.png)

Tests de permutation appariés sur le nDCG@10 par requête, correction de Holm :

| Comparaison | Requêtes | Différence | Intervalle à 95 % | p corrigée | Significatif |
|---|---|---|---|---|---|
| Système final / BM25 (B) | 323 (test) | 0,0561 | 0,0399 à 0,0730 | 0,0003 | oui |
| Système final / Hybride partie 2 | 323 (test) | 0,0198 | 0,0078 à 0,0321 | 0,0042 | oui |
| Système final / Dense MiniLM | 28 (paraphrases) | 0,0058 | −0,0416 à 0,0530 | 0,8150 | non |

## Limites

- 28 paraphrases seulement : aucune différence entre le système final et MiniLM n'est démontrée sur ce jeu.
- Ces 28 requêtes sont plus faciles que la moyenne du jeu de test, et leur critère de choix n'a pas été consigné.
- La paraphrase de « Splenda » (« artificial sweetener ») est plus générale que la requête d'origine.
- Les modèles sont généralistes : aucun n'est spécialisé en biomédecine.
- L'évaluation porte sur un seul corpus, en anglais. La latence dépend de la machine, décrite dans `resultats_environnement.csv`.

## Données et licence

NFCorpus, version BEIR, en anglais. Les deux sources consultées le 22/12/2026 ne disent pas la même chose :

- [Page d'origine, université de Heidelberg](https://www.cl.uni-heidelberg.de/statnlpgroup/nfcorpus/) : aucune licence nommée. L'usage est libre à des fins académiques. Pour tout autre usage des données de NutritionFacts.org, la page renvoie à leurs conditions d'utilisation et à leur auteur, Michael Greger. Elle demande de citer Boteva et al. (2016).
- [Fiche BeIR/nfcorpus, Hugging Face](https://huggingface.co/datasets/BeIR/nfcorpus) : licence `cc-by-sa-4.0`. La fiche ne reprend pas la restriction académique.

Ce projet est un travail universitaire, compatible avec l'usage académique prévu par la page d'origine. Les textes ne sont pas inclus dans le dépôt, seuls leurs embeddings le sont.

Références :

- V. Boteva, D. Gholipour, A. Sokolov, S. Riezler. *A Full-Text Learning to Rank Dataset for Medical Information Retrieval*. ECIR 2016.
- N. Thakur et al. *BEIR: A Heterogeneous Benchmark for Zero-shot Evaluation of Information Retrieval Models*. NeurIPS 2021, Datasets and Benchmarks.
