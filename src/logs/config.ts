import { readEnvFlag, readEnvInt } from "../env.ts";

// Ces buffers vivent en memoire et sont indexes PAR BLOB, et rien ne borne le nombre de blobs
// simultanement retenus dans le store. Les plafonds ci-dessous bornent donc chaque axe, jamais
// leur produit, qui reste a la charge de l'operateur : les trois reglages de taille portes au
// maximum ensemble coutent des dizaines de megaoctets par blob, soit l'ordre de grandeur du
// conteneur de 512 Mo que l'ADR-0010 prend pour reference.

// Ancre dure, et la seule des quatre : cette valeur n'est pas qu'un seuil de troncature, c'est
// aussi la limite de lecture du corps bufferise quand seule la capture detailed en a besoin
// (MAX_BUFFERED_BODY de middleware/proxy.ts). Au-dela de 512 elle depasserait le plafond que
// l'ADR-0010 D7 pose sur ce meme tampon, par requete en vol et non par blob : le reglage
// rouvrirait de lui-meme ce que D7 a ferme.
export const MAX_DETAILED_KB = 512;

// Terme dominant de la consommation. Une entry detailed coute la taille du corps compresse
// plafonnee par MAX_DETAILED_KB, plus un tiers pour l'encodage base64url. Au defaut de 32 Ko
// cela fait 44 Ko l'unite, donc 8,8 Mo par blob a ce plafond, vingt fois le defaut. Au-dela
// l'operateur archive, ce que cette feature n'est pas (ADR-0007, in-memory only), et il demande
// surtout a flushSince de materialiser tout le buffer d'un coup a l'ouverture d'un stream.
export const MAX_BUFFER_DETAILED = 200;

// Meme multiplicateur de vingt, sur une entry d'environ 200 octets dans le cas courant et de
// 2,2 Ko dans le pire (32 noms de parametres de 64 caracteres, plus leurs compteurs). Comme
// pour le buffer detailed, c'est la taille du flush initial d'un stream qui borne, pas le
// stockage : au-dela, le navigateur recoit en une fois ce qu'un collecteur de logs devrait
// servir en pages.
export const MAX_BUFFER_NETWORK = 1000;

// Decide combien de temps un blob inactif garde sa place, donc combien de blobs sont retenus
// en meme temps, le seul multiplicateur que rien d'autre ne borne. Une journee est la limite
// de ce qu'un tampon de diagnostic peut pretendre etre : au-dela il tient lieu de journal
// persistant, qu'un proxy stateless ne fournit pas.
export const MAX_INACTIVITY_MIN = 1440;

export interface LogsConfig {
  enabled: boolean;
  bufferNetwork: number;
  bufferDetailed: number;
  inactivityMin: number;
  detailedMaxKb: number;
}

export function readLogsConfig(): LogsConfig {
  const enabled = readEnvFlag("FGP_LOGS_ENABLED");
  return {
    enabled,
    bufferNetwork: readEnvInt("FGP_LOGS_BUFFER_NETWORK", 50, 1, MAX_BUFFER_NETWORK),
    bufferDetailed: readEnvInt("FGP_LOGS_BUFFER_DETAILED", 10, 1, MAX_BUFFER_DETAILED),
    inactivityMin: readEnvInt("FGP_LOGS_INACTIVITY_MIN", 10, 1, MAX_INACTIVITY_MIN),
    detailedMaxKb: readEnvInt("FGP_LOGS_DETAILED_MAX_KB", 32, 1, MAX_DETAILED_KB),
  };
}

export function logsEnabled(): boolean {
  return readEnvFlag("FGP_LOGS_ENABLED");
}
