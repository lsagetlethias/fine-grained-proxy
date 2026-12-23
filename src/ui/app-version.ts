// Import nomme : esbuild n'embarque alors que ce champ. Une lecture a l'execution echouerait en
// production, ou seul static/ est lisible.
import { version } from "../../package.json";

export const APP_VERSION: string = version;
