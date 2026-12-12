// Le texte de la region live de /logs, sorti du DOM pour la meme raison qu'origin-banner.ts.
// Les lignes de la liste sont en aria-hidden, donc tout ce qui n'entre pas dans cette phrase
// n'existe pas a l'oreille : un refus d'origine ne s'y entendait que lorsque l'origine
// n'avait pas ete etablie, et passait pour une requete ordinaire sinon.
//
// Une seule phrase par salve et non une par entree : la liste se remplit par rafales, et
// annoncer ligne par ligne rend la region inecoutable.

export interface LogsAnnounceCounts {
  entries: number;
  originDenials: number;
  unresolvedOrigin: boolean;
}

const ORIGIN_NOTE =
  "Certaines entrées n'ont pas d'origine. Voir l'explication au-dessus de la liste.";

export function logsAnnouncement(counts: LogsAnnounceCounts): string | null {
  const { entries, originDenials, unresolvedOrigin } = counts;
  // Le libelle de la review a11y du designer (docs/design/ip-filtering-review-a11y.md).
  const denials = originDenials === 1
    ? "1 refusée pour origine"
    : originDenials > 1
      ? `${originDenials} refusées pour origine`
      : "";

  const sentences: string[] = [];
  if (entries > 0) {
    const head = entries === 1 ? "Nouvelle requête" : `${entries} nouvelles requêtes`;
    sentences.push(denials === "" ? `${head}.` : `${head}, dont ${denials}.`);
  } else if (denials !== "") {
    // Un refus arrive toujours avec son entree, donc hors d'atteinte : la phrase existe pour
    // que le decompte ne disparaisse pas si un appelant compte les deux separement un jour.
    sentences.push(`${denials}.`);
  }
  if (unresolvedOrigin) sentences.push(ORIGIN_NOTE);

  return sentences.length === 0 ? null : sentences.join(" ");
}
