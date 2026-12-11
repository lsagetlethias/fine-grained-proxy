// Deux valeurs, pas les quatre que la resolution distingue : ce champ ne sert qu'a choisir
// entre deux corrections opposees, declarer les sauts ou les baisser. Les nuances internes
// de la resolution n'ont rien a faire dans un format de fil.
export type OriginReason = "untrusted_provenance" | "forwarded_insufficient";

export interface NetworkEntry {
  type: "network";
  ts: number;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  // Absent quand l'origine de la requete n'a pas ete etablie : la resolution durcie de
  // l'ADR-0012 D4 ne retombe plus sur un repli, et une origine absente vaut mieux qu'une
  // origine fausse qui sera lue comme une preuve.
  ipPrefix?: string;
  // Pourquoi l'origine manque, absent quand elle est etablie. Les causes ne se resument pas
  // a une absence : un en-tete de provenance recu a zero saut declare se corrige en
  // declarant les sauts, une liste plus courte que les sauts declares en les baissant. Un
  // texte unique prescrirait a l'operateur qui a sur-declare d'augmenter encore.
  originReason?: OriginReason;
  // Le code d'erreur FGP, et seulement quand la reponse vient du proxy : absent, l'entree
  // vient de l'API cible. Sans lui, un refus de FGP est indistinguable d'un refus de
  // l'amont, et le journal accuserait l'appelant d'une decision qui n'est pas la notre.
  // C'est ce que « X-FGP-Source » fait pour la reponse HTTP depuis l'ADR-0006 (D11).
  //
  // Pas d'union fermee : la liste des codes du proxy vit dans les specs et dans
  // « /llms.txt », une troisieme copie ici serait une liste de plus a tenir a jour.
  proxyError?: string;
  // Depuis v5 (§14.6). Noms des parametres de query, dedupliques, JAMAIS leurs valeurs :
  // cette entry vit en clair dans le ring buffer, contrairement au body detailed qui est
  // chiffre avec la cle client. Absent quand la requete n'a pas de query.
  queryParamNames?: string[];
  // Nombre d'occurrences des seuls parametres repetes, dans l'ordre d'apparition. Un nom
  // absent d'ici est apparu exactement une fois. Le surnombre d'occurrences est la seule des
  // quatre causes de refus qui ne se lit nulle part ailleurs : ni dans le blob, ni dans le
  // formulaire, ni dans un message de generation (§19.4). Sans ce compteur, un auteur refuse
  // sur un parametre repete par un SDK qu'il ne controle pas n'a aucun moyen de le decouvrir.
  // Un compteur n'est pas une valeur : il ne fuite rien de plus que la liste de noms.
  queryParamRepeats?: [string, number][];
  // La liste des noms est integralement controlee par l'appelant : une requete unique ne
  // doit pas pouvoir remplir le buffer a elle seule.
  queryParamNamesTruncated?: true;
}

export type DetailedEntry =
  | {
      type: "detailed";
      ts: number;
      method: string;
      path: string;
      truncated: false;
      bodyEncrypted: string;
    }
  | {
      type: "detailed";
      ts: number;
      method: string;
      path: string;
      truncated: true;
    };

export type LogEntry = NetworkEntry | DetailedEntry;
