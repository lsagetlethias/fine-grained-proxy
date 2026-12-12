import {
  decideOriginBanner,
  NO_ORIGIN_ANNOUNCE,
  originAnnounceOnEmit,
  originAnnounceOnSync,
} from "./client/origin-banner.ts";
import { logsAnnouncement } from "./client/logs-announce.ts";

(function () {
  "use strict";

  const MAX_NETWORK_ITEMS = 200;
  const MAX_DETAILED_ITEMS = 50;
  const MAX_RECONNECTS = 3;
  const RECONNECT_DELAYS = [1000, 3000, 10_000];
  const ANNOUNCE_INTERVAL_MS = 2000;

  type NetworkEntry = {
    type: "network";
    ts: number;
    method: string;
    path: string;
    status: number;
    durationMs: number;
    ipPrefix?: string;
    originReason?: "untrusted_provenance" | "forwarded_insufficient";
    proxyError?: string;
    queryParamNames?: string[];
    queryParamRepeats?: [string, number][];
    queryParamNamesTruncated?: true;
  };

  type DetailedEntry =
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

  type LogEntry = NetworkEntry | DetailedEntry;

  const STORAGE_BLOB = "fgp-logs-blob";
  const STORAGE_KEY = "fgp-logs-key";

  function qs<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error("missing element: " + id);
    return el as T;
  }

  const authState = qs<HTMLElement>("logs-auth-state");
  const streamState = qs<HTMLElement>("logs-stream-state");
  const errorState = qs<HTMLElement>("logs-error-state");
  const form = qs<HTMLFormElement>("logs-auth-form");
  const blobInput = qs<HTMLInputElement>("logs-blob");
  const keyInput = qs<HTMLInputElement>("logs-key");
  const keyToggleBtn = qs<HTMLButtonElement>("logs-key-toggle");
  const connectBtn = qs<HTMLButtonElement>("logs-connect");
  const authStatus = qs<HTMLElement>("logs-auth-status");
  const statusBadge = qs<HTMLElement>("logs-status");
  const statusDot = qs<HTMLElement>("logs-status-dot");
  const statusLabel = qs<HTMLElement>("logs-status-label");
  const disconnectBtn = qs<HTMLButtonElement>("logs-disconnect");
  const retryBtn = qs<HTMLButtonElement>("logs-retry");
  const backBtn = qs<HTMLButtonElement>("logs-back-to-form");
  const errMessage = qs<HTMLElement>("logs-error-message");
  const blobIdEl = qs<HTMLElement>("logs-blob-id");
  const blobNameEl = qs<HTMLElement>("logs-blob-name");
  const blobSeparatorEl = qs<HTMLElement>("logs-blob-separator");
  const announceEl = qs<HTMLElement>("logs-announce");
  const networkList = qs<HTMLUListElement>("logs-network-list");
  const networkEmpty = qs<HTMLElement>("logs-network-empty");
  const originSome = qs<HTMLElement>("logs-origin-some");
  const originAll = qs<HTMLElement>("logs-origin-all");
  const detailedList = qs<HTMLUListElement>("logs-detailed-list");
  const detailedCount = qs<HTMLElement>("logs-detailed-count");
  const resumeScrollBtn = qs<HTMLButtonElement>("logs-resume-scroll");

  let abortController: AbortController | null = null;
  let reconnectAttempts = 0;
  let reconnectTimer: number | undefined;
  let lastTs = 0;
  let derivedKey: CryptoKey | null = null;
  let saltCache: string | null = null;
  let announcePending = 0;
  let denialPending = 0;
  let originAnnounce = NO_ORIGIN_ANNOUNCE;
  let announceTimer: number | undefined;
  let autoScroll = true;
  let detailedEnabledForBlob = false;

  keyToggleBtn.addEventListener("click", () => {
    keyInput.type = keyInput.type === "password" ? "text" : "password";
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const blob = blobInput.value.trim();
    const key = keyInput.value.trim();
    if (!blob || !key) return;
    connect(blob, key).catch(() => {});
  });

  disconnectBtn.addEventListener("click", () => {
    handleDisconnect();
  });

  backBtn.addEventListener("click", () => {
    handleDisconnect();
  });

  retryBtn.addEventListener("click", () => {
    const blob = sessionStorage.getItem(STORAGE_BLOB);
    const key = sessionStorage.getItem(STORAGE_KEY);
    if (!blob || !key) {
      handleDisconnect();
      return;
    }
    showState("auth");
    connect(blob, key).catch(() => {});
  });

  resumeScrollBtn.addEventListener("click", () => {
    autoScroll = true;
    networkList.scrollTop = 0;
    resumeScrollBtn.hidden = true;
  });

  networkList.addEventListener("scroll", () => {
    if (networkList.scrollTop > 4) {
      autoScroll = false;
      resumeScrollBtn.hidden = false;
    } else {
      autoScroll = true;
      resumeScrollBtn.hidden = true;
    }
  });

  bootstrap();

  function bootstrap(): void {
    const blob = sessionStorage.getItem(STORAGE_BLOB);
    const key = sessionStorage.getItem(STORAGE_KEY);
    if (blob && key) {
      blobInput.value = blob;
      keyInput.value = key;
      connect(blob, key).catch(() => {});
    }
  }

  async function connect(blob: string, key: string): Promise<void> {
    connectBtn.disabled = true;
    authStatus.textContent = "Connexion en cours...";
    clearError();
    clearTimeouts();
    reconnectAttempts = 0;
    lastTs = 0;
    derivedKey = null;
    clearLists();

    sessionStorage.setItem(STORAGE_BLOB, blob);
    sessionStorage.setItem(STORAGE_KEY, key);

    const blobId = await sha256Hex16(blob);
    try {
      const salt = await fetchSalt();
      derivedKey = await deriveAesKey(key, salt);
    } catch {
      showError("Salt indisponible. Réessayez plus tard.", false);
      return;
    }

    const config = await tryDecryptLocalBlob(blob, key);
    detailedEnabledForBlob = config?.logs?.detailed === true;
    setHeader(config?.name, blobId);
    setDetailedDisabledNotice(!detailedEnabledForBlob);

    await openStream(blob, key, blobId, undefined);
  }

  async function openStream(
    blob: string,
    key: string,
    blobId: string,
    since: number | undefined,
  ): Promise<void> {
    abortController = new AbortController();

    const url = since !== undefined ? `/logs/stream?since=${since}` : "/logs/stream";

    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          "X-FGP-Blob": blob,
          "X-FGP-Key": key,
          "Accept": "text/event-stream",
        },
        signal: abortController.signal,
      });
    } catch (_e) {
      scheduleReconnect(blob, key, blobId);
      return;
    }

    if (!response.ok) {
      await handleErrorResponse(response);
      return;
    }

    if (!response.body) {
      showError("Flux de logs vide, déconnecté.", false);
      return;
    }

    showState("stream");
    setStatus("connected");
    connectBtn.disabled = false;
    authStatus.textContent = "";
    reconnectAttempts = 0;

    await readSse(response.body, blob, key, blobId);
  }

  async function readSse(
    body: ReadableStream<Uint8Array>,
    blob: string,
    key: string,
    blobId: string,
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep: number;
        while ((sep = buffer.indexOf("\n\n")) !== -1) {
          const raw = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          handleSseBlock(raw);
        }
      }
      scheduleReconnect(blob, key, blobId);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      scheduleReconnect(blob, key, blobId);
    }
  }

  function handleSseBlock(raw: string): void {
    const lines = raw.split("\n");
    let event = "message";
    let data = "";
    for (const line of lines) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (event === "ping") return;
    if (event === "log" && data) {
      try {
        const entry = JSON.parse(data) as LogEntry;
        if (typeof entry.ts === "number" && entry.ts > lastTs) lastTs = entry.ts;
        renderEntry(entry);
        scheduleAnnounce();
      } catch {
        // skip
      }
    }
  }

  function scheduleReconnect(blob: string, key: string, blobId: string): void {
    if (reconnectAttempts >= MAX_RECONNECTS) {
      showError("Connexion perdue. Cliquez sur Réessayer.", true);
      return;
    }
    const delay = RECONNECT_DELAYS[reconnectAttempts] ?? 10_000;
    reconnectAttempts++;
    setStatus("reconnecting");
    reconnectTimer = setTimeout(() => {
      openStream(blob, key, blobId, lastTs > 0 ? lastTs : undefined).catch(() => {});
    }, delay) as unknown as number;
  }

  async function handleErrorResponse(response: Response): Promise<void> {
    let code = "unknown";
    let serverMessage = "";
    let originReason = "";
    try {
      const body = await response.json();
      if (typeof body.error === "string") code = body.error;
      if (typeof body.message === "string") serverMessage = body.message;
      if (typeof body.originReason === "string") originReason = body.originReason;
    } catch {
      // no json
    }

    const { message, retryable } = mapError(response.status, code, serverMessage, originReason);
    showError(message, retryable);
  }

  // Les quatre causes de non-resolution appellent des corrections differentes, et le refus
  // les rend toutes avec le meme message : prescrire la plus courante ferait corriger
  // FGP_TRUSTED_PROXY_HOPS a un operateur dont la valeur est deja juste.
  const ORIGIN_FIXES: Record<string, string | undefined> = {
    untrusted_provenance: "L'instance reçoit un en-tête de provenance (X-Forwarded-For ou " +
      "X-Real-IP) alors qu'elle ne fait confiance à aucun saut amont : elle ne peut pas " +
      "distinguer un proxy non déclaré d'un appelant qui se maquille. Son opérateur doit " +
      "déclarer FGP_TRUSTED_PROXY_HOPS au nombre réel de proxys devant elle.",
    forwarded_insufficient: "X-Forwarded-For est absent ou plus court que le nombre de sauts " +
      "déclarés. Son opérateur doit baisser FGP_TRUSTED_PROXY_HOPS au nombre réel de proxys " +
      "devant l'instance, ou faire écrire cet en-tête par le proxy qui ne le pose pas.",
    invalid_address: "FGP_TRUSTED_PROXY_HOPS n'est pas en cause : à la position qu'il désigne, " +
      "X-Forwarded-For ne porte pas une adresse IP. C'est le proxy devant l'instance qui écrit " +
      "cette valeur, et c'est là qu'est la correction.",
    no_peer: "L'instance ne lit aucune adresse pour votre connexion et ne reçoit aucun en-tête " +
      "de provenance. FGP_TRUSTED_PROXY_HOPS n'y changerait rien : c'est la terminaison réseau " +
      "devant l'instance qui ne lui transmet pas d'adresse.",
  };

  function unresolvedOriginMessage(reason: string): string {
    // Cause inconnue : ne rien prescrire plutot que prescrire au hasard, la ligne de conduite
    // du libelle des entrees sans cause.
    const fix = ORIGIN_FIXES[reason] ??
      "Son opérateur doit vérifier FGP_TRUSTED_PROXY_HOPS et les en-têtes de provenance écrits " +
        "par le proxy devant l'instance.";
    return "Ce n'est pas un problème de clé : l'instance n'a pas pu établir d'où vous appelez, " +
      "donc elle refuse de vous servir ces journaux. La cause est dans sa configuration. " + fix +
      " En attendant, vous pouvez générer un nouveau blob avec la case « Lire ces journaux " +
      "depuis n'importe quelle adresse » cochée : elle lève ce contrôle pour les journaux.";
  }

  function mapError(
    status: number,
    code: string,
    serverMessage: string,
    originReason: string,
  ): { message: string; retryable: boolean } {
    if (status === 400 && code === "invalid_request") {
      return { message: "Paramètre de reconnexion invalide.", retryable: false };
    }
    if (status === 401) {
      return { message: "Blob ou clé invalide : impossible de déchiffrer.", retryable: false };
    }
    if (status === 403 && code === "logs_not_enabled") {
      return {
        message:
          "Les logs ne sont pas activés pour ce blob. Activez-les dans la configuration avant de réessayer.",
        retryable: false,
      };
    }
    if (status === 403 && code === "ip_forbidden") {
      // Origine hors liste ou origine non etablie : le message serveur les distingue, et le
      // second ne retombe jamais sur le premier. Annoncer « votre adresse n'est pas
      // autorisée » a quelqu'un dont l'adresse n'a jamais pu etre lue l'enverrait corriger
      // une liste hors de cause. La correction a prescrire, elle, vient de originReason.
      const seen = /^Request from (\S+) is not allowed/.exec(serverMessage);
      if (seen) {
        return {
          message: "Ce n'est pas un problème de clé : votre adresse n'est pas autorisée à lire " +
            "les journaux de ce blob. L'instance vous voit en tant que " + seen[1] +
            ". Lisez-les depuis une adresse de la liste du blob, ou générez un nouveau blob " +
            "avec la case « Lire ces journaux depuis n'importe quelle adresse » cochée dans " +
            "l'onglet Logs.",
          retryable: false,
        };
      }
      return { message: unresolvedOriginMessage(originReason), retryable: false };
    }
    if (status === 404) {
      return { message: "Les logs sont désactivés sur cette instance.", retryable: false };
    }
    if (status === 409) {
      return {
        message:
          "Un flux de logs est déjà actif pour ce blob. Fermez l'autre onglet avant de réessayer.",
        retryable: true,
      };
    }
    if (status === 410) {
      return { message: "Ce blob est expiré.", retryable: false };
    }
    return { message: `Erreur ${status} ${code}`, retryable: false };
  }

  function showError(message: string, retryable: boolean): void {
    clearTimeouts();
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    errMessage.textContent = message;
    retryBtn.hidden = !retryable;
    showState("error");
    connectBtn.disabled = false;
    authStatus.textContent = message;
  }

  function clearError(): void {
    errMessage.textContent = "";
    retryBtn.hidden = true;
  }

  function showState(state: "auth" | "stream" | "error"): void {
    authState.hidden = state !== "auth";
    streamState.hidden = state !== "stream";
    errorState.hidden = state !== "error";
  }

  function setStatus(state: "connected" | "reconnecting" | "error"): void {
    statusBadge.classList.remove(
      "bg-green-50",
      "text-green-700",
      "dark:bg-green-900/30",
      "dark:text-green-400",
      "bg-amber-50",
      "text-amber-700",
      "dark:bg-amber-900/30",
      "dark:text-amber-400",
      "bg-red-50",
      "text-red-700",
      "dark:bg-red-900/30",
      "dark:text-red-400",
    );
    statusDot.classList.remove(
      "bg-green-500",
      "dark:bg-green-400",
      "bg-amber-500",
      "bg-red-500",
      "animate-pulse",
    );
    if (state === "connected") {
      statusBadge.classList.add(
        "bg-green-50",
        "text-green-700",
        "dark:bg-green-900/30",
        "dark:text-green-400",
      );
      statusDot.classList.add("bg-green-500", "dark:bg-green-400");
      statusLabel.textContent = "Connecté";
    } else if (state === "reconnecting") {
      statusBadge.classList.add(
        "bg-amber-50",
        "text-amber-700",
        "dark:bg-amber-900/30",
        "dark:text-amber-400",
      );
      statusDot.classList.add("bg-amber-500", "animate-pulse");
      statusLabel.textContent = "Reconnexion...";
    } else {
      statusBadge.classList.add(
        "bg-red-50",
        "text-red-700",
        "dark:bg-red-900/30",
        "dark:text-red-400",
      );
      statusDot.classList.add("bg-red-500");
      statusLabel.textContent = "Erreur";
    }
  }

  function handleDisconnect(): void {
    clearTimeouts();
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    sessionStorage.removeItem(STORAGE_BLOB);
    sessionStorage.removeItem(STORAGE_KEY);
    blobInput.value = "";
    keyInput.value = "";
    derivedKey = null;
    clearLists();
    clearError();
    authStatus.textContent = "";
    showState("auth");
  }

  function clearTimeouts(): void {
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
    if (announceTimer !== undefined) {
      clearTimeout(announceTimer);
      announceTimer = undefined;
    }
    announcePending = 0;
    denialPending = 0;
  }

  // Le decompte se refait a chaque ajout et a chaque eviction du ring buffer : il porte sur
  // ce que la liste affiche, pas sur ce que le flux a envoye depuis la connexion.
  function syncOriginBanner(): void {
    const unresolved = networkList.querySelectorAll<HTMLElement>("li[data-origin-reason]");
    const decision = decideOriginBanner(
      Array.from(unresolved, (li) => li.dataset.originReason),
      networkList.childElementCount,
    );

    if (decision.variant === "none") {
      originSome.hidden = true;
      originAll.hidden = true;
      originAnnounce = originAnnounceOnSync(originAnnounce, "none");
      return;
    }

    const all = decision.variant === "all";
    originSome.hidden = all;
    originAll.hidden = !all;
    // Un seul des deux niveaux est visible, et dans celui-la un seul des deux textes.
    for (const banner of [originSome, originAll]) {
      for (const el of banner.querySelectorAll<HTMLElement>("[data-origin-cause]")) {
        el.hidden = el.dataset.originCause !== decision.cause;
      }
      for (const el of banner.querySelectorAll<HTMLElement>("[data-origin-other]")) {
        el.hidden = decision.other === 0;
      }
      setCount(banner, "[data-count-unresolved]", decision.unresolved);
      setCount(banner, "[data-count-total]", decision.total);
      setCount(banner, "[data-count-other]", decision.other);
    }

    // Une seule fois par connexion de flux, et par la file d'annonces existante : une
    // ecriture directe dans la region live serait recouverte par l'annonce de la requete qui
    // vient de l'emettre.
    originAnnounce = originAnnounceOnSync(originAnnounce, decision.variant);
  }

  function setCount(root: HTMLElement, selector: string, value: number): void {
    for (const el of root.querySelectorAll<HTMLElement>(selector)) {
      el.textContent = String(value);
    }
  }

  function clearLists(): void {
    networkList.replaceChildren();
    networkList.hidden = true;
    networkEmpty.hidden = false;
    originSome.hidden = true;
    originAll.hidden = true;
    originAnnounce = NO_ORIGIN_ANNOUNCE;
    detailedList.replaceChildren();
    detailedCount.textContent = "0";
  }

  function setHeader(name: string | undefined, blobId: string): void {
    const short = blobId.slice(0, 8);
    blobIdEl.textContent = short;
    blobIdEl.setAttribute("title", blobId);
    const hasName = !!(name && name.trim().length > 0);
    if (hasName) {
      blobNameEl.textContent = name!;
      blobNameEl.hidden = false;
    } else {
      blobNameEl.textContent = "";
      blobNameEl.hidden = true;
    }
    blobSeparatorEl.hidden = !hasName;
  }

  function setDetailedDisabledNotice(disabled: boolean): void {
    const notice = document.getElementById("logs-detailed-disabled");
    if (notice) notice.hidden = !disabled;
  }

  function renderEntry(entry: LogEntry): void {
    if (entry.type === "network") {
      renderNetwork(entry);
    } else {
      renderDetailed(entry).catch(() => {});
    }
  }

  function renderNetwork(entry: NetworkEntry): void {
    networkEmpty.hidden = true;
    networkList.hidden = false;

    const li = document.createElement("li");
    li.className = "px-4 py-2.5 hover:bg-gray-50 dark:hover:bg-gray-800/70";
    li.setAttribute("aria-hidden", "true");

    const row1 = document.createElement("div");
    row1.className = "flex items-center gap-3 text-xs";
    const timeEl = document.createElement("time");
    timeEl.className = "font-mono text-gray-500 dark:text-gray-400 shrink-0";
    timeEl.textContent = formatTime(entry.ts);
    const methodEl = document.createElement("span");
    methodEl.className =
      "inline-flex items-center rounded-sm bg-gray-100 px-1.5 py-0.5 font-mono font-medium text-gray-700 dark:bg-gray-700 dark:text-gray-200";
    methodEl.textContent = entry.method;
    const pathEl = document.createElement("span");
    pathEl.className = "font-mono text-gray-900 dark:text-gray-100 truncate";
    pathEl.textContent = entry.path;
    pathEl.setAttribute("title", entry.path);
    row1.append(timeEl, methodEl, pathEl);

    const row2 = document.createElement("div");
    row2.className = "mt-1 flex items-center gap-3 text-xs pl-20";
    const statusEl = document.createElement("span");
    statusEl.className = "inline-flex items-center rounded-sm px-1.5 py-0.5 font-mono font-medium " +
      statusColor(entry.status);
    statusEl.textContent = String(entry.status);
    const durEl = document.createElement("span");
    durEl.className = "text-gray-500 dark:text-gray-400";
    durEl.textContent = entry.durationMs + "ms";
    const ipEl = document.createElement("span");
    if (entry.ipPrefix === undefined) {
      // Sans font-mono : ce n'est pas une adresse. L'italique distingue le cas sans que la
      // couleur porte seule l'information, et le gris 500 tient le contraste de 4,5:1 que
      // le gris 400 d'une adresse n'atteint pas.
      ipEl.className = "text-gray-500 italic dark:text-gray-400";
      ipEl.textContent = "origine non résolue";
    } else {
      // Meme gris que la mention d'origine non resolue : l'adresse est la donnee principale
      // de cette colonne, elle ne peut pas etre moins lisible que le texte qui la remplace
      // quand elle manque. La distinction se fait par la forme, mono contre italique.
      ipEl.className = "text-gray-500 dark:text-gray-400 font-mono";
      ipEl.textContent = entry.ipPrefix;
    }
    row2.append(statusEl, durEl, ipEl);

    li.append(row1, row2);

    // Le refus d'origine se lit dans le journal de l'operateur : c'est le signal qu'un blob
    // circule hors de son perimetre, et le libelle dit de quel cote est la correction pour
    // qu'il ne soit pas lu comme un refus de l'API cible.
    const denial = originDenialLabel(entry);
    if (denial !== null) {
      // Le libelle vit dans un li en aria-hidden : sans ce decompte le refus ne sort pas de
      // l'ecran, et la salve s'annonce comme une requete ordinaire.
      denialPending++;
      const row = document.createElement("div");
      // Neutre et non ambre : le badge de statut porte deja la couleur, et repeter une
      // alerte sur chaque ligne refait le mur d'avertissements que le design ecarte.
      row.className = "mt-1 text-xs pl-20 text-gray-600 dark:text-gray-300";
      row.textContent = denial;
      li.append(row);
    }
    // Sans cause, l'entree garde sa cellule mais ne compte dans aucune banniere : aucune
    // correction ne lui correspond, et la banniere ne prescrit que ce qu'elle sait.
    if (entry.originReason !== undefined) li.dataset.originReason = entry.originReason;

    // Un nom de parametre est une chaine entierement controlee par l'appelant, qui traverse le
    // serveur jusqu'ici : textContent, jamais innerHTML. Les valeurs, elles, ne sont jamais
    // capturees (§14.6), donc il n'y a rien d'autre a afficher.
    const names = entry.queryParamNames;
    if (names && names.length > 0) {
      const row3 = document.createElement("div");
      row3.className =
        "mt-1 flex items-baseline gap-2 text-xs pl-20 text-gray-400 dark:text-gray-500";
      const label = document.createElement("span");
      label.className = "shrink-0";
      label.textContent = "query :";
      // Le nombre d'occurrences est la seule information qui explique un refus par plafond :
      // il n'apparait ni dans le blob, ni dans le formulaire, ni a la generation (§19.4).
      const repeats = new Map(entry.queryParamRepeats ?? []);
      const list = document.createElement("span");
      list.className = "font-mono truncate";
      const rendered = names.map((n) => {
        const count = repeats.get(n);
        return count === undefined ? n : `${n} x${count}`;
      });
      list.textContent = rendered.join(", ") + (entry.queryParamNamesTruncated ? ", ..." : "");
      list.setAttribute("title", list.textContent);
      row3.append(label, list);
      li.append(row3);
    }

    networkList.prepend(li);
    while (networkList.childElementCount > MAX_NETWORK_ITEMS) {
      networkList.lastElementChild?.remove();
    }
    syncOriginBanner();

    if (autoScroll) networkList.scrollTop = 0;
  }

  async function renderDetailed(entry: DetailedEntry): Promise<void> {
    const li = document.createElement("li");
    li.className = "px-4 py-3 space-y-2";
    li.setAttribute("aria-hidden", "true");

    const row1 = document.createElement("div");
    row1.className = "flex items-center gap-3 text-xs";
    const timeEl = document.createElement("time");
    timeEl.className = "font-mono text-gray-500 dark:text-gray-400";
    timeEl.textContent = formatTime(entry.ts);
    const methodEl = document.createElement("span");
    methodEl.className = "font-mono font-medium text-fgp-700 dark:text-fgp-400";
    methodEl.textContent = entry.method;
    const pathEl = document.createElement("span");
    pathEl.className = "font-mono text-gray-900 dark:text-gray-100 truncate";
    pathEl.textContent = entry.path;
    pathEl.setAttribute("title", entry.path);
    row1.append(timeEl, methodEl, pathEl);
    li.append(row1);

    if (entry.truncated) {
      const note = document.createElement("div");
      note.className =
        "rounded-md border border-dashed border-gray-300 p-3 text-xs italic text-gray-500 dark:border-gray-600 dark:text-gray-400";
      note.textContent = "Body trop volumineux, non stocké";
      li.append(note);
    } else {
      try {
        if (!derivedKey) throw new Error("no-key");
        const plain = await decryptDetailed(entry.bodyEncrypted, derivedKey);
        const pre = document.createElement("pre");
        pre.className =
          "rounded-md bg-gray-100 dark:bg-gray-800/80 p-3 font-mono text-xs text-gray-800 dark:text-gray-200 overflow-x-auto whitespace-pre";
        pre.textContent = prettyJson(plain);
        li.append(pre);
      } catch {
        const err = document.createElement("div");
        err.className =
          "rounded-md border border-dashed border-red-300 p-3 text-xs italic text-red-700 dark:border-red-800 dark:text-red-400";
        err.textContent = "Déchiffrement impossible : vérifiez votre clé";
        li.append(err);
      }
    }

    detailedList.prepend(li);
    while (detailedList.childElementCount > MAX_DETAILED_ITEMS) {
      detailedList.lastElementChild?.remove();
    }
    detailedCount.textContent = String(detailedList.childElementCount);
  }

  function originDenialLabel(entry: NetworkEntry): string | null {
    if (entry.proxyError !== "ip_forbidden") return null;
    if (entry.ipPrefix !== undefined) return "Refusé : origine hors liste";
    // Aucun des deux ne prescrit : la banniere porte la correction et sa nuance, le libelle
    // ne dit que ce qui a ete constate sur la requete.
    if (entry.originReason === "untrusted_provenance") {
      return "Refusé : origine non résolue, en-tête de provenance reçu";
    }
    if (entry.originReason === "forwarded_insufficient") {
      return "Refusé : origine non résolue, X-Forwarded-For à vérifier";
    }
    // Sans cause, le libelle s'arrete a ce qui est su : aucune des deux corrections ne lui
    // correspond, et en nommer une serait envoyer l'operateur regler ce qui n'est pas en jeu.
    return "Refusé : origine non résolue";
  }

  function prettyJson(plain: string): string {
    try {
      return JSON.stringify(JSON.parse(plain), null, 2);
    } catch {
      return plain;
    }
  }

  function formatTime(ts: number): string {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    const ms = String(d.getMilliseconds()).padStart(3, "0");
    return `${hh}:${mm}:${ss}.${ms}`;
  }

  function statusColor(status: number): string {
    if (status >= 500) {
      return "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-400";
    }
    if (status >= 400) {
      return "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400";
    }
    if (status >= 300) {
      return "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400";
    }
    return "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-400";
  }

  function scheduleAnnounce(): void {
    announcePending++;
    if (announceTimer !== undefined) return;
    announceTimer = setTimeout(() => {
      const text = logsAnnouncement({
        entries: announcePending,
        originDenials: denialPending,
        unresolvedOrigin: originAnnounce.pending,
      });
      announcePending = 0;
      denialPending = 0;
      announceTimer = undefined;
      originAnnounce = originAnnounceOnEmit(originAnnounce);
      if (text !== null) announceEl.textContent = text;
    }, ANNOUNCE_INTERVAL_MS) as unknown as number;
  }

  async function fetchSalt(): Promise<string> {
    if (saltCache !== null) return saltCache;
    const res = await fetch("/api/salt");
    if (!res.ok) throw new Error("salt fetch failed");
    const data = await res.json();
    saltCache = String(data.salt);
    return saltCache;
  }

  async function deriveAesKey(clientKey: string, salt: string): Promise<CryptoKey> {
    const enc = new TextEncoder();
    const material = await crypto.subtle.importKey(
      "raw",
      enc.encode(clientKey + salt),
      "PBKDF2",
      false,
      ["deriveKey"],
    );
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: enc.encode(salt), iterations: 100_000, hash: "SHA-256" },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  }

  async function decryptDetailed(b64url: string, key: CryptoKey): Promise<string> {
    const raw = base64UrlDecode(b64url);
    const iv = raw.slice(0, 12);
    const cipher = raw.slice(12);
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
    const gunzipped = await gunzip(new Uint8Array(decrypted));
    return new TextDecoder().decode(gunzipped);
  }

  async function tryDecryptLocalBlob(
    blob: string,
    key: string,
  ): Promise<{ name?: string; logs?: { detailed?: boolean } } | null> {
    try {
      const salt = await fetchSalt();
      const aesKey = await deriveAesKey(key, salt);
      const raw = base64UrlDecode(blob);
      const iv = raw.slice(0, 12);
      const cipher = raw.slice(12);
      const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, cipher);
      const decompressed = await gunzip(new Uint8Array(decrypted));
      const json = new TextDecoder().decode(decompressed);
      return JSON.parse(json);
    } catch {
      return null;
    }
  }

  async function gunzip(data: Uint8Array): Promise<Uint8Array> {
    const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(
      new DecompressionStream("gzip"),
    );
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function sha256Hex16(blob: string): Promise<string> {
    const data = new TextEncoder().encode(blob);
    const digest = await crypto.subtle.digest("SHA-256", data);
    const bytes = new Uint8Array(digest);
    let hex = "";
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex.slice(0, 16);
  }

  function base64UrlDecode(str: string): Uint8Array {
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - b64.length % 4) % 4);
    const bin = atob(padded);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }
})();
