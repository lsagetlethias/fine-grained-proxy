// La garde qui protege l'URL de partage pendant la restauration d'un lien, sortie du DOM pour
// la meme raison qu'origin-banner.ts : une decision qui ne vit que dans un setTimeout n'est
// tenue par aucun test, et celle-ci a deja regresse deux fois.
//
// Deux temps. Pendant la restauration, aucune mise a jour du lien : elle y ecrirait un
// formulaire a moitie rempli. A la fin, une mise a jour est programmee, sinon ce que
// l'utilisateur a saisi pendant la fenetre reste hors du lien qu'il recopie.
//
// Les deux conditions du rejeu pesent autant que les deux temps.
//
// L'utilisateur doit avoir reellement touche au formulaire. Les evenements que la restauration
// emet elle-meme arrivent par les memes ecouteurs qu'une saisie, et sans ce tri il suffisait
// d'ouvrir un lien pour que le rejeu le reecrive.
//
// Et la restauration doit avoir ete complete. Quand le formulaire ne sait pas reafficher un
// filtre ou une liste d'origines, il n'affirme plus ce que le lien portait : le lien reecrit
// depuis ce formulaire perd cette contrainte, et son porteur genere un token plus large sans
// que rien ne l'ait signale. Ce rejeu-la ne demande aucun geste, ouvrir le lien suffit.

export interface ShareInitState {
  initializing: boolean;
  // Un geste reel de l'utilisateur, et non un evenement emis par la restauration : seul
  // « isTrusted » les distingue a l'arrivee.
  touched: boolean;
  // La restauration a perdu quelque chose en route.
  lossy: boolean;
}

export const SHARE_INIT_IDLE: ShareInitState = {
  initializing: false,
  touched: false,
  lossy: false,
};

export function shareInitBegin(): ShareInitState {
  return { initializing: true, touched: false, lossy: false };
}

// Hors de la fenetre d'initialisation le drapeau ne sert a rien : la mise a jour du lien part
// alors directement, et c'est la prochaine restauration qui repart d'un etat neuf.
export function shareInitTouch(state: ShareInitState): ShareInitState {
  return state.initializing ? { ...state, touched: true } : state;
}

export function shareInitLossy(state: ShareInitState): ShareInitState {
  return state.initializing ? { ...state, lossy: true } : state;
}

// Un geste qui remplace la configuration entiere : un preset, et « Reinitialiser » surtout. Il
// marque la modification comme les autres et il leve « lossy », parce que le formulaire ne
// porte alors plus rien de la config restauree : il n'y a plus de contrainte invisible a
// proteger, et le lien doit suivre l'ecran. Sans cela « Reinitialiser » laissait un ecran vide
// sous un lien qui portait encore la config complete, soit le meme defaut par la porte d'a
// cote. Une frappe ne leve pas « lossy » : la, la contrainte invisible est toujours en place.
//
// L'ordre compte et il est le bon : une restauration qui atterrit APRES ce geste repose sa
// config dans le formulaire, et le « lossy » qu'elle leve alors decrit bien l'ecran.
export function shareInitReplace(state: ShareInitState): ShareInitState {
  return state.initializing ? { initializing: true, touched: true, lossy: false } : state;
}

export function shareInitEnd(state: ShareInitState): { state: ShareInitState; replay: boolean } {
  return { state: SHARE_INIT_IDLE, replay: state.touched && !state.lossy };
}
