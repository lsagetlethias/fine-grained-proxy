// La garde qui protege l'URL de partage pendant la restauration d'un lien, sortie du DOM pour
// la meme raison qu'origin-banner.ts : une decision qui ne vit que dans un setTimeout n'est
// tenue par aucun test, et celle-ci avait deja regresse une fois.
//
// Les deux temps comptent autant l'un que l'autre. Pendant la restauration une mise a jour
// ecrirait dans l'URL un formulaire a moitie rempli. A la fin il faut en programmer une,
// sinon ce qui a ete saisi pendant la fenetre reste hors du lien recopie, et le destinataire
// genere un token sans le filtre affiche chez l'expediteur.

export interface ShareInitState {
  initializing: boolean;
  deferred: boolean;
}

export const SHARE_INIT_IDLE: ShareInitState = { initializing: false, deferred: false };

export function shareInitBegin(): ShareInitState {
  return { initializing: true, deferred: false };
}

// Une mise a jour ecartee par la garde : son etat final devra etre rattrape.
export function shareInitDefer(state: ShareInitState): ShareInitState {
  return state.initializing ? { initializing: true, deferred: true } : state;
}

// La garde tombe, et dit s'il reste une mise a jour a programmer.
export function shareInitEnd(state: ShareInitState): { state: ShareInitState; replay: boolean } {
  return { state: SHARE_INIT_IDLE, replay: state.deferred };
}
