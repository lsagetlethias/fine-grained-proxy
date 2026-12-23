export interface IpPreset {
  buttonId: string;
  region: string;
  cidrs: readonly string[];
}

// Adresses de sortie et non d'entree : ce que FGP voit d'une app Scalingo qui l'appelle, c'est
// l'adresse par laquelle son trafic quitte la region. Copiees de la documentation et non
// resolues a l'execution, parce que la liste finit de toute facon figee dans le blob.
// Releve du 2026-12-23 : https://doc.scalingo.com/platform/networking/public/egress
export const SCALINGO_IP_PRESETS: readonly IpPreset[] = [
  {
    buttonId: "btn-ip-add-osc-fr1",
    region: "osc-fr1",
    cidrs: ["171.33.105.206/32", "171.33.92.211/32", "148.253.86.25/32"],
  },
  {
    buttonId: "btn-ip-add-osc-secnum-fr1",
    region: "osc-secnum-fr1",
    cidrs: ["148.253.96.190/32", "148.253.97.14/32"],
  },
];
