"use strict";
// Graphiques SVG des vues Résultats et Paraphrases. Une unité du dessin vaut un pixel : le texte garde sa taille
// et le tracé est refait quand la largeur change.

function sv(nom, attributs = {}, ...enfants) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", nom);
  for (const [k, v] of Object.entries(attributs)) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
  e.append(...enfants.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return e;
}
const ecrit = (x, y, texte, classe = "", ancre = "start") => sv("text", { x, y, class: classe, "text-anchor": ancre }, texte);
const trait = (x1, y1, x2, y2, classe) => sv("line", { x1, y1, x2, y2, class: classe });

const mesureTexte = document.createElement("canvas").getContext("2d");
function largeurTexte(texte, taille = 14) {
  mesureTexte.font = `800 ${taille}px "Plus Jakarta Sans", system-ui, sans-serif`;
  return mesureTexte.measureText(texte).width;
}

function graduations(min, max, n = 4) {
  const brut = (max - min) / n;
  const p = 10 ** Math.floor(Math.log10(brut));
  const pas = [1, 2, 5, 10].map((m) => m * p).find((x) => x >= brut);
  const decimales = Math.max(0, -Math.floor(Math.log10(pas) + 1e-9));
  const valeurs = [];
  for (let i = Math.ceil(min / pas - 1e-9); i * pas <= max + pas * 1e-9; i++) valeurs.push(i * pas + 0);      // + 0 : pas de « −0 »
  return { valeurs, decimales };
}

// Info-bulle partagée avec les graphiques existants
function placerBulle(texte, x, y) {
  const bulle = $("bulle");
  bulle.textContent = texte;
  bulle.hidden = false;
  bulle.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - bulle.offsetWidth - 8))}px`;
  bulle.style.top = `${Math.max(8, Math.min(y + 16, innerHeight - bulle.offsetHeight - 8))}px`;
}
const cacherBulle = () => { $("bulle").hidden = true; };

// Élément d'un graphique qui porte une information : lisible au survol, au clavier et par un lecteur d'écran
function marque(texte, classe, formes, lien) {
  const g = sv(lien ? "a" : "g", { class: `marque ${classe}`, "aria-label": texte.replace(/\n/g, ", "), role: lien ? null : "img", href: lien?.href }, formes);
  g.addEventListener("pointermove", (e) => placerBulle(texte, e.clientX, e.clientY));
  g.addEventListener("pointerleave", cacherBulle);
  g.addEventListener("blur", cacherBulle);
  g.addEventListener("focus", () => {
    const r = (g.querySelector(".cible-bulle") ?? g).getBoundingClientRect();
    placerBulle(texte, r.right - 8, r.bottom - 12);
  });
  if (lien) g.addEventListener("click", (e) => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); lien.suivre(); } });
  return g;
}

function toile(alt, tracer) {
  const hote = el("div", { class: "toile" });
  let largeur = 0, actif = 0;
  const poser = (force) => {
    const w = Math.floor(hote.clientWidth);
    if (w < 120 || (w === largeur && force !== true)) return;
    const avaitFocus = hote.contains(document.activeElement);
    const { hauteur, formes } = tracer(w);
    const svg = sv("svg", { viewBox: `0 0 ${w} ${hauteur}`, width: w, height: hauteur, role: "group", "aria-label": `${alt} Flèches du clavier pour parcourir les valeurs.`, class: largeur ? null : "anime" }, formes);
    largeur = w;
    const marques = [...svg.querySelectorAll(".marque")];
    const choisir = (i) => { marques[actif].setAttribute("tabindex", "-1"); actif = i; marques[i].setAttribute("tabindex", "0"); };
    marques.forEach((m, i) => { m.setAttribute("tabindex", i === actif ? "0" : "-1"); m.addEventListener("focus", () => choisir(i)); });
    svg.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { cacherBulle(); return; }
      const i = { ArrowRight: actif + 1, ArrowDown: actif + 1, ArrowLeft: actif - 1, ArrowUp: actif - 1, Home: 0, End: marques.length - 1 }[e.key];
      if (i === undefined) return;
      e.preventDefault();
      if (marques[i]) marques[i].focus();
    });
    remplir(hote, svg);
    if (avaitFocus) marques[actif].focus({ preventScroll: true });
  };
  new ResizeObserver(poser).observe(hote);
  if (document.fonts.status !== "loaded") document.fonts.ready.then(() => poser(true));
  return hote;
}

// Bloc complet : titre, jeu de données, explication, dessin, puis les valeurs en tableau
function graphique({ titre, jeu, texte, alt, tracer, legende: cles, entetes, lignes }) {
  return el("section", { class: "bloc graphique" },
    el("div", { class: "titre-graphique" }, el("h2", {}, titre), el("span", { class: "jeu" }, jeu)),
    el("p", {}, texte), cles, toile(alt, tracer),
    el("details", {}, el("summary", {}, "Valeurs en tableau", icone("chevron")),
      el("table", { class: "valeurs" },
        el("thead", {}, el("tr", {}, entetes.map((h) => el("th", { scope: "col" }, h)))),
        el("tbody", {}, lignes.map(([nom, ...v]) => el("tr", {}, el("th", { scope: "row" }, nom), v.map((x) => el("td", {}, x))))))));
}

const estFinal = (m) => m === config.defaut;
const nomCourt = (m) => (estFinal(m) ? "Système final" : m);
const q3 = (x) => nombre(x, 3);
const q4 = (x) => nombre(x, 4);

// --- Barres horizontales groupées ------------------------------------------------
// groupes : [{ titre, axe, format, graduation, max, lignes: [{ nom, classe, final, v, bulle }] }]
function barresGroupees(groupes, colonnes) {
  return (w) => {
    const ecart = 56;
    let n = colonnes;
    while (n > 1 && (w - ecart * (n - 1)) / n < 300) n--;
    const lp = (w - ecart * (n - 1)) / n;
    const nomMax = Math.max(...groupes.flatMap((g) => g.lignes.map((l) => largeurTexte(l.nom))));
    const aGauche = lp - nomMax > 190;
    const x0 = aGauche ? Math.ceil(nomMax) + 14 : 0;
    const pas = aGauche ? 40 : 50;
    const hauteurs = groupes.map((g) => 42 + g.lignes.length * pas + 50);
    const formes = [];
    let y = 0;
    for (let d = 0; d < groupes.length; d += n) {
      const rang = groupes.slice(d, d + n);
      rang.forEach((g, i) => formes.push(unGroupe(g, i * (lp + ecart), y, lp)));
      y += Math.max(...hauteurs.slice(d, d + n)) + (d + n < groupes.length ? 20 : 0);
    }
    return { hauteur: y, formes };

    function unGroupe(g, x, y1, l) {
      const place = Math.max(...g.lignes.map((r) => largeurTexte(g.format(r.v)))) + 14;
      const lb = l - x0 - place;
      const max = g.max ?? Math.max(...g.lignes.map((r) => r.v));
      const pos = (v) => x0 + (v / max) * lb;
      const haut = 42, bas = haut + g.lignes.length * pas;
      const { valeurs, decimales } = graduations(0, max, lb < 260 ? 3 : 4);
      return sv("g", { transform: `translate(${x} ${y1})` },
        ecrit(0, 20, g.titre, "t-groupe"),
        valeurs.map((v) => [trait(pos(v), haut - 6, pos(v), bas, "t-grille"), ecrit(pos(v), bas + 18, (g.graduation ?? ((z) => nombre(z, decimales)))(v), "t-axe", v ? "middle" : "start")]),
        trait(x0, haut - 6, x0, bas, "t-zero"),
        g.lignes.map((r, i) => {
          const yl = haut + i * pas;
          const yb = aGauche ? yl + 5 : yl + 20, hb = aGauche ? 28 : 22;
          return marque(r.bulle, `${r.classe} ${r.final ? "final" : ""}`, [
            sv("rect", { x: 0, y: yl, width: l, height: pas, class: "zone" }),
            aGauche ? ecrit(x0 - 14, yl + 24, r.nom, "", "end") : ecrit(0, yl + 14, r.nom),
            sv("rect", { x: x0, y: yb, width: Math.max(2, pos(r.v) - x0), height: hb, rx: Math.min(7, Math.max(1, (pos(r.v) - x0) / 2)), class: "barre cible-bulle" }),
            ecrit(pos(r.v) + 9, yb + hb / 2 + 5, g.format(r.v), "valeur")]);
        }),
        ecrit(x0, bas + 42, g.axe, "t-axe"));
    }
  };
}

// --- Qualité ------------------------------------------------------------------------
const versMethode = (nom) => ({ "BM25 (B, racinisation)": "BM25 (B)", "Dense (MiniLM)": "Dense MiniLM", "Hybride + reranking": "Hybride partie 2 + reranking" })[nom]
  ?? (nom.startsWith("Hybride (") ? "Hybride partie 2" : nom);

function graphiqueLongueur(g) {
  const colonnes = Object.keys(g.longueur[0]).filter((c) => c !== "Longueur");
  const effectif = (nom) => g.effectifs.find((x) => x["Longueur"] === nom)["Requêtes"];
  const max = Math.max(...g.longueur.flatMap((l) => colonnes.map((c) => l[c])));
  const plusBas = colonnes.map((c) => g.longueur.reduce((a, b) => (b[c] < a[c] ? b : a))["Longueur"]);
  const partout = new Set(plusBas).size === 1;
  const constat = partout ? `Le groupe « ${plusBas[0]} » a le score le plus bas avec les ${colonnes.length} méthodes. ` : "";
  return graphique({
    titre: "nDCG@10 selon la longueur de la requête", jeu: "Sur test",
    texte: `${constat}Ces écarts sont descriptifs : aucun test statistique n’a été fait sur ces groupes. Le système final n’y figure pas, car la partie 2 n’a mesuré que ses propres méthodes.`,
    alt: `Barres du nDCG@10 moyen sur test, pour ${g.longueur.length} longueurs de requête et ${colonnes.length} méthodes. ${constat}`,
    tracer: barresGroupees(g.longueur.map((l) => ({
      titre: `${l["Longueur"]} · ${pluriel(effectif(l["Longueur"]), "requête")}`, axe: "nDCG@10 moyen sur test", format: q3, max,
      lignes: colonnes.map((c) => { const m = versMethode(c); return { nom: m, classe: famille(m), final: estFinal(m), v: l[c], bulle: `${m}\nRequêtes de ${l["Longueur"]}\nnDCG@10 : ${q3(l[c])}` }; }),
    })), 2),
    entetes: ["Méthode", ...g.longueur.map((l) => l["Longueur"])],
    lignes: colonnes.map((c) => [versMethode(c), ...g.longueur.map((l) => q3(l[c]))]),
  });
}

// --- Réglages -------------------------------------------------------------------------
function graphiqueAlpha(g) {
  const points = g.alpha.map((l) => ({ a: l["alpha"], v: l["nDCG@10"] }));
  const choisi = points.find((p) => p.a === g.retenus.alpha);
  const sommet = points.reduce((a, b) => (b.v > a.v ? b : a));
  const [debut, fin] = [points[0], points[points.length - 1]];
  const tracer = (w) => {
    const h = 400, x0 = 58, x1 = w - 26, y0 = 34, y1 = h - 62;
    const [min, max] = [Math.min(...points.map((p) => p.v)), Math.max(...points.map((p) => p.v))];
    const marge = (max - min) * 0.12;
    const X = (a) => x0 + 14 + a * (x1 - x0 - 14), Y = (v) => y1 - (v - min + marge) / (max - min + 2 * marge) * (y1 - y0);
    const { valeurs, decimales } = graduations(min - marge, max + marge, 7);
    const large = w >= 640;
    const iChoisi = points.indexOf(choisi);
    // Valeur au-dessus du point, sauf aux extrémités où la courbe est raide
    const place = (p, i) => (i === 0 ? [12, 6, "start"] : p === fin ? [0, 26, "middle"] : i === points.length - 2 ? [12, -4, "start"] : [0, p === choisi ? -20 : -14, "middle"]);
    return { hauteur: h, formes: [
      valeurs.map((v) => [trait(x0, Y(v), x1, Y(v), "t-grille"), ecrit(x0 - 10, Y(v) + 5, nombre(v, decimales), "t-axe", "end")]),
      points.filter((_, i) => large || i === iChoisi || (i % 2 === 0 && Math.abs(i - iChoisi) > 1)).map((p) => ecrit(X(p.a), y1 + 22, nombre(p.a, 1), p === choisi ? "t-fort" : "t-axe", "middle")),
      trait(X(choisi.a), Y(choisi.v), X(choisi.a), y1, "t-choix"),
      ecrit(X(choisi.a) - 10, y1 - (large ? 14 : 80), `alpha retenu : ${nombre(choisi.a, 1)}`, "t-fort", "end"),
      sv("polyline", { points: points.map((p) => `${X(p.a)},${Y(p.v)}`).join(" "), class: "courbe f-hybride" }),
      points.map((p, i) => {
        const [dx, dy, ancre] = place(p, i);
        return marque(`alpha = ${nombre(p.a, 1)}${p === choisi ? ", valeur retenue" : ""}\nnDCG@10 sur dev : ${q4(p.v)}`, `f-hybride${p === choisi ? " retenu" : ""}`, [
          sv("rect", { x: X(p.a) - 14, y: y0 - 10, width: 28, height: y1 - y0 + 10, class: "zone" }),
          sv("circle", { cx: X(p.a), cy: Y(p.v), r: p === choisi ? 11 : 6, class: "point cible-bulle" }),
          (large || [debut, choisi, fin].includes(p)) && ecrit(X(p.a) + dx, Y(p.v) + dy, large ? q4(p.v) : q3(p.v), "valeur", ancre)]);
      }),
      ecrit(0, 14, "nDCG@10 moyen sur dev", "t-axe"),
      ecrit(x1, h - 8, large ? "alpha : 0 = BM25 seul, 1 = dense seul" : "alpha (0 : BM25, 1 : dense)", "t-axe", "end")] };
  };
  return graphique({
    titre: "Choix d’alpha pour l’hybride de la partie 2", jeu: "Sur dev",
    texte: `Le score le plus haut est obtenu avec alpha\u00a0=\u00a0${nombre(sommet.a, 1)}, mais les valeurs voisines sont presque équivalentes. L’axe vertical ne part pas de zéro. Le système final a son propre réglage, alpha\u00a0=\u00a0${nombre(g.retenus.alpha_final, 1)}.`,
    alt: `Courbe du nDCG@10 sur dev selon alpha : ${q4(debut.v)} avec BM25 seul, ${q4(choisi.v)} pour la valeur retenue ${nombre(choisi.a, 1)}, ${q4(fin.v)} avec la recherche dense seule.`,
    tracer, entetes: ["alpha", "nDCG@10"], lignes: points.map((p) => [nombre(p.a, 1), q4(p.v)]),
  });
}

function graphiqueVariantes(g) {
  const mesures = Object.keys(g.pretraitement[0]).filter((c) => c !== "Méthode");
  const max = Math.max(...g.pretraitement.flatMap((l) => mesures.map((c) => l[c])));
  const [a, b] = g.pretraitement;
  return graphique({
    titre: "Variantes A et B du prétraitement", jeu: "Sur dev",
    texte: "La variante B ramène les mots à leur racine, la variante A les garde tels quels. B est au-dessus de A sur chaque mesure et a été retenue. L’écart n’a pas été testé statistiquement.",
    alt: `Barres des variantes A et B de BM25 sur dev. ${mesures.map((c) => `${c} : ${q4(a[c])} pour A, ${q4(b[c])} pour B`).join(" ; ")}.`,
    tracer: barresGroupees(mesures.map((c) => ({
      titre: c, axe: "Score moyen sur dev", format: q4, max,
      lignes: g.pretraitement.map((l) => ({ nom: l["Méthode"], classe: famille(l["Méthode"]), v: l[c], bulle: `${l["Méthode"]}\n${c} sur dev : ${q4(l[c])}` })),
    })), 3),
    entetes: ["Méthode", ...mesures], lignes: g.pretraitement.map((l) => [l["Méthode"], ...mesures.map((c) => q4(l[c]))]),
  });
}

function graphiqueReranking(g) {
  const [sans, avec] = g.reranking;
  const nom = (l) => (l === sans ? "Système final" : "Avec reranking");
  const ligne = (l, c, texte) => ({ nom: nom(l), classe: famille(l["Méthode"]), final: l === sans, v: l[c], bulle: `${nom(l)}\n${texte}` });
  return graphique({
    titre: "Effet du reranking sur le système final", jeu: "Sur dev",
    texte: `Avec le reranking, le nDCG@10 baisse de ${q4(Math.abs(avec["Différence"]))} (intervalle à 95 % de ${q4(avec["IC95 bas"])} à ${q4(avec["IC95 haut"])}, p\u00a0=\u00a0${q4(avec["p"])}) et la réponse est beaucoup plus lente. Comparaison exploratoire, hors correction de Holm.`,
    alt: `Barres sur dev, sans puis avec reranking. nDCG@10 : ${q4(sans["nDCG@10"])} puis ${q4(avec["nDCG@10"])}. Temps médian : ${duree(sans["Médiane (ms)"])} puis ${duree(avec["Médiane (ms)"])}.`,
    tracer: barresGroupees([
      { titre: "Qualité", axe: "nDCG@10 moyen sur dev", format: q4, lignes: [sans, avec].map((l) => ligne(l, "nDCG@10", `nDCG@10 sur dev : ${q4(l["nDCG@10"])}`)) },
      { titre: "Temps de réponse", axe: "Temps médian, en secondes", format: duree, graduation: (v) => nombre(v / 1000),
        lignes: [sans, avec].map((l) => ligne(l, "Médiane (ms)", `Médiane : ${duree(l["Médiane (ms)"])}\n95e centile : ${duree(l["P95 (ms)"])}`)) }], 2),
    entetes: ["Méthode", "nDCG@10", "Médiane", "95e centile"],
    lignes: [sans, avec].map((l) => [nom(l), q4(l["nDCG@10"]), duree(l["Médiane (ms)"]), duree(l["P95 (ms)"])]),
  });
}

// --- Vitesse ----------------------------------------------------------------------------
function graphiqueNuage(r) {
  const points = r.synthese.map((x) => ({ m: x["Méthode"], q: x["nDCG@10"], ms: ligneDe(r.latence, x["Méthode"])["Médiane (ms)"] }));
  const final = points.find((p) => estFinal(p.m));
  const tracer = (w) => {
    const large = w >= 760;
    const h = large ? 540 : 500, x0 = 58, x1 = w - 16, y0 = 34, y1 = h - 62;
    const [min, max] = [Math.min(...points.map((p) => p.q)), Math.max(...points.map((p) => p.q))];
    const marge = (max - min) * 0.13;
    const X = (ms) => x0 + Math.log10(ms) / 4 * (x1 - x0), Y = (q) => y1 - (q - min + marge) / (max - min + 2 * marge) * (y1 - y0);
    const { valeurs, decimales } = graduations(min - marge, max + marge, 5);
    // Place des noms autour des points, pour qu'aucun ne se chevauche : décalages et alignement
    const places = {
      "Dense BGE": [16, large ? 14 : 13, "start"], "Dense BGE + Rocchio": [16, large ? -20 : -3, "start"],
      "Hybride partie 2": large ? [-16, -4, "end"] : [0, -16, "middle"],
      "Hybride partie 2 + reranking": [large ? 0 : 20, large ? -36 : -20, large ? "middle" : "end"],
      "BM25 (B)": large ? [16, -4, "start"] : [-6, 26, "start"],
    };
    return { hauteur: h, formes: [
      valeurs.map((v) => [trait(x0, Y(v), x1, Y(v), "t-grille"), ecrit(x0 - 10, Y(v) + 5, nombre(v, decimales), "t-axe", "end")]),
      [1, 10, 100, 1000, 10000].map((ms, i) => [trait(X(ms), y0, X(ms), y1, "t-grille"), ecrit(X(ms), y1 + 22, ms < 1000 ? `${ms}\u00a0ms` : `${ms / 1000}\u00a0s`, "t-axe", i === 4 ? "end" : "middle")]),
      // Le système final est tracé en dernier : il reste au premier plan
      [...points.filter((p) => p !== final), final].map((p) => {
        const [dx, dy, ancre] = places[p.m] ?? [p === final ? 20 : 16, large ? -4 : 5, "start"];
        const [x, y] = [X(p.ms), Y(p.q)];
        const court = p.m.includes("reranking") ? "Partie 2 + reranking" : p.m.replace("Dense ", "");
        return marque(`${nomComplet(p.m)}\nnDCG@10 sur test : ${q4(p.q)}\nTemps médian : ${duree(p.ms)}`, `${famille(p.m)} nuage ${p === final ? "final" : ""}`, [
          sv("circle", { cx: x, cy: y, r: p === final ? 13 : 9, class: "point cible-bulle" }),
          ecrit(x + dx, y + dy, large ? nomCourt(p.m) : p === final ? "Système final" : court, "nom", ancre),
          large && ecrit(x + dx, y + dy + 18, `${q4(p.q)} · ${duree(p.ms)}`, "discret", ancre)]);
      }),
      ecrit(0, 14, "nDCG@10 moyen sur test", "t-axe"),
      ecrit(x1, h - 8, large ? "Temps de réponse médian par requête, échelle logarithmique" : "Temps médian, échelle logarithmique", "t-axe", "end")] };
  };
  return graphique({
    titre: "Qualité selon le temps de réponse", jeu: "Sur test",
    texte: "Plus un point est haut, meilleur est le classement. Plus il est à gauche, plus la réponse est rapide. L’axe vertical ne part pas de zéro. Les temps dépendent de la machine décrite plus bas.",
    alt: `Nuage de points des ${points.length} méthodes, temps médian et nDCG@10 sur test. Le système final obtient ${q4(final.q)} en ${duree(final.ms)}.`,
    tracer, entetes: ["Méthode", "nDCG@10", "Médiane"], lignes: points.map((p) => [nomComplet(p.m), q4(p.q), duree(p.ms)]),
  });
}

// --- Corpus -------------------------------------------------------------------------------
function graphiqueDocuments(g) {
  const valeur = (nom) => g.resume.find((l) => l["Mesure"] === nom)["Valeur"];
  const [total, q1, mediane, q3e, maxi] = ["Documents", "Premier quartile", "Médiane", "Troisième quartile", "Maximum"].map(valeur);
  const classes = g.documents;
  const mots = (c) => `${nombre(c["Début"])} à ${nombre(c["Fin"] - 1)} mots`;
  const tracer = (w) => {
    const h = 400, x0 = 46, x1 = w - 4, y0 = 58, y1 = h - 62;
    const xm = classes[classes.length - 1]["Fin"], ym = Math.max(...classes.map((c) => c["Documents"]));
    const X = (v) => x0 + v / xm * (x1 - x0), Y = (v) => y1 - v / ym * (y1 - y0);
    const { valeurs } = graduations(0, ym, 4);
    const enX = graduations(0, xm, w < 640 ? 3 : 8).valeurs;
    return { hauteur: h, formes: [
      valeurs.map((v) => [trait(x0, Y(v), x1, Y(v), "t-grille"), ecrit(x0 - 8, Y(v) + 5, nombre(v), "t-axe", "end")]),
      enX.map((v) => ecrit(X(v), y1 + 22, nombre(v), "t-axe", "middle")),
      classes.map((c) => marque(`${mots(c)}\n${pluriel(c["Documents"], "document")}`, "f-corpus", [
        sv("rect", { x: X(c["Début"]), y: y0, width: X(c["Fin"]) - X(c["Début"]), height: y1 - y0, class: "zone" }),
        sv("rect", { x: X(c["Début"]) + 0.5, y: Y(c["Documents"]), width: X(c["Fin"]) - X(c["Début"]) - 1, height: y1 - Y(c["Documents"]), class: "barre colonne cible-bulle" })])),
      trait(x0, y1, x1, y1, "t-zero"),
      trait(X(mediane), y0 - 22, X(mediane), y1, "t-choix"),
      ecrit(X(mediane) + 8, y0 - 14, `Médiane : ${nombre(mediane)} mots`, "t-fort"),
      ecrit(x1, y1 - 34, `Plus long : ${nombre(maxi)} mots`, "t-axe", "end"), trait(X(maxi), y1 - 26, X(maxi), y1 - 6, "t-repere"),
      ecrit(0, 14, "Nombre de documents", "t-axe"),
      ecrit(x1, h - 8, "Longueur du document, en mots", "t-axe", "end")] };
  };
  return graphique({
    titre: "Longueur des documents", jeu: "Tout le corpus",
    texte: `La moitié des ${nombre(total)} documents comptent entre ${nombre(q1)} et ${nombre(q3e)} mots, titre non compté. Quelques-uns sont beaucoup plus longs.`,
    alt: `Histogramme de la longueur de ${nombre(total)} documents. Médiane de ${nombre(mediane)} mots, maximum de ${nombre(maxi)} mots.`,
    tracer, entetes: ["Longueur", "Documents"], lignes: classes.filter((c) => c["Documents"]).map((c) => [mots(c), nombre(c["Documents"])]),
  });
}

function graphiquePartitions(g) {
  const colonnes = ["Requêtes", "Jugements"];
  return graphique({
    titre: "Requêtes et jugements par partition", jeu: "Train, dev et test",
    texte: "Dev sert aux réglages et test à la mesure finale. Train n’est pas utilisé, car aucun modèle n’est entraîné. Un jugement associe une requête à un document pertinent. Les deux échelles sont différentes.",
    alt: `Barres des trois partitions. ${g.partitions.map((l) => `${l["Partition"]} : ${nombre(l["Requêtes"])} requêtes et ${nombre(l["Jugements"])} jugements`).join(" ; ")}.`,
    tracer: barresGroupees(colonnes.map((c) => ({
      titre: c, axe: `Nombre de ${c.toLowerCase()}`, format: (v) => nombre(v),
      lignes: g.partitions.map((l) => ({ nom: l["Partition"], classe: "f-corpus", v: l[c], bulle: `Partition ${l["Partition"]}\n${nombre(l[c])} ${c.toLowerCase()}` })),
    })), 2),
    entetes: ["Partition", ...colonnes], lignes: g.partitions.map((l) => [l["Partition"], ...colonnes.map((c) => nombre(l[c]))]),
  });
}

// --- Paraphrases ----------------------------------------------------------------------------
let motifs = 0;
function graphiqueDoubles(sens, nbPaires) {
  const max = Math.max(...sens.flatMap((l) => [l["Original"], l["Paraphrase"]]));
  const tracer = (w) => {
    const cle = `m${++motifs}`;
    const nomMax = Math.max(...sens.map((l) => largeurTexte(nomCourt(l["Méthode"]))));
    const aGauche = w - nomMax > 260;
    const x0 = aGauche ? Math.ceil(nomMax) + 14 : 0, pas = aGauche ? 56 : 76, haut = 8;
    const lb = w - x0 - 58, bas = haut + sens.length * pas;
    const pos = (v) => x0 + v / max * lb;
    const { valeurs, decimales } = graduations(0, max, lb < 260 ? 3 : 4);
    const familles = [...new Set(sens.map((l) => famille(l["Méthode"])))];
    return { hauteur: bas + 50, formes: [
      sv("defs", {}, familles.map((f) => sv("pattern", { id: `${cle}-${f}`, class: f, width: 7, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
        sv("rect", { width: 7, height: 7, fill: "#fff" }), sv("rect", { width: 3, height: 7, class: "rayure" })))),
      valeurs.map((v) => [trait(pos(v), haut, pos(v), bas, "t-grille"), ecrit(pos(v), bas + 18, nombre(v, decimales), "t-axe", v ? "middle" : "start")]),
      trait(x0, haut, x0, bas, "t-zero"),
      sens.map((l, i) => {
        const m = l["Méthode"], y = haut + i * pas + (aGauche ? 4 : 22);
        const barre = (v, dy, plein) => [
          sv("rect", { x: x0, y: y + dy, width: pos(v) - x0, height: 21, rx: 5, class: `barre${plein ? " cible-bulle" : " rayee"}`, style: plein ? null : `fill: url(#${cle}-${famille(m)})` }),
          ecrit(pos(v) + 8, y + dy + 16, q3(v), "valeur")];
        return marque(`${nomComplet(m)}\nTerme technique : ${q4(l["Original"])}\nLangage courant : ${q4(l["Paraphrase"])}`, `${famille(m)} ${estFinal(m) ? "final" : ""}`, [
          sv("rect", { x: 0, y: haut + i * pas, width: w, height: pas, class: "zone" }),
          aGauche ? ecrit(x0 - 14, y + 28, nomCourt(m), "", "end") : ecrit(0, y - 7, nomCourt(m)),
          barre(l["Original"], 0, true), barre(l["Paraphrase"], 24, false)]);
      }),
      ecrit(x0, bas + 42, "nDCG@10 moyen sur test", "t-axe")] };
  };
  const cles = el("ul", { class: "legende cles", "aria-hidden": "true" },
    el("li", {}, el("i", { class: "cle" }), "Terme technique"), el("li", {}, el("i", { class: "cle rayee" }), "Langage courant"));
  const baisse = sens.every((l) => l["Paraphrase"] < l["Original"]);
  return graphique({
    titre: "Comparaison des méthodes", jeu: "Sur test",
    texte: `${baisse ? "Chaque méthode perd en qualité avec le langage courant. " : ""}Avec ${nbPaires} requêtes, les petits écarts entre méthodes ne permettent pas de les départager.`,
    alt: `Barres doubles du nDCG@10 moyen de ${sens.length} méthodes. ${sens.map((l) => `${nomComplet(l["Méthode"])} : ${q3(l["Original"])} puis ${q3(l["Paraphrase"])}`).join(" ; ")}.`,
    tracer, legende: cles, entetes: ["Méthode", "Technique", "Courant"], lignes: sens.map((l) => [nomComplet(l["Méthode"]), q4(l["Original"]), q4(l["Paraphrase"])]),
  });
}

function graphiquePaires(paires, methode, lienPaire) {
  const triees = [...paires].sort((a, b) => a.ecart - b.ecart || a.original.localeCompare(b.original, "en"));
  const compte = (nom) => triees.filter((p) => sensDe(p.ecart) === nom).length;
  const resume = `${compte("baisse")} en baisse, ${compte("stable")} stable${s(compte("stable"))}, ${compte("hausse")} en hausse`;
  const tracer = (w) => {
    const nomMax = Math.max(...triees.map((p) => largeurTexte(p.original)));
    const aGauche = w - nomMax > 220;
    const x0 = (aGauche ? Math.ceil(nomMax) + 24 : 9), x1 = w - (aGauche ? 74 : 9), pas = aGauche ? 26 : 44, haut = 26;
    const X = (v) => x0 + v * (x1 - x0), bas = haut + triees.length * pas;
    return { hauteur: bas + 50, formes: [
      ecrit(w - 2, 14, "Écart", "t-axe", "end"),
      [0, 0.25, 0.5, 0.75, 1].map((v) => [trait(X(v), haut, X(v), bas, "t-grille"), ecrit(X(v), bas + 18, nombre(v, v % 0.5 ? 2 : v % 1 ? 1 : 0), "t-axe", "middle")]),
      triees.map((p, i) => {
        const [avant, apres] = p.scores[methode];
        const yl = haut + i * pas, y = yl + (aGauche ? pas / 2 : 32);
        const sens = sensDe(p.ecart);
        const change = i > 0 && sensDe(triees[i - 1].ecart) !== sens;
        return [marque(`${p.original} → ${p.paraphrase}\nAvant : ${q4(avant)}\nAprès : ${q4(apres)}\nÉcart : ${signeNombre(p.ecart, 4)}`, "paire-g", [
          sv("rect", { x: 0, y: yl, width: w, height: pas, class: "zone" }),
          ecrit(aGauche ? x0 - 24 : 0, aGauche ? y + 5 : yl + 17, p.original, "nom", aGauche ? "end" : "start"),
          trait(X(avant), y, X(apres), y, "tige"),
          sv("circle", { cx: X(avant), cy: y, r: sens === "stable" ? 10 : 7, class: "avant" }), sv("circle", { cx: X(apres), cy: y, r: 7, class: "apres cible-bulle" }),
          ecrit(w - 2, aGauche ? y + 5 : yl + 17, sens === "stable" ? "0" : signeNombre(p.ecart, 3), "valeur", "end")], lienPaire(p)),
        change && trait(0, yl, w, yl, "t-coupure")];
      }),
      ecrit(x0, bas + 42, "nDCG@10 de la requête", "t-axe")] };
  };
  const cles = el("ul", { class: "legende cles", "aria-hidden": "true" },
    el("li", {}, el("i", { class: "cle rond avant" }), "Avant, terme technique"), el("li", {}, el("i", { class: "cle rond apres" }), "Après, langage courant"));
  return graphique({
    titre: `Les ${paires.length} paires en un coup d’œil`, jeu: "Sur test",
    texte: `${nomComplet(methode)} : ${resume}. Cliquez sur une paire pour voir son détail.`,
    alt: `Points reliés, score avant et après pour ${paires.length} paires, de la plus forte baisse à la plus forte hausse. ${resume}.`,
    tracer, legende: cles, entetes: ["Requête", "Avant", "Après", "Écart"],
    lignes: triees.map((p) => [p.original, ...p.scores[methode].map(q4), signeNombre(p.ecart, 4)]),
  });
}
