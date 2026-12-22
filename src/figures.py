"""
B12 - Graphiques des notebooks et schémas du README.
Chaque fonction lit les CSV de résultats ou le corpus, affiche la figure et l'enregistre dans figures/ (PNG et PDF).
Tout régénérer : python -m src.figures
"""
import json
import re

import matplotlib
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.patches import FancyBboxPatch, Patch
from matplotlib.ticker import FixedLocator, FuncFormatter, NullLocator

from src import recherche as r

RACINE = r.RACINE
DOSSIER = RACINE / "figures"
CSV_ALPHA = "resultats_alpha_dev.csv"
CSV_LONGUEUR = "resultats_longueur_requetes.csv"

# Couleurs de l'interface
NUIT, CIEL, VERT, BLEU, CITRON = "#0B1F4B", "#38BDF8", "#10B981", "#1D4ED8", "#A3E635"
GRILLE, GRIS = "#DCE3EE", "#7C8AA5"
FOND = dict(facecolor="white", edgecolor="none", pad=0.6)      # la grille ne traverse pas les valeurs
LARGEUR = 7.0           # pouces : largeur utile d'une page A4, les tailles de texte sont donc réelles

STYLE = {
    "font.family": "DejaVu Sans", "font.size": 8.5,
    "text.color": NUIT, "axes.labelcolor": NUIT, "axes.edgecolor": NUIT, "axes.titlecolor": NUIT,
    "xtick.color": NUIT, "ytick.color": NUIT,
    "axes.titlesize": 9, "axes.titleweight": "bold", "axes.titlelocation": "left",
    "axes.labelsize": 8.5, "xtick.labelsize": 8.5, "ytick.labelsize": 8.5, "legend.fontsize": 8.5,
    "figure.titlesize": 11, "figure.titleweight": "bold",
    "axes.spines.top": False, "axes.spines.right": False, "axes.linewidth": 0.8,
    "axes.axisbelow": True, "grid.color": GRILLE, "grid.linewidth": 0.7,
    "figure.facecolor": "white", "axes.facecolor": "white", "savefig.facecolor": "white",
    "legend.frameon": False, "figure.dpi": 110, "pdf.fonttype": 42,
}

FINAL = r.SYSTEME_FINAL
RERANK = "Hybride partie 2 + reranking"
# Noms des méthodes dans les CSV des parties 2 et 3, ramenés à ceux de src/recherche.py
NOMS = {"BM25 (B, racinisation)": "BM25 (B)", "Dense (MiniLM)": "Dense MiniLM", "Hybride + reranking": RERANK}


# --- Outils -------------------------------------------------------------------
def fr(x, decimales=4, signe=False):
    """Nombre à la française : virgule décimale, espace fine pour les milliers, vrai signe moins."""
    texte = f"{x:{'+' if signe else ''},.{decimales}f}"
    return texte.replace(",", "\u202f").replace(".", ",").replace("-", "\u2212")


def lire(nom, **options):
    return pd.read_csv(RACINE / nom, **options)


def nom_commun(nom):
    if nom.startswith("Hybride partie 3"):
        return FINAL
    if nom.startswith(("Hybride partie 2 (", "Hybride (")):
        return "Hybride partie 2"
    return NOMS.get(nom, nom)


def affichage(methode):
    return {FINAL: "Système final", RERANK: "Hybride p. 2 + reranking"}.get(methode, methode)


def couleur(methode):
    if methode == FINAL:
        return CITRON
    if methode == RERANK:
        return NUIT
    return CIEL if methode.startswith("BM25") else VERT if methode.startswith("Dense") else BLEU


def contour(methode):
    return dict(edgecolor=NUIT, linewidth=1.3) if methode == FINAL else dict(edgecolor="none", linewidth=0)


def figure(hauteur, *grille, titre, note=None, **options):
    fig, axes = plt.subplots(*grille, figsize=(LARGEUR, hauteur), layout="constrained", **options)
    fig.get_layout_engine().set(w_pad=0.08, h_pad=0.08, wspace=0.04, hspace=0.04)
    fig.suptitle(titre, x=0.012, ha="left")
    if note:
        fig.supxlabel(note, x=0.012, ha="left", fontsize=8, fontweight="normal")
    return fig, axes


def axe_decimal(axe, decimales=2):
    axe.set_major_formatter(FuncFormatter(lambda v, _: fr(v, decimales)))


def enregistrer(fig, nom):
    DOSSIER.mkdir(exist_ok=True)
    fig.savefig(DOSSIER / f"{nom}.png", dpi=200, metadata={"Software": None})
    fig.savefig(DOSSIER / f"{nom}.pdf", metadata={"CreationDate": None})
    if matplotlib.get_backend().lower() != "agg":
        plt.show()
    plt.close(fig)


def barres(ax, methodes, valeurs, titre, decimales=4, noms=True):
    """Barres horizontales à partir de zéro, une par méthode, valeur au bout."""
    y = np.arange(len(methodes))
    for i, (m, v) in enumerate(zip(methodes, valeurs)):
        ax.barh(i, v, height=0.66, color=couleur(m), **contour(m))
        ax.annotate(fr(v, decimales), (v, i), (4, 0), textcoords="offset points", va="center",
                    bbox=FOND, fontweight="bold" if m == FINAL else "normal")
    ax.set_yticks(y, [affichage(m) for m in methodes] if noms else [])
    for etiquette, m in zip(ax.get_yticklabels(), methodes):
        etiquette.set_fontweight("bold" if m == FINAL else "normal")
    ax.set_ylim(len(methodes) - 0.45, -0.55)
    ax.set_xlim(0, max(valeurs) * 1.32)
    ax.tick_params(axis="y", length=0)
    ax.grid(axis="x")
    axe_decimal(ax.xaxis, 1)
    ax.set_title(titre)


def legende(ax, **options):
    """Légende sur une ligne, entre le titre et le graphique."""
    ax.legend(loc="lower left", bbox_to_anchor=(0, 1), borderaxespad=0.3, ncols=2, **options)


def style(fonction):
    """Applique le style commun pendant la construction de la figure."""
    def avec_style():
        with plt.rc_context(STYLE):
            fonction()
    avec_style.__name__, avec_style.__doc__ = fonction.__name__, fonction.__doc__
    return avec_style


# --- Valeurs présentes seulement dans les sorties de B12_partie2 --------------
def sorties(cellule):
    nb = json.loads((RACINE / "B12_partie2.ipynb").read_text(encoding="utf-8"))
    return next(c for c in nb["cells"] if c["id"] == cellule)["outputs"]


def extraire_alpha():
    """Section 5 de la partie 2 : nDCG@10 sur dev pour chaque alpha."""
    texte = "".join("".join(s.get("text", [])) for s in sorties("0c6d052b"))
    couples = re.findall(r"np\.float64\(([\d.]+)\): np\.float64\(([\d.]+)\)", texte)
    pd.DataFrame(couples, columns=["alpha", "nDCG@10"]).to_csv(RACINE / CSV_ALPHA, index=False)


def extraire_longueur():
    """Section 9 de la partie 2 : nDCG@10 moyen selon la longueur de la requête (premier tableau)."""
    tableau = next("".join(s["data"]["text/html"]) for s in sorties("3e7635d4") if "text/html" in s.get("data", {}))
    lignes = [re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", x, re.S) for x in re.findall(r"<tr.*?</tr>", tableau, re.S)]
    lignes = [x for x in lignes if x[0] != "nb_mots"]
    pd.DataFrame(lignes[1:], columns=["Longueur"] + lignes[0][1:]).to_csv(RACINE / CSV_LONGUEUR, index=False)


# --- B12_starter ----------------------------------------------------------------
@style
def longueur_documents():
    mots = np.array([len(d["text"].split()) for d in r.load_corpus().values()])
    q1, mediane, q3 = np.percentile(mots, [25, 50, 75])
    fig, ax = figure(3.3, titre=f"La moitié des résumés comptent entre {fr(q1, 0)} et {fr(q3, 0)} mots",
                     note=f"NFCorpus, {fr(len(mots), 0)} documents, titre non compté. Classes de 25 mots.")
    ax.hist(mots, bins=np.arange(0, mots.max() + 26, 25), color=CIEL, edgecolor="white", linewidth=0.6)
    ax.axvline(mediane, color=NUIT, linewidth=1.4, linestyle="--")
    haut = ax.get_ylim()[1]
    ax.set_ylim(0, haut * 1.08)
    ax.annotate(f"Médiane : {fr(mediane, 0)} mots", (mediane, haut * 1.03), (6, 0), textcoords="offset points",
                va="center", fontweight="bold", bbox=FOND)
    ax.annotate(f"Plus long : {fr(mots.max(), 0)} mots", (mots.max(), 2), (0, 26), textcoords="offset points",
                ha="right", bbox=FOND, arrowprops=dict(arrowstyle="->", color=NUIT, linewidth=0.8, relpos=(1, 0)))
    ax.set(xlabel="Longueur du document (mots)", ylabel="Nombre de documents", xlim=(0, mots.max() + 60))
    ax.xaxis.set_major_formatter(FuncFormatter(lambda v, _: fr(v, 0)))
    ax.grid(axis="y")
    enregistrer(fig, "starter_longueur_documents")


@style
def partitions():
    jeux = ["train", "dev", "test"]
    qrels = [r.load_qrels(j) for j in jeux]
    fig, axes = figure(3.0, 1, 2, titre="Train regroupe l'essentiel des données ; dev et test ont des tailles proches",
                       note="NFCorpus. Jugement : paire (requête, document) notée 1 ou 2. "
                            "Les deux axes ont des échelles différentes.")
    for ax, valeurs, nom in [(axes[0], [len(q) for q in qrels], "Requêtes"),
                             (axes[1], [sum(map(len, q.values())) for q in qrels], "Jugements")]:
        ax.bar(jeux, valeurs, width=0.6, color=[GRIS, CIEL, BLEU])
        for i, v in enumerate(valeurs):
            ax.annotate(fr(v, 0), (i, v), (0, 4.5), textcoords="offset points", ha="center", bbox=FOND)
        ax.set(title=nom, xlabel="Partition", ylabel=f"Nombre de {nom.lower()}", ylim=(0, max(valeurs) * 1.12))
        ax.yaxis.set_major_formatter(FuncFormatter(lambda v, _: fr(v, 0)))
        ax.tick_params(axis="x", length=0)
        ax.grid(axis="y")
    enregistrer(fig, "starter_partitions")


# --- B12_partie2 ----------------------------------------------------------------
@style
def alpha_dev():
    t = lire(CSV_ALPHA)
    x, y = t["alpha"], t["nDCG@10"]
    choix = y.idxmax()
    fig, ax = figure(3.5, titre=f"Le meilleur score sur dev est obtenu pour alpha = {fr(x[choix], 1)}",
                     note="Hybride de la partie 2 (MiniLM et BM25 B), requêtes de dev. L'axe vertical ne part pas de zéro.")
    ax.plot(x, y, color=BLEU, linewidth=2, marker="o", markersize=5)
    ax.plot(x[choix], y[choix], "o", markersize=11, color=BLEU, markeredgecolor=NUIT, markeredgewidth=2)
    # Au-dessus du point, sauf aux extrémités où la courbe est raide
    places = {0: (9, -4, "left"), 9: (8, 3, "left"), 10: (0, -16, "center"), choix: (0, 12, "center")}
    for i in t.index:
        dx, dy, cote = places.get(i, (0, 9, "center"))
        ax.annotate(fr(y[i]), (x[i], y[i]), (dx, dy), textcoords="offset points", ha=cote, bbox=FOND, fontsize=8, zorder=1.5,
                    fontweight="bold" if i == choix else "normal")
    ax.annotate(f"Choix : alpha = {fr(x[choix], 1)}", (x[choix], y[choix]), (0, -42), textcoords="offset points",
                ha="center", fontweight="bold", bbox=FOND,
                arrowprops=dict(arrowstyle="->", color=NUIT, linewidth=1, shrinkB=8))
    ax.set(xlabel="alpha (0 : BM25 seul ; 1 : dense seul)", ylabel="nDCG@10 moyen", xticks=x,
           ylim=(y.min() - 0.004, y.max() + 0.006), xlim=(-0.05, 1.05))
    axe_decimal(ax.xaxis, 1)
    axe_decimal(ax.yaxis)
    ax.grid(axis="y")
    enregistrer(fig, "partie2_alpha_dev")


@style
def comparaison_partie2():
    t = lire("resultats_test.csv", index_col=0).rename(index=nom_commun)
    n = len(r.load_qrels("test"))
    fig, axes = figure(2.9, 1, 2, titre="Les deux hybrides ont les meilleurs scores moyens de la partie 2",
                       note=f"{n} requêtes de test. Le reranking ne reclasse que les {r.RERANK_K} premiers documents : "
                            "il ne peut pas changer Recall@100.")
    for ax, mesure in zip(axes, ["nDCG@10", "Recall@100"]):
        barres(ax, list(t.index), list(t[mesure]), mesure, noms=ax is axes[0])
        ax.set_xlabel(f"{mesure} moyen (de 0 à 1)")
    enregistrer(fig, "partie2_comparaison_test")


@style
def longueur_requetes():
    t = lire(CSV_LONGUEUR, index_col=0).rename(columns=nom_commun)
    queries = r.load_queries()
    mots = pd.Series([len(queries[q].split()) for q in r.load_qrels("test")])
    effectifs = pd.cut(mots, [0, 1, 2, 4, 20], labels=list(t.index)).value_counts()   # mêmes classes que la partie 2
    fig, axes = figure(4.6, 2, 2, titre="Les requêtes de 3 à 4 mots ont les scores les plus bas avec les cinq méthodes",
                       note=f"{len(mots)} requêtes de test, n : nombre de requêtes du groupe. "
                            "Même échelle pour les quatre groupes.")
    for i, (ax, groupe) in enumerate(zip(axes.flat, t.index)):
        barres(ax, list(t.columns), list(t.loc[groupe]), f"{groupe} (n = {effectifs[groupe]})", 3, noms=i % 2 == 0)
        ax.set_xlim(0, t.to_numpy().max() * 1.25)
        if i > 1:
            ax.set_xlabel("nDCG@10 moyen (de 0 à 1)")
    enregistrer(fig, "partie2_longueur_requetes")


# --- B12_partie3 ----------------------------------------------------------------
@style
def comparaison_methodes():
    """Neuf méthodes sur test : CSV de la partie 3, complété par BM25 (A) et le reranking de la partie 2."""
    p3 = lire("resultats_partie3.csv", index_col=0).rename(index=nom_commun)
    p3 = p3.rename(columns={"Test nDCG@10": "nDCG@10", "Test Recall@100": "Recall@100"})
    p2 = lire("resultats_test.csv", index_col=0).rename(index=nom_commun)
    t = pd.concat([p2.loc[["BM25 (A)", RERANK]], p3])[["nDCG@10", "Recall@100"]].loc[r.METHODES]
    fig, axes = figure(3.9, 1, 2, titre="Le système final obtient les meilleurs scores moyens sur test",
                       note=f"{len(r.load_qrels('test'))} requêtes de test. "
                            "Système final : hybride de la partie 3 (BGE + Rocchio, BM25 + PRF).")
    for ax, mesure in zip(axes, t.columns):
        barres(ax, list(t.index), list(t[mesure]), mesure, noms=ax is axes[0])
        ax.set_xlabel(f"{mesure} moyen (de 0 à 1)")
    enregistrer(fig, "partie3_comparaison_methodes")


@style
def technique_courant():
    t = lire("resultats_partie3.csv", index_col=0).rename(index=nom_commun)
    n = len(r.load_paraphrases())
    fig, ax = figure(4.7, titre="Chaque méthode perd en qualité avec le langage courant",
                     note=f"{n} requêtes de test et leur paraphrase, mêmes jugements de pertinence.")
    for i, m in enumerate(t.index):
        for decalage, colonne, plein in [(-0.2, "Para. original", True), (0.2, "Para. courant", False)]:
            v = t.loc[m, colonne]
            ax.barh(i + decalage, v, height=0.36, facecolor=couleur(m) if plein else "white",
                    edgecolor=NUIT if m == FINAL else couleur(m), linewidth=1.3, hatch=None if plein else "////",
                    hatchcolor=couleur(m))
            ax.annotate(fr(v), (v, i + decalage), (4, 0), textcoords="offset points", va="center",
                        bbox=FOND, fontweight="bold" if m == FINAL else "normal")
    ax.set_yticks(range(len(t)), [affichage(m) for m in t.index])
    ax.get_yticklabels()[list(t.index).index(FINAL)].set_fontweight("bold")
    ax.set(ylim=(len(t) - 0.45, -0.55), xlim=(0, t["Para. original"].max() * 1.12), xlabel="nDCG@10 moyen (de 0 à 1)")
    ax.tick_params(axis="y", length=0)
    axe_decimal(ax.xaxis, 1)
    ax.grid(axis="x")
    legende(ax, handles=[Patch(facecolor=GRIS, edgecolor=GRIS, label="Terme technique"),
                         Patch(facecolor="white", edgecolor=GRIS, hatch="////", label="Langage courant (paraphrase)")])
    enregistrer(fig, "partie3_technique_courant")


# --- B12_partie4 ----------------------------------------------------------------
@style
def variantes_dev():
    t = lire("resultats_pretraitement_dev.csv", index_col=0)
    fig, ax = figure(3.2, titre="Sur dev, la variante B dépasse la variante A sur les trois mesures",
                     note=f"BM25, {len(r.load_qrels('dev'))} requêtes de dev. A : sans racinisation. B : avec racinisation.")
    for k, (m, plein) in enumerate(zip(t.index, [False, True])):
        x = np.arange(len(t.columns)) + (k - 0.5) * 0.36
        ax.bar(x, t.loc[m], width=0.33, facecolor=CIEL if plein else "white", edgecolor=CIEL, linewidth=1.3,
               hatch=None if plein else "////", label=m + (", retenue" if m == t["nDCG@10"].idxmax() else ""))
        for xi, v in zip(x, t.loc[m]):
            ax.annotate(fr(v), (xi, v), (0, 4.5), textcoords="offset points", ha="center", bbox=FOND)
    ax.set_xticks(range(len(t.columns)), t.columns)
    ax.set(xlabel="Mesure", ylabel="Score moyen (de 0 à 1)", ylim=(0, t.to_numpy().max() * 1.12))
    ax.tick_params(axis="x", length=0)
    axe_decimal(ax.yaxis)
    ax.grid(axis="y")
    legende(ax)
    enregistrer(fig, "partie4_variantes_dev")


@style
def tests_statistiques():
    t = lire("resultats_tests.csv")
    fig, ax = figure(3.3, titre="Deux gains significatifs sur test, aucun écart démontré sur les paraphrases",
                     note="Point : différence moyenne. Trait : intervalle de confiance à 95 % (bootstrap). "
                          "p : test de permutation, correction de Holm.")
    for i, l in t.iterrows():
        oui = l["Significatif"] == "oui"
        ax.plot([l["IC95 bas"], l["IC95 haut"]], [i, i], color=NUIT if oui else GRIS, linewidth=2.2,
                linestyle="-" if oui else (0, (3, 1.5)))
        ax.plot([l["IC95 bas"], l["IC95 haut"]], [i, i], "|", color=NUIT if oui else GRIS, markersize=11, markeredgewidth=2)
        ax.plot(l["Différence"], i, "o", markersize=10, color=CITRON if oui else "white",
                markeredgecolor=NUIT if oui else GRIS, markeredgewidth=1.6)
    ax.axvline(0, color=NUIT, linewidth=1.2)
    noms = [f"{c.split(' / ')[1]}\n{n} requêtes ({j})" for c, j, n in zip(t["Comparaison"], t["Jeu"], t["Requêtes"])]
    ax.set_yticks(t.index, noms)
    droite = ax.secondary_yaxis("right")
    droite.set_yticks(t.index, [
        f"{fr(l['Différence'], signe=True)}\n[{fr(l['IC95 bas'])} ; {fr(l['IC95 haut'])}]\n"
        f"p = {fr(l['p (Holm)'])}\n" + ("significatif" if l["Significatif"] == "oui" else "NON significatif")
        for _, l in t.iterrows()])
    for etiquette, s in zip(droite.get_yticklabels(), t["Significatif"]):
        etiquette.set_fontweight("bold" if s == "non" else "normal")
    droite.tick_params(axis="y", length=0)
    droite.spines["right"].set_visible(False)
    ax.set(ylim=(len(t) - 0.45, -0.55), xlim=(t["IC95 bas"].min() - 0.012, t["IC95 haut"].max() + 0.012),
           ylabel="Système final comparé à", xlabel="Différence de nDCG@10 (positif : avantage au système final)")
    ax.tick_params(axis="y", length=0)
    axe_decimal(ax.xaxis)
    ax.grid(axis="x")
    enregistrer(fig, "partie4_tests_statistiques")


@style
def paraphrases():
    t = lire("resultats_paraphrases_detail.csv")
    t = t[t["Méthode"] == FINAL].set_index("qid")
    t["terme"] = pd.Series({p["qid"]: p["original"] for p in r.load_paraphrases()})
    avant, apres = t["nDCG@10 original"], t["nDCG@10 paraphrase"]
    t["écart"] = (apres - avant).round(4)
    t = t.sort_values(["écart", "terme"])
    baisse, stable, hausse = (t["écart"] < 0).sum(), (t["écart"] == 0).sum(), (t["écart"] > 0).sum()
    fig, ax = figure(8.2, titre=f"Avec la paraphrase, le score baisse pour {baisse} requêtes sur {len(t)}",
                     note=f"Système final. {baisse} baisses, {stable} cas stables, {hausse} hausses. "
                          "Tri par écart, de la plus forte baisse à la plus forte hausse.\n"
                          "Valeurs arrondies à deux décimales après le calcul de l'écart.")
    y = np.arange(len(t))
    ax.hlines(y, t["nDCG@10 original"], t["nDCG@10 paraphrase"], color=GRIS, linewidth=1.8, zorder=1)
    ax.scatter(t["nDCG@10 original"], y, s=46, color="white", edgecolor=NUIT, linewidth=1.2, zorder=2, clip_on=False, label="Avant : terme technique")
    ax.scatter(t["nDCG@10 paraphrase"], y, s=46, color=CITRON, edgecolor=NUIT, linewidth=1.2, zorder=3, clip_on=False,
               label="Après : paraphrase")
    for i, (a, b) in enumerate(zip(t["nDCG@10 original"], t["nDCG@10 paraphrase"])):
        g, d = min(a, b), max(a, b)
        if g == d:
            ax.annotate(f"{fr(a, 2)} avant et après", (a, i), (7, 0), textcoords="offset points", va="center", bbox=FOND, fontsize=8)
            continue
        ax.annotate(fr(d, 2), (d, i), (7, 0), textcoords="offset points", va="center", bbox=FOND, fontsize=8)
        ax.annotate(fr(g, 2), (g, i), (-7, 0), textcoords="offset points", va="center", ha="right", bbox=FOND, fontsize=8)
    for limite in (baisse, baisse + stable):
        ax.axhline(limite - 0.5, color=NUIT, linewidth=0.8, linestyle=":")
    ax.set_yticks(y, t["terme"])
    ax.set(ylim=(len(t) - 0.4, -0.6), xlim=(-0.13, 1.12), xlabel="nDCG@10 de la requête (de 0 à 1)",
           xticks=np.arange(0, 1.01, 0.2))
    ax.tick_params(axis="y", length=0)
    axe_decimal(ax.xaxis, 1)
    droite = ax.secondary_yaxis("right")
    droite.set_yticks(y, [fr(e, 2, signe=True) if e else "0" for e in t["écart"]])
    droite.tick_params(axis="y", length=0)
    droite.spines["right"].set_visible(False)
    droite.set_ylabel("Écart (après moins avant)")
    ax.grid(axis="x")
    legende(ax)
    enregistrer(fig, "partie4_paraphrases")


@style
def qualite_latence():
    q = lire("resultats_synthese.csv", index_col=0)["nDCG@10"]
    l = lire("resultats_latence.csv", index_col=0)["Médiane (ms)"]
    fig, ax = figure(4.5, titre=f"Le système final obtient le meilleur nDCG@10 en {fr(l[FINAL], 0)} ms par requête",
                     note="nDCG@10 : requêtes de test. Latence : médiane par requête sur CPU, échelle logarithmique.\n"
                          "L'axe vertical ne part pas de zéro.")
    # Place de chaque étiquette autour de son point : décalage (points), alignement horizontal
    places = {"BM25 (A)": (9, 0, "left"), "BM25 (B)": (9, 0, "left"), "BM25 (B) + PRF": (9, 0, "left"),
              "Dense MiniLM": (9, 0, "left"), "Dense BGE": (9, -9, "left"), "Dense BGE + Rocchio": (9, 10, "left"),
              "Hybride partie 2": (-9, 0, "right"), RERANK: (0, 18, "center"), FINAL: (9, 0, "left")}
    for m in r.METHODES:
        ax.scatter(l[m], q[m], s=150 if m == FINAL else 75, color=couleur(m), zorder=3,
                   edgecolor=NUIT if m == FINAL else "white", linewidth=1.5 if m == FINAL else 0.8)
        dx, dy, cote = places[m]
        nom = "Hybride partie 2\n+ reranking" if m == RERANK else affichage(m)
        ax.annotate(f"{nom}\n{fr(q[m])} ; {fr(l[m], 1)} ms", (l[m], q[m]), (dx, dy + (6 if m == RERANK else 0)),
                    textcoords="offset points", ha=cote, va="center", fontsize=8, linespacing=1.15, bbox=FOND,
                    fontweight="bold" if m == FINAL else "normal")
    ax.set_xscale("log")
    ax.xaxis.set_major_locator(FixedLocator([1, 10, 100, 1000, 10000]))
    ax.xaxis.set_minor_locator(NullLocator())
    ax.xaxis.set_major_formatter(FuncFormatter(lambda v, _: fr(v, 0)))
    ax.set(xlim=(1, 14000), ylim=(q.min() - 0.006, q.max() + 0.006),
           xlabel="Latence médiane par requête (ms, échelle logarithmique)", ylabel="nDCG@10 moyen sur test")
    axe_decimal(ax.yaxis)
    ax.grid()
    enregistrer(fig, "partie4_qualite_latence")


@style
def reranking_dev():
    t = lire("resultats_reranking_dev.csv", index_col=0)
    avec = t.iloc[1]
    fig, axes = figure(2.6, 1, 2, titre="Sur dev, le reranking n'améliore pas le système final et le ralentit",
                       note=f"{len(r.load_qrels('dev'))} requêtes de dev. Écart de nDCG@10 : {fr(avec['Différence'])}, "
                            f"IC à 95 % [{fr(avec['IC95 bas'])} ; {fr(avec['IC95 haut'])}], p = {fr(avec['p'])}.\n"
                            "Comparaison exploratoire, hors correction de Holm. Latence mesurée sur un échantillon.")
    for ax, colonne, titre, unite, decimales in [
            (axes[0], "nDCG@10", "Qualité", "nDCG@10 moyen (de 0 à 1)", 4),
            (axes[1], "Médiane (ms)", "Latence", "Latence médiane par requête (ms)", 1)]:
        barres(ax, [FINAL, RERANK], list(t[colonne]), titre, decimales, noms=False)
        ax.set_xlabel(unite)
        ax.set_xlim(0, t[colonne].max() * 1.3)
    axes[0].set_yticks([0, 1], ["Système final", "Système final\n+ reranking"])
    axes[0].get_yticklabels()[0].set_fontweight("bold")
    axes[1].xaxis.set_major_formatter(FuncFormatter(lambda v, _: fr(v, 0)))
    enregistrer(fig, "partie4_reranking_dev")


# --- Schémas ----------------------------------------------------------------------
def toile(hauteur):
    """Repère en pouces : une unité vaut un pouce sur la figure."""
    fig = plt.figure(figsize=(LARGEUR, hauteur))
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set(xlim=(0, LARGEUR), ylim=(0, hauteur))
    ax.axis("off")
    return fig, ax


def boite(ax, x, y, l, h, titre, detail, bord=NUIT, fond="white"):
    """Boîte de coin bas gauche (x, y) ; titre en gras, détail en dessous."""
    ax.add_patch(FancyBboxPatch((x, y), l, h, boxstyle="round,pad=0,rounding_size=0.06", facecolor=fond,
                                edgecolor=bord, linewidth=1.8, zorder=2))
    lignes = detail.count("\n") + 1
    haut = y + h / 2 + 0.03 + 0.07 * lignes
    ax.text(x + l / 2, haut, titre, ha="center", va="center", fontsize=9, fontweight="bold", zorder=3)
    ax.text(x + l / 2, haut - 0.12, detail, ha="center", va="top", fontsize=8, linespacing=1.3, zorder=3)


def fleche(ax, *points):
    """Ligne brisée terminée par une flèche."""
    x, y = zip(*points)
    ax.plot(x[:-1], y[:-1], color=NUIT, linewidth=1.5, zorder=1, solid_joinstyle="miter")
    ax.annotate("", points[-1], points[-2], arrowprops=dict(arrowstyle="-|>", color=NUIT, linewidth=1.5,
                                                            shrinkA=0, shrinkB=1, mutation_scale=11))


@style
def schema_systeme_final():
    docs, termes, beta = r.PRF
    docs_rocchio, gamma = r.ROCCHIO["BGE"]
    fig, ax = toile(3.3)
    boite(ax, 0.1, 1.72, 1.05, 0.75, "Requête", "en anglais")
    boite(ax, 1.55, 2.3, 1.45, 0.85, "Prétraitement B", "négations gardées,\nracinisation", CIEL)
    boite(ax, 3.3, 2.3, 1.7, 0.85, "BM25 + PRF", f"{termes} termes ajoutés, tirés\ndes {docs} premiers documents", CIEL)
    boite(ax, 1.55, 1.04, 3.45, 0.85, "BGE + Rocchio",
          f"texte brut, requête rapprochée\ndes {docs_rocchio} premiers documents (gamma = {fr(gamma, 1)})", VERT)
    boite(ax, 5.4, 1.6, 1.5, 1.0, "Fusion", f"alpha = {fr(r.ALPHA_P3, 1)}\n{fr(r.ALPHA_P3, 1)} × dense\n"
          f"+ {fr(1 - r.ALPHA_P3, 1)} × BM25", BLEU)
    boite(ax, 5.4, 0.15, 1.5, 0.85, "Classement", "identifiant, titre,\nextrait", NUIT, CITRON)
    fleche(ax, (1.15, 2.25), (1.35, 2.25), (1.35, 2.725), (1.55, 2.725))
    fleche(ax, (1.15, 1.94), (1.35, 1.94), (1.35, 1.465), (1.55, 1.465))
    fleche(ax, (3.0, 2.725), (3.3, 2.725))
    fleche(ax, (5.0, 2.725), (5.2, 2.725), (5.2, 2.3), (5.4, 2.3))
    fleche(ax, (5.0, 1.465), (5.2, 1.465), (5.2, 1.9), (5.4, 1.9))
    fleche(ax, (6.15, 1.6), (6.15, 1.0))
    ax.text(0.1, 0.42, "Scores ramenés entre 0 et 1 (min-max) avant la fusion.\n"
            f"Tous les réglages sont choisis sur dev. PRF : beta = {fr(beta, 1)}.", fontsize=8, linespacing=1.4, va="center")
    enregistrer(fig, "schema_systeme_final")


@style
def schema_architecture():
    fig, ax = toile(3.7)
    ax.add_patch(FancyBboxPatch((1.65, 0.12), 5.25, 3.45, boxstyle="round,pad=0,rounding_size=0.1", facecolor="#F3F7FD",
                                edgecolor=GRIS, linewidth=1.3, linestyle="--", zorder=0))
    ax.text(1.8, 3.35, "Conteneur Docker", fontsize=9, fontweight="bold", va="center")
    boite(ax, 0.1, 1.6, 1.15, 0.8, "Navigateur", "page web", GRIS)
    boite(ax, 1.9, 1.6, 1.3, 0.8, "FastAPI", "app/main.py", BLEU)
    boite(ax, 3.6, 1.6, 1.4, 0.8, "Recherche", "src/recherche.py", NUIT, CITRON)
    boite(ax, 5.4, 2.5, 1.35, 0.8, "Modèles, corpus", "volume /donnees", VERT)
    boite(ax, 5.4, 1.6, 1.35, 0.8, "Embeddings", "embeddings_*.npy", VERT)
    boite(ax, 5.4, 0.7, 1.35, 0.8, "CSV", "résultats,\nparaphrases", CIEL)
    fleche(ax, (1.25, 2.0), (1.9, 2.0))
    fleche(ax, (3.2, 2.0), (3.6, 2.0))
    fleche(ax, (5.0, 2.0), (5.4, 2.0))
    fleche(ax, (5.0, 2.2), (5.2, 2.2), (5.2, 2.9), (5.4, 2.9))
    fleche(ax, (5.0, 1.8), (5.2, 1.8), (5.2, 1.25), (5.4, 1.25))
    fleche(ax, (2.55, 1.6), (2.55, 0.95), (5.4, 0.95))
    ax.text(3.9, 0.83, "tableaux de résultats, lus directement", fontsize=8, ha="center", va="top")
    ax.text(1.8, 0.33, "Flèche : appel ou lecture. Les réponses reviennent par le même chemin.", fontsize=8, va="center")
    enregistrer(fig, "schema_architecture")


TOUTES = [longueur_documents, partitions,
          alpha_dev, comparaison_partie2, longueur_requetes,
          comparaison_methodes, technique_courant,
          variantes_dev, tests_statistiques, paraphrases, qualite_latence, reranking_dev,
          schema_systeme_final, schema_architecture]

if __name__ == "__main__":
    matplotlib.use("agg")
    extraire_alpha()
    extraire_longueur()
    for f in TOUTES:
        f()
        print(f.__name__)
