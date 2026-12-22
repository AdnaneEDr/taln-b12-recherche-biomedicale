"use strict";

const $ = (id) => document.getElementById(id);
const VUES = ["recherche", "comparaison", "resultats", "paraphrases"];
const REFERENCE = "BM25 (B)";
const PANNEAU = [["BM25 (B)", "BM25"], ["Dense BGE", "BGE"]];
const K_DEFAUT = "10";
let config = null;
let demandeEnCours = 0;
let vueActive = null;
const choix = {};                 // sélecteurs de méthode, par vue
const reponses = new Map();       // recherches déjà faites : revenir en arrière ne relance pas le calcul

// Crée un élément. Les textes passent toujours par textContent : aucun HTML n'est interprété.
function el(nom, props = {}, ...enfants) {
  const e = document.createElement(nom);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "style") for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of enfants.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

function dessin(id, classe) {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  const u = document.createElementNS(NS, "use");
  u.setAttribute("href", `#${id}`);
  s.setAttribute("aria-hidden", "true");
  if (classe) s.setAttribute("class", classe);
  s.append(u);
  return s;
}
const icone = (nom) => dessin(`i-${nom}`, "icone");
const signe = (nom) => el("span", { class: "signe" }, icone(nom));

const surligner = (segments) => segments.map(([t, marque]) => (marque ? el("mark", {}, t) : t));
const nombre = (x, d = 0) => Number(x).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d })
  .replace(/\u202f/g, "\u00a0").replace("-", "−");
const signeNombre = (x, d) => (x > 0 ? "+" : "") + nombre(x, d);
const duree = (ms) => (ms >= 1000 ? `${nombre(ms / 1000, 1)}\u00a0s` : `${nombre(ms, ms < 10 ? 1 : 0)}\u00a0ms`);
const s = (n) => (n > 1 ? "s" : "");
const pluriel = (n, mot) => `${nombre(n)} ${mot}${s(n)}`;
const remplir = (hote, ...enfants) => hote.replaceChildren(...enfants.flat().filter(Boolean));

function famille(methode) {
  if (methode.includes("reranking")) return "f-reranking";
  if (methode === config.defaut) return "f-final";
  if (methode.startsWith("BM25")) return "f-bm25";
  return methode.startsWith("Dense") ? "f-dense" : "f-hybride";
}
const jeton = (methode) => el("span", { class: `jeton ${famille(methode)}` });
const nomComplet = (m) => m + (m === config.defaut ? ", système final" : "");
const nomMethode = (m) => el("span", { class: "nom-methode" }, jeton(m), nomComplet(m));

async function appeler(url, corps) {
  let rep;
  try {
    rep = await fetch(url, corps && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
  } catch {
    throw new Error("Le serveur ne répond pas. Vérifiez qu’il est lancé, puis réessayez.");
  }
  const donnees = await rep.json().catch(() => null);
  if (!rep.ok || !donnees) throw new Error((donnees && donnees.erreur) || "Le serveur a rencontré une erreur. Réessayez.");
  return donnees;
}

async function chercher(requete, methode, k) {
  const cle = JSON.stringify([requete, methode, k]);
  if (!reponses.has(cle)) {
    const r = await appeler("/api/recherche", { requete, methode, k });
    if (reponses.size >= 40) reponses.delete(reponses.keys().next().value);
    reponses.set(cle, r);
  }
  return reponses.get(cle);
}

let mesuresLues = null;
function mesures() {
  mesuresLues ??= appeler("/api/resultats").catch((e) => { mesuresLues = null; throw e; });
  return mesuresLues;
}
const ligneDe = (table, methode) => table.find((l) => l["Méthode"] === methode);
const nbTest = (r) => Math.max(...r.tests.map((t) => t["Requêtes"]));
function gain(r) {
  const [a, b] = [REFERENCE, config.defaut].map((m) => ligneDe(r.synthese, m)["nDCG@10"]);
  return Math.round((b / a - 1) * 100);
}

// --- États : attente, vide, erreur --------------------------------------------
const annoncer = (texte) => { $("annonce").textContent = texte; };

function attente(methodes, n = 5) {
  const lent = methodes.some((m) => config.methodes.find((x) => x.nom === m)?.lente);
  const texte = lent ? "Reranking en cours" : "Recherche en cours";
  annoncer(texte);
  return el("div", { class: "en-attente" },
    el("p", { class: "attente" }, texte, lent && el("small", {}, "50 documents à relire un par un, cela prend plusieurs secondes.")),
    silhouettes(n));
}
const silhouettes = (n) => el("div", { class: "silhouettes", "aria-hidden": "true" }, Array.from({ length: n }, (_, i) =>
  el("div", { class: "silhouette", style: { "--i": i } }, el("span"), el("div", {}, el("i"), el("i"), el("i"), el("i")))));

function message(titre, texte, action, faire, alerte) {
  return el("div", { class: "message entre", role: alerte ? "alert" : null }, dessin("dessin-vide"),
    el("div", {}, el("h2", {}, titre), el("p", {}, texte), el("button", { type: "button", class: "bouton", onclick: faire }, action)));
}
const messageErreur = (e, refaire = router) => message("La demande n’a pas abouti", e.message, "Réessayer", refaire, true);

// Contrôle de la requête, avant l'envoi. L'alerte propose toujours une correction.
function verifier(champ, sortie, essayer) {
  const q = champ.value.trim();
  const max = config.longueur_max;
  remplir(sortie);
  champ.removeAttribute("aria-invalid");
  if (q && q.length <= max) return q;
  const exemple = config.exemples[0];
  const action = q
    ? ["Raccourcir", () => { champ.value = q.slice(0, max).trim(); verifier(champ, sortie, essayer); champ.focus(); }]
    : [`Essayer « ${exemple} »`, () => { champ.value = exemple; essayer(); }];
  remplir(sortie, signe("alerte"),
    el("span", {}, q ? `La requête fait ${q.length} caractères, le maximum est ${max}.` : "Saisissez une requête."),
    el("button", { type: "button", class: "bouton", onclick: action[1] }, action[0]));
  champ.setAttribute("aria-invalid", "true");
  champ.focus();
  return null;
}

// --- Adresses : chaque recherche a un lien partageable ------------------------
const adresse = (vue, params) => `#/${vue}?${new URLSearchParams(params)}`;
function aller(vue, params) {
  const h = adresse(vue, params);
  if (location.hash === h) router(); else location.hash = h;
}

// --- Choix d'une méthode -------------------------------------------------------
function creerChoix(id, prefixe, valeur, auChangement, classe = "") {
  const hote = $(id);
  const bouton = el("button", { type: "button", class: "pastille", "aria-expanded": "false", "aria-controls": `${id}-menu` });
  const menu = el("fieldset", { class: "menu", id: `${id}-menu`, hidden: true }, el("legend", { class: "cache" }, prefixe),
    config.methodes.map((m) => el("label", {},
      el("input", { type: "radio", name: id, value: m.nom, class: "cache" }), jeton(m.nom),
      el("strong", {}, nomComplet(m.nom)), el("small", {}, m.description))));
  let avant = valeur;
  const objet = {
    get valeur() { return valeur; },
    set valeur(m) {
      if (!config.methodes.some((x) => x.nom === m)) return;
      valeur = m;
      menu.querySelectorAll("input").forEach((r) => { r.checked = r.value === m; });
      // Sur la pastille citron, un repère citron ne se verrait pas
      remplir(bouton, classe && jeton(m), el("span", {}, el("span", { class: "prefixe" }, `${prefixe} : `), m, el("span", { class: "suffixe" }, nomComplet(m).slice(m.length))), icone("chevron"));
    },
  };
  const ouvrir = () => {
    avant = valeur;
    menu.hidden = false;
    bouton.setAttribute("aria-expanded", "true");
    menu.style.left = "0";
    menu.style.maxHeight = `${Math.max(300, innerHeight - menu.getBoundingClientRect().top - 24)}px`;
    const depasse = menu.getBoundingClientRect().right - (document.documentElement.clientWidth - 16);
    if (depasse > 0) menu.style.left = `${-depasse}px`;
    const coche = menu.querySelector(":checked");
    coche.focus({ preventScroll: true });
    const ligne = coche.closest("label");           // la méthode choisie est visible en entier dès l'ouverture
    menu.scrollTop = Math.max(0, ligne.offsetTop + ligne.offsetHeight + 10 - menu.clientHeight);
  };
  const fermer = (rendreFocus) => {
    if (menu.hidden) return;
    menu.hidden = true;
    bouton.setAttribute("aria-expanded", "false");
    if (rendreFocus) bouton.focus({ preventScroll: true });
    if (valeur !== avant) auChangement(valeur);
  };
  bouton.addEventListener("click", () => (menu.hidden ? ouvrir() : fermer(true)));
  menu.addEventListener("change", (e) => { objet.valeur = e.target.value; });
  // Un clic choisit et ferme ; les flèches parcourent la liste, Entrée ou Échap la ferment
  menu.addEventListener("click", (e) => { if (e.detail > 0 && e.target.closest("label")) setTimeout(() => fermer(true)); });
  hote.addEventListener("keydown", (e) => {
    if (menu.hidden || !["Escape", "Enter"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "Escape") objet.valeur = avant;
    fermer(true);
  });
  hote.addEventListener("focusout", (e) => { if (e.relatedTarget && !hote.contains(e.relatedTarget)) fermer(false); });
  document.addEventListener("pointerdown", (e) => { if (!hote.contains(e.target)) fermer(false); });
  hote.className = `choix ${classe}`;
  remplir(hote, bouton, menu);
  objet.valeur = valeur;
  return objet;
}

// --- Liste de documents ----------------------------------------------------------
// Largeur des barres : part du meilleur score. Un cross-encoder donne des scores négatifs : on étale alors entre le dernier et le premier.
function echelle(resultats) {
  const [haut, bas] = [resultats[0].score, resultats[resultats.length - 1].score];
  if (bas >= 0 && haut > 0) return (x) => x / haut;
  return (x) => (haut === bas ? 1 : 0.06 + 0.94 * (x - bas) / (haut - bas));
}

function badgeCommun(d, autre) {
  if (!autre) return null;
  const rang = autre.rangs.get(d.id);
  if (!rang) return null;
  if (autre.cote === "droite") return el("span", { class: "badge commun" }, icone("droite"), `En commun, rang ${rang} à droite`);
  const ecart = rang - d.rang;
  if (!ecart) return el("span", { class: "badge commun" }, icone("stable"), "En commun, même rang");
  return el("span", { class: "badge commun" }, icone(ecart > 0 ? "hausse" : "baisse"),
    `En commun, ${ecart > 0 ? "monte" : "descend"} de ${pluriel(Math.abs(ecart), "place")}`);
}

function ficheDocument(d, i, part, jugee, autre) {
  const commun = badgeCommun(d, autre);
  return el("li", { class: `doc entre${commun ? " en-commun" : ""}`, style: { "--i": i } },
    el("span", { class: "rang" }, el("span", { class: "cache" }, "Rang "), String(d.rang)),
    el("div", {},
      el("h3", { lang: "en" }, surligner(d.titre)),
      el("p", { lang: "en" }, surligner(d.extrait)),
      el("div", { class: "meta" }, el("div", { class: "infos" }, commun,
        jugee && d.pertinence > 0 && el("span", { class: "badge" }, icone("oui"), d.pertinence > 1 ? "Très pertinent" : "Pertinent"),
        el("span", {}, d.id)),
        el("span", { class: "jauge", "aria-hidden": "true" }, el("i", { style: { width: `${part * 100}%` } })),
        el("strong", {}, el("span", { class: "cache" }, "Score "), nombre(d.score, 3))),
      el("details", {}, el("summary", {}, "Texte complet", icone("chevron")), el("p", { lang: "en" }, surligner(d.texte)))));
}

function liste(r, autre) {
  const part = echelle(r.resultats);
  return el("ol", { class: "liste" }, r.resultats.map((d, i) => ficheDocument(d, i, part(d.score), r.jugements, autre)));
}

function aucunDocument(r, vue, params) {
  const dejaFinal = r.methode === config.defaut;
  return message("Aucun document trouvé", "Aucun document ne contient les mots de cette requête. Le système final cherche aussi par le sens.",
    dejaFinal ? `Essayer « ${config.exemples[0]} »` : "Chercher avec le système final",
    () => aller(vue, dejaFinal ? { ...params, q: config.exemples[0] } : params));
}

const nbPertinents = (r) => r.resultats.filter((d) => d.pertinence > 0).length;
function phrasePertinents(r) {
  if (!r.jugements) return null;
  const n = nbPertinents(r);
  return `${nombre(n)} pertinent${s(n)} sur ${nombre(r.jugements.total)} connu${s(r.jugements.total)}`;
}

// --- Recherche ---------------------------------------------------------------------
const paramsRecherche = () => ({ q: $("q").value.trim(), m: choix.m.valeur, k: $("k").value });
function lancerRecherche() {
  if (verifier($("q"), $("q-erreur"), lancerRecherche)) aller("recherche", paramsRecherche());
}
const relancer = () => { if (!$("grille").hidden && $("q").value.trim()) lancerRecherche(); };

async function vueRecherche(p) {
  const sortie = $("sortie-recherche");
  remplir($("q-erreur"));
  $("q").removeAttribute("aria-invalid");
  $("q").value = p.get("q") ?? "";
  choix.m.valeur = p.get("m") ?? choix.m.valeur;
  if (p.get("k")) $("k").value = p.get("k");
  if (!$("k").value) $("k").value = K_DEFAUT;
  const q = p.has("q") ? verifier($("q"), $("q-erreur"), lancerRecherche) : null;
  $("accueil").hidden = Boolean(q);
  $("grille").hidden = !q;
  $("form-recherche").querySelector(".bouton").disabled = false;
  const n = ++demandeEnCours;
  if (!q) { afficherChiffres(); return; }
  afficherPanneau();
  const bouton = $("form-recherche").querySelector(".bouton");
  bouton.disabled = true;
  remplir(sortie, attente([choix.m.valeur]));
  try {
    const r = await chercher(q, choix.m.valeur, Number($("k").value));
    if (n !== demandeEnCours) return;
    const texte = pluriel(r.resultats.length, "document");
    annoncer(texte);
    if (!r.resultats.length) remplir(sortie, aucunDocument(r, "recherche", { ...paramsRecherche(), m: config.defaut }));
    else {
      remplir(sortie,
        el("div", { class: "bilan" }, el("strong", {}, texte),
          r.jugements && el("span", { class: "pertinents", title: `Requête ${r.jugements.qid} du jeu de test` }, phrasePertinents(r)),
          el("span", {}, `Réponse en ${duree(r.duree_ms)}`)),
        liste(r),
        el("p", { class: "legende-score" }, r.resultats[r.resultats.length - 1].score < 0
          ? "La barre place chaque score entre le dernier et le premier document affichés."
          : "La barre compare chaque score à celui du premier document."));
    }
  } catch (e) {
    if (n === demandeEnCours) remplir(sortie, messageErreur(e));
  } finally {
    if (n === demandeEnCours) bouton.disabled = false;
  }
}

async function afficherPanneau() {
  const hote = $("panneau");
  if (hote.childElementCount) return;
  try {
    const r = await mesures();
    const lignes = [...PANNEAU, [config.defaut, "Système final"]].map(([m, nom]) => [m, nom, ligneDe(r.synthese, m)["nDCG@10"]]);
    const max = Math.max(...lignes.map((l) => l[2]));
    remplir(hote,
      el("h2", {}, "Le système final gagne ", el("em", {}, `${gain(r)}\u00a0%`), " sur BM25"),
      el("dl", {}, lignes.map(([m, nom, v]) => el("div", { class: famille(m) }, el("dt", {}, el("span", {}, nom), el("span", {}, nombre(v, 3))),
        el("dd", { "aria-hidden": "true" }, el("i", { style: { width: `${v / max * 100}%` } }))))),
      el("p", {}, `nDCG@10 sur ${nbTest(r)} requêtes de test`),
      el("a", { href: "#/resultats" }, "Voir tous les résultats"));
    hote.hidden = false;
  } catch { hote.hidden = true; }      // la recherche reste utilisable sans les CSV
}

async function afficherChiffres() {
  const hote = $("chiffres");
  if (hote.childElementCount) return;
  try {
    const r = await mesures();
    const chiffre = (v, texte) => el("div", { class: "chiffre" }, el("strong", {}, v), el("p", {}, texte));
    remplir(hote,
      chiffre(`+${gain(r)}\u00a0%`, `de qualité de classement face à BM25, sur ${nbTest(r)} requêtes de test`),
      chiffre(nombre(config.methodes.length), "méthodes à essayer et à comparer sur vos requêtes"),
      chiffre(duree(ligneDe(r.latence, config.defaut)["Médiane (ms)"]), "de temps de réponse médian mesuré pour le système final"));
  } catch { remplir(hote); }
}

// --- Comparaison ----------------------------------------------------------------------
function afficherDeux(oui) {
  $("deux").checked = oui;
  $("bloc-cq2").hidden = !oui;
  $("cq1-nom").textContent = oui ? "Requête de gauche" : "Requête en anglais";
  $("cq1").placeholder = oui ? "Requête de gauche" : "Votre requête en anglais";
}
function lancerComparaison() {
  const q = verifier($("cq1"), $("cq-erreur"), lancerComparaison);
  if (!q) return;
  const deux = $("deux").checked;
  if (deux && !verifier($("cq2"), $("cq-erreur"), lancerComparaison)) return;
  aller("comparaison", { q, ...(deux ? { q2: $("cq2").value.trim() } : {}), m1: choix.m1.valeur, m2: choix.m2.valeur });
}
const relancerComparaison = () => { if ($("sortie-comparaison").querySelector(".colonnes, .message")) lancerComparaison(); };

function essais() {
  const [bph, prostate, , , splenda] = config.exemples;
  const cas = [
    { q: prostate, m1: REFERENCE, m2: config.defaut },
    { q: bph, q2: prostate, m1: config.defaut, m2: config.defaut },
    { q: splenda, m1: REFERENCE, m2: "Dense BGE" },
  ];
  return [el("h2", {}, "Trois comparaisons pour commencer"),
    el("ul", { class: "essais" }, cas.map((c) => el("li", {}, el("a", { href: adresse("comparaison", c) },
      el("strong", { lang: "en" }, c.q2 ? `${c.q} / ${c.q2}` : c.q), nomMethode(c.m1), el("span", { class: "vers" }, icone("droite"), nomMethode(c.m2))))))];
}

async function vueComparaison(p) {
  const sortie = $("sortie-comparaison");
  const bouton = $("form-comparaison").querySelector(".bouton");
  remplir($("cq-erreur"));
  $("cq1").value = p.get("q") ?? "";
  $("cq2").value = p.get("q2") ?? "";
  afficherDeux(p.has("q2"));
  choix.m1.valeur = p.get("m1") ?? choix.m1.valeur;
  choix.m2.valeur = p.get("m2") ?? choix.m2.valeur;
  bouton.disabled = false;
  const n = ++demandeEnCours;
  const q1 = p.has("q") ? verifier($("cq1"), $("cq-erreur"), lancerComparaison) : null;
  const q2 = q1 && (p.has("q2") ? verifier($("cq2"), $("cq-erreur"), lancerComparaison) : q1);
  if (!q1 || !q2) { remplir(sortie, essais()); return; }
  const [m1, m2] = [choix.m1.valeur, choix.m2.valeur];
  bouton.disabled = true;
  remplir(sortie, attente([m1, m2], 4));
  try {
    const [a, b] = await Promise.all([chercher(q1, m1, 10), chercher(q2, m2, 10)]);
    if (n !== demandeEnCours) return;
    const rangs = (r) => new Map(r.resultats.map((d) => [d.id, d.rang]));
    const [ra, rb] = [rangs(a), rangs(b)];
    const communs = [...ra.keys()].filter((d) => rb.has(d)).length;
    const colonne = (r, autre) => {
      const details = [pluriel(r.resultats.length, "document"), phrasePertinents(r), duree(r.duree_ms)].filter(Boolean).join(" · ");
      return el("section", { "aria-label": nomComplet(r.methode) },
        el("div", { class: `tete-colonne ${famille(r.methode)}` }, el("h2", {}, nomComplet(r.methode)),
          el("p", {}, "« ", el("span", { lang: "en" }, r.requete), " »"), el("p", {}, details)),
        r.resultats.length ? liste(r, autre) : aucunDocument(r, "recherche", { q: r.requete, m: config.defaut, k: K_DEFAUT }));
    };
    const texte = communs ? `document${s(communs)} en commun` : "document en commun";
    annoncer(`${communs} ${texte}`);
    remplir(sortie,
      el("p", { class: "commun-total" }, el("strong", {}, nombre(communs)), el("span", {}, texte, el("br"), "dans les 10 premiers de chaque côté")),
      el("div", { class: "colonnes" }, colonne(a, { cote: "droite", rangs: rb }), colonne(b, { cote: "gauche", rangs: ra })));
  } catch (e) {
    if (n === demandeEnCours) remplir(sortie, messageErreur(e));
  } finally {
    if (n === demandeEnCours) bouton.disabled = false;
  }
}

// --- Résultats --------------------------------------------------------------------------
function info(texte) {
  return { onpointermove: (e) => placerBulle(texte, e.clientX, e.clientY), onpointerleave: cacherBulle };
}
const ligneGraphique = (m, ...piste) => el("div", { class: `ligne ${famille(m)}${m === config.defaut ? " choisi" : ""}` }, el("span", {}, m), ...piste);

function barres(titre, sousTitre, lignes, colonne) {
  const max = Math.max(...lignes.map((l) => l[colonne]));
  return el("section", { class: "bloc" }, el("h2", {}, titre), el("p", {}, sousTitre),
    el("div", { class: "barres" }, lignes.map((l) => ligneGraphique(l["Méthode"],
      el("div", { class: "piste", ...info(`${l["Méthode"]}\n${colonne} : ${nombre(l[colonne], 4)}`) },
        el("i", { style: { width: `calc((100% - 64px) * ${l[colonne] / max})` } }), el("b", {}, nombre(l[colonne], 3)))))));
}

function pointsLatence(lignes) {
  const pos = (ms) => `${(Math.log10(Math.max(ms, 1)) / 4) * 100}%`;           // de 1 ms à 10 s
  return el("section", { class: "bloc" }, el("h2", {}, "Temps de réponse médian"),
    el("p", {}, "Échelle logarithmique : chaque repère vaut dix fois le précédent. Plus le point est à gauche, plus la méthode est rapide."),
    el("div", { class: "barres points" }, lignes.map((l) => ligneGraphique(l["Méthode"],
      el("div", { class: "piste", ...info(`${l["Méthode"]}\nMédiane : ${duree(l["Médiane (ms)"])}\n95e centile : ${duree(l["P95 (ms)"])}`) },
        el("i", { style: { left: pos(l["Médiane (ms)"]) } }), el("b", { style: { left: pos(l["Médiane (ms)"]) } }, duree(l["Médiane (ms)"]))))),
    el("div", { class: "ligne", "aria-hidden": "true" }, el("span", { class: "axe-vide" }), el("div", { class: "axe" },
      [1, 10, 100, 1000, 10000].map((ms) => el("span", { style: { left: pos(ms) } }, ms < 1000 ? `${ms}\u00a0ms` : `${ms / 1000}\u00a0s`))))));
}

function tableauComplet(r) {
  const latence = new Map(r.latence.map((l) => [l["Méthode"], l]));
  const lignes = r.synthese.map((x) => ({ ...x, ...latence.get(x["Méthode"]) }));
  const q4 = (x) => nombre(x, 4);
  const colonnes = [["nDCG@10", "nDCG@10", q4, Math.max], ["Recall@10", "Recall@10", q4, Math.max], ["Recall@100", "Recall@100", q4, Math.max],
    ["Médiane (ms)", "Médiane", duree, Math.min], ["P95 (ms)", "95e centile", duree, Math.min]];
  const meilleur = colonnes.map(([c, , , f]) => f(...lignes.map((l) => l[c]).filter(Number.isFinite)));
  return el("section", { class: "bloc" }, el("h2", {}, "Tableau détaillé"), el("p", {}, "La meilleure valeur de chaque colonne est surlignée."),
    el("table", { class: "fiches", role: "table" },
      el("thead", { role: "rowgroup" }, el("tr", { role: "row" }, ["Méthode", ...colonnes.map((c) => c[1])].map((h) => el("th", { scope: "col", role: "columnheader" }, h)))),
      el("tbody", { role: "rowgroup" }, lignes.map((l) => el("tr", { role: "row", class: l["Méthode"] === config.defaut ? "final" : null },
        el("th", { scope: "row", role: "rowheader" }, el("span", { class: "nom-methode" }, jeton(l["Méthode"]), l["Méthode"])),
        colonnes.map(([c, nom, format], i) => el("td", { role: "cell", "data-nom": nom }, !Number.isFinite(l[c]) ? "–"
          : l[c] === meilleur[i] ? el("span", { class: "meilleur" }, format(l[c]), el("span", { class: "cache" }, " (meilleure valeur)")) : format(l[c]))))))));
}

function testsStatistiques(tests) {
  const bas = Math.min(0, ...tests.map((t) => t["IC95 bas"])), haut = Math.max(0, ...tests.map((t) => t["IC95 haut"]));
  const marge = (haut - bas) * 0.06;
  const pos = (x) => (x - bas + marge) / (haut - bas + 2 * marge) * 100;
  return el("section", { class: "bloc" }, el("h2", {}, "Les écarts sont-ils solides ?"),
    el("p", {}, "Test de permutation apparié sur le nDCG@10 par requête, avec correction de Holm. Le point montre l’écart moyen, la barre son intervalle à 95 %, le trait vertical l’écart nul. Un écart est significatif si p est inférieur à 0,05."),
    el("div", { class: "tests" }, tests.map((t) => {
      const oui = t["Significatif"] === "oui";
      const p = t["p (Holm)"];
      return el("div", { class: `test ${oui ? "oui" : "non"}` },
        el("div", {}, el("h3", {}, t["Comparaison"]), el("p", {}, `${nombre(t["Requêtes"])} ${t["Jeu"] === "test" ? "requêtes de test" : t["Jeu"]}`)),
        el("div", {},
          el("div", { class: "foret", "aria-hidden": "true" },
            el("i", { style: { left: `${pos(t["IC95 bas"])}%`, width: `${pos(t["IC95 haut"]) - pos(t["IC95 bas"])}%` } }),
            el("u", { style: { left: `${pos(0)}%` } }), el("b", { style: { left: `${pos(t["Différence"])}%` } })),
          el("p", { class: "detail" }, `Écart ${signeNombre(t["Différence"], 4)}, intervalle de ${nombre(t["IC95 bas"], 4)} à ${nombre(t["IC95 haut"], 4)}`)),
        el("div", {}, el("span", { class: "verdict" }, signe(oui ? "oui" : "non"), oui ? "Significatif" : "Non significatif"),
          el("p", { class: "detail" }, `p corrigée ${p < 0.001 ? "< 0,001" : `= ${nombre(p, 3)}`}`)));
    })));
}

function legende() {
  const exemples = [["BM25", REFERENCE], ["Dense", "Dense BGE"], ["Hybride", "Hybride partie 2"], ["Reranking", "Hybride partie 2 + reranking"], ["Système final", config.defaut]];
  return el("ul", { class: "legende", "aria-label": "Couleurs des méthodes" }, exemples.map(([nom, m]) => el("li", {}, jeton(m), nom)));
}

let graphiquesLus = null;
function donneesGraphiques() {
  graphiquesLus ??= appeler("/api/graphiques").catch((e) => { graphiquesLus = null; throw e; });
  return graphiquesLus;
}

function conditions(r) {
  return el("section", {}, el("h2", {}, "Conditions de mesure du temps"),
    el("dl", { class: "machine" }, r.machine.map((m) => el("div", {}, el("dt", {}, m["Élément"]),
      el("dd", {}, String(m["Valeur"]).replace(/^(\d+)\.(\d) Gio/, "$1,$2 Gio"))))));
}

// Chaque section a son adresse : #/resultats?section=vitesse. « si » n'appelle un dessin que si ses données sont lues.
const SECTIONS = {
  qualite: ["Qualité", (r, si) => [legende(),
    el("div", { class: "duo" },
      barres("nDCG@10", "Qualité des dix premiers résultats, de 0 à 1.", r.synthese, "nDCG@10"),
      barres("Recall@100", "Part des documents pertinents retrouvés dans les cent premiers.", r.synthese, "Recall@100")),
    si(graphiqueLongueur), tableauComplet(r)]],
  reglages: ["Réglages", (r, si) => [si(graphiqueAlpha, graphiqueVariantes, graphiqueReranking)]],
  vitesse: ["Vitesse", (r) => [legende(), graphiqueNuage(r),
    pointsLatence(r.synthese.map((x) => ligneDe(r.latence, x["Méthode"])).filter(Boolean)), conditions(r)]],
  tests: ["Tests", (r) => [testsStatistiques(r.tests)]],
  corpus: ["Corpus", (r, si) => [si(graphiqueDocuments, graphiquePartitions)]],
};
let sectionAffichee = null;

async function vueResultats(p, arrivee) {
  const sortie = $("sortie-resultats");
  const section = p.get("section") in SECTIONS ? p.get("section") : "qualite";
  const menu = $("sections");
  if (!menu.childElementCount) {
    remplir(menu, Object.entries(SECTIONS).map(([id, [nom]]) => el("a", { class: "pastille", href: adresse("resultats", { section: id }), "data-section": id }, nom)));
  }
  for (const a of menu.children) {
    if (a.dataset.section === section) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
  }
  // Une section partagée s'ouvre sur son contenu. En changeant de section, le menu reste sous les yeux.
  const cadrer = () => { if (arrivee ? p.has("section") : menu.getBoundingClientRect().top < 0) menu.scrollIntoView(); };
  if (sectionAffichee === section) return;
  const n = ++demandeEnCours;
  if (!sortie.childElementCount) remplir(sortie, silhouettes(5));
  try {
    const r = await mesures();
    const g = await donneesGraphiques().catch((e) => e);       // sans ces données, le reste de la page s'affiche quand même
    if (n !== demandeEnCours) return;
    $("geant").textContent = nombre(ligneDe(r.synthese, config.defaut)["nDCG@10"], 4);
    $("geant-note").textContent = `nDCG@10 du système final sur ${nbTest(r)} requêtes de test, soit ${gain(r)}\u00a0% de plus que BM25. Tous les réglages ont été choisis sur la partition dev.`;
    const si = (...dessins) => (g instanceof Error ? el("div", { class: "bloc" }, messageErreur(g)) : dessins.map((f) => f(g)));
    remplir(sortie, SECTIONS[section][1](r, si).flat());
    sectionAffichee = g instanceof Error ? null : section;
    annoncer(`Section ${SECTIONS[section][0]}`);
    cadrer();
  } catch (e) { if (n !== demandeEnCours) return; sectionAffichee = null; $("geant").textContent = "–"; $("geant-note").textContent = "Mesures indisponibles."; remplir(sortie, messageErreur(e)); }
}

// --- Paraphrases ---------------------------------------------------------------------------
const SENS = { baisse: ["Baisse", "En baisse"], stable: ["Stable", "Stables"], hausse: ["Hausse", "En hausse"] };
const TRIS = {
  origine: ["Ordre du fichier", null],
  baisse: ["Plus forte baisse d’abord", (a, b) => a.ecart - b.ecart],
  hausse: ["Plus forte hausse d’abord", (a, b) => b.ecart - a.ecart],
  nom: ["Ordre alphabétique", (a, b) => a.original.localeCompare(b.original, "en")],
};
const filtre = { sens: "", tri: "origine", paire: null };
const sensDe = (ecart) => (Math.abs(ecart) < 1e-9 ? "stable" : ecart < 0 ? "baisse" : "hausse");

function lignePaire(p, methode, i) {
  const [avant, apres] = p.scores[methode];
  const sens = sensDe(p.ecart);
  const pc = (x) => `${x * 100}%`;
  return el("li", { class: "paire entre", "data-sens": sens, "data-qid": p.qid, tabindex: "-1", style: { "--i": i } },
    el("div", { class: "termes" }, el("span", { class: "t", lang: "en" }, p.original), el("span", { class: "vers" }, icone("droite"), el("span", { class: "c", lang: "en" }, p.paraphrase)),
      p.remarque && el("p", { class: "note" }, `${p.remarque}.`)),
    el("div", { class: "scores" },
      el("div", {}, el("span", { class: "cache" }, "Score avant "), nombre(avant, 3), icone("droite"), el("span", { class: "cache" }, "après "), nombre(apres, 3)),
      el("div", { class: "haltere", "aria-hidden": "true" }, el("i", { style: { left: pc(Math.min(avant, apres)), width: pc(Math.abs(p.ecart)) } }),
        el("b", { style: { left: pc(avant) } }), el("b", { style: { left: pc(apres) } }))),
    el("span", { class: `sens ${sens}` }, signe(sens), sens === "stable" ? "Stable" : `${SENS[sens][0]} de ${nombre(Math.abs(p.ecart), 3)}`),
    el("a", { class: "bouton", href: adresse("comparaison", { q: p.original, q2: p.paraphrase, m1: methode, m2: methode }), "aria-label": `Comparer « ${p.original} » et « ${p.paraphrase} »` }, "Comparer"),
    el("details", {}, el("summary", {}, "Toutes les méthodes", icone("chevron")), el("table", {},
      el("thead", {}, el("tr", {}, ["Méthode", "Avant", "Après"].map((h) => el("th", { scope: "col" }, h)))),
      el("tbody", {}, config.methodes.filter((m) => p.scores[m.nom]).map((m) => el("tr", {}, el("th", { scope: "row" }, nomMethode(m.nom)),
        p.scores[m.nom].map((x) => el("td", {}, nombre(x, 3)))))))));
}

let paraphrasesLues = null;
async function vueParaphrases(p) {
  const sortie = $("sortie-paraphrases");
  choix.mp.valeur = p.get("m") ?? choix.mp.valeur;
  filtre.sens = p.get("sens") in SENS ? p.get("sens") : "";
  filtre.tri = p.get("tri") in TRIS ? p.get("tri") : "origine";
  filtre.paire = p.get("paire");
  if (!paraphrasesLues) {
    remplir(sortie, silhouettes(5));
    try { paraphrasesLues = await appeler("/api/paraphrases"); } catch (e) { remplir(sortie, messageErreur(e)); return; }
  }
  afficherParaphrases();
  if (filtre.paire) requestAnimationFrame(() => requestAnimationFrame(() => montrerPaire(filtre.paire, "instant")));     // après le tracé
}

// Amène à la fiche d'une paire, dépliée
function montrerPaire(qid, behavior) {
  const fiche = document.querySelector(`.paire[data-qid="${CSS.escape(qid)}"]`);
  if (!fiche) return;
  fiche.querySelector("details").open = true;
  fiche.focus({ preventScroll: true });
  fiche.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : behavior });
}

function afficherParaphrases() {
  const m = choix.mp.valeur;
  const paires = paraphrasesLues.paires.map((p) => ({ ...p, ecart: p.scores[m][1] - p.scores[m][0] }));
  const moyenne = ligneDe(paraphrasesLues.sens, m);
  const compte = (sens) => paires.filter((p) => !sens || sensDe(p.ecart) === sens).length;
  $("para-note").textContent = `${paires.length} requêtes techniques réécrites en mots simples, évaluées avec les mêmes jugements de pertinence.`;
  const lignes = el("ol", { class: "paires" });
  const boutons = ["", ...Object.keys(SENS)].map((sens) => el("button", { type: "button", class: "pastille", "data-filtre": sens, onclick: () => { filtre.sens = sens; filtre.paire = null; appliquer(); } },
    sens && icone(sens), `${sens ? SENS[sens][1] : "Toutes"} (${compte(sens)})`));
  const tri = el("select", { id: "tri", onchange: () => { filtre.tri = tri.value; filtre.paire = null; appliquer(); } },
    Object.entries(TRIS).map(([v, [nom]]) => el("option", { value: v }, nom)));
  tri.value = filtre.tri;
  if (!paires.some((p) => p.qid === filtre.paire)) filtre.paire = null;
  const adresseVue = (paire) => adresse("paraphrases", { m, ...(filtre.sens && { sens: filtre.sens }), ...(filtre.tri !== "origine" && { tri: filtre.tri }), ...(paire && { paire }) });
  const appliquer = () => {
    // Une paire demandée est toujours visible, même si le filtre l'écartait
    if (filtre.paire && filtre.sens && sensDe(paires.find((p) => p.qid === filtre.paire).ecart) !== filtre.sens) filtre.sens = "";
    const vues = paires.filter((p) => !filtre.sens || sensDe(p.ecart) === filtre.sens);
    if (TRIS[filtre.tri][1]) vues.sort(TRIS[filtre.tri][1]);
    boutons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.filtre === filtre.sens)));
    if (vues.length) remplir(lignes, vues.map((p, i) => lignePaire(p, m, i)));
    else remplir(lignes, el("li", {}, message("Aucune requête ici", "Aucune paraphrase ne correspond à ce filtre avec cette méthode.", "Tout afficher", () => { filtre.sens = ""; appliquer(); })));
    annoncer(pluriel(vues.length, "requête"));
    history.replaceState(null, "", adresseVue(filtre.paire));
    memoriser();
  };
  remplir($("sortie-paraphrases"),
    el("div", { class: "moyennes" },
      el("div", { class: "t" }, el("strong", {}, nombre(moyenne["Original"], 3)), el("span", {}, "Terme technique")), icone("droite"),
      el("div", { class: "c" }, el("strong", {}, nombre(moyenne["Paraphrase"], 3)), el("span", {}, "Langage courant")),
      el("p", {}, `nDCG@10 moyen, de 0 à 1. ${moyenne["Baisse"]} requêtes baissent, ${moyenne["Stable"]} rest${moyenne["Stable"] > 1 ? "ent" : "e"} stable${s(moyenne["Stable"])}, ${moyenne["Hausse"]} montent.`)),
    el("div", { class: "duo" },
      graphiqueDoubles(paraphrasesLues.sens, paires.length),
      graphiquePaires(paires, m, (p) => ({ href: adresseVue(p.qid), suivre: () => { cacherBulle(); filtre.paire = p.qid; appliquer(); montrerPaire(p.qid, "smooth"); } }))),
    el("h2", { class: "titre-liste" }, "Détail des paires"),
    el("div", { class: "outils", role: "group", "aria-label": "Filtrer et trier" }, boutons,
      el("label", { class: "pastille select" }, el("span", { class: "cache" }, "Trier par"), tri, icone("chevron"))),
    lignes);
  appliquer();
}

// --- Navigation -------------------------------------------------------------------------------
// L'onglet d'une vue ramène à sa dernière recherche ; le nom du site ramène à l'accueil
function memoriser() {
  const lien = document.querySelector(`nav a[data-vue="${vueActive}"]`);
  if (location.hash) lien.setAttribute("href", location.hash);
}

function lireAdresse() {
  const [chemin, params] = location.hash.replace(/^#\/?/, "").split("?");
  return [VUES.includes(chemin) ? chemin : "recherche", new URLSearchParams(params || "")];
}

// Le bandeau est compact dès que l'adresse contient une requête valable, quel que soit l'état de la réponse
function estCompact(vue, p) {
  const valable = (q) => Boolean(q?.trim()) && q.trim().length <= (config?.longueur_max ?? Infinity);
  return ["recherche", "comparaison"].includes(vue) && valable(p.get("q"))
    && (vue === "recherche" || !p.has("q2") || valable(p.get("q2")));
}

function poserBandeau(vue, p) {
  const bandeau = document.querySelector(".bandeau");
  const compact = estCompact(vue, p);
  const anime = vueActive === vue && compact !== document.body.classList.contains("compact")
    && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const avant = anime && bandeau.offsetHeight;
  if (anime) {                                     // les messages d'erreur ne doivent pas fausser la hauteur d'arrivée
    remplir($("q-erreur"));
    remplir($("cq-erreur"));
  }
  document.body.dataset.vue = vue;
  document.body.classList.toggle("compact", compact);
  for (const v of VUES) $(`hero-${v}`).hidden = v !== vue;
  if (vue === "comparaison") $("bloc-cq2").hidden = !p.has("q2");
  if (!anime) return;
  // Le découpage ne dure que le temps de l'animation : ensuite les menus peuvent dépasser du bandeau
  const temps = { duration: 220, easing: "ease-out" };
  bandeau.animate([{ height: `${avant}px`, overflow: "clip" }, { height: `${bandeau.offsetHeight}px`, overflow: "clip" }], temps);
  for (const e of [$(`hero-${vue}`), document.querySelector(".decor")]) e.animate([{ opacity: 0 }, { opacity: 1 }], temps);
}

function router() {
  const [vue, params] = lireAdresse();
  poserBandeau(vue, params);
  for (const v of VUES) $(`vue-${v}`).hidden = v !== vue;
  for (const a of document.querySelectorAll("nav a")) {
    if (a.dataset.vue === vue) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  const arrivee = vueActive === null;
  if (!arrivee && !(vue === "resultats" && vueActive === vue)) scrollTo(0, 0);       // changer de section garde la position
  vueActive = vue;
  memoriser();
  document.title = `${$(`h-${vue}`).textContent} · NFCorpus`;
  $("bulle").hidden = true;
  ({ recherche: vueRecherche, comparaison: vueComparaison, resultats: vueResultats, paraphrases: vueParaphrases })[vue](params, arrivee);
}

async function demarrer() {
  try {
    config = await appeler("/api/config");
  } catch (e) {
    remplir($("panne"), messageErreur(e, () => location.reload()));
    return;
  }
  remplir($("h-recherche"), el("span", {}, `${nombre(config.documents)} articles, `), el("span", {}, "une seule recherche"));
  choix.m = creerChoix("choix-m", "Méthode", config.defaut, relancer);
  choix.m1 = creerChoix("choix-m1", "Gauche", REFERENCE, relancerComparaison, "blanc");
  choix.m2 = creerChoix("choix-m2", "Droite", config.defaut, relancerComparaison, "blanc");
  choix.mp = creerChoix("choix-mp", "Méthode", config.defaut, () => afficherParaphrases());
  remplir($("exemples"), config.exemples.map((x) => el("li", {},
    el("button", { type: "button", class: "pastille", lang: "en", onclick: () => { $("q").value = x; lancerRecherche(); } }, x))));
  $("k").addEventListener("change", relancer);
  $("deux").addEventListener("change", () => { afficherDeux($("deux").checked); if ($("deux").checked) $("cq2").focus(); });
  $("form-recherche").addEventListener("submit", (e) => { e.preventDefault(); lancerRecherche(); });
  $("form-comparaison").addEventListener("submit", (e) => { e.preventDefault(); lancerComparaison(); });
  // Le lien d'évitement déplace le focus sans changer de vue
  document.querySelector(".evitement").addEventListener("click", (e) => { e.preventDefault(); $(`h-${vueActive}`).focus(); });
  // Déjà sur l'accueil, le lien ne change pas l'adresse : on vide quand même le champ
  document.querySelector(".marque").addEventListener("click", (e) => { if (location.hash === "#/recherche") { e.preventDefault(); router(); } });
  addEventListener("hashchange", router);
  router();
}

poserBandeau(...lireAdresse());      // avant la première réponse du serveur, pour qu'un lien partagé s'ouvre sans saut
demarrer();
