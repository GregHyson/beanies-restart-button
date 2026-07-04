const STORAGE_KEY = 'beanies-restart-v4';
const REQUEST_MAGIC = 'BRB_V4';
const LEGACY_STORAGE_KEYS = [
  'beanies-restart-button.reopen-lobby',
  'beanies-restart-button.reopen-lobby.v2',
  'gregory.codex.civ7.beaniesRestartButton.reopenLobbyRequest.v3.20260609',
];
const KNOWN_CONTAMINANT_STORAGE_KEYS = [
  'beanies-memento-favourites.ids',
];
const POLL_INTERVAL_MS = 500;
const REQUEST_TTL_MS = 10 * 60 * 1000;
const AUTOMATION_STEP_DELAY_MS = 1500;
const MAX_AUTOMATION_ATTEMPTS = 40;
const BUSY_OVERLAY_ID = 'beanies-restart-button-busy-overlay';

console.warn('Beanies Restart Button: shell reopen-lobby helper loaded.');

let isProcessing = false;
let ignoredInvalidRequestSignature = null;
let ignoredBadStorageSignature = null;

function clearLegacyRequests() {
  try {
    for (const key of [...LEGACY_STORAGE_KEYS, ...KNOWN_CONTAMINANT_STORAGE_KEYS]) {
      removeStorageValue(localStorage, key);
      if (typeof sessionStorage != 'undefined') {
        removeStorageValue(sessionStorage, key);
      }
    }
    console.warn('Beanies Restart Button: cleared legacy reopen-lobby storage keys.');
  } catch (error) {
    console.warn('Beanies Restart Button: failed to clear legacy reopen-lobby requests.', error);
  }
}

function readRequest() {
  try {
    const localRequest = parseStoredRequest(readStorageValue(localStorage, STORAGE_KEY), 'localStorage');
    const sessionRequest =
      typeof sessionStorage == 'undefined'
        ? null
        : parseStoredRequest(readStorageValue(sessionStorage, STORAGE_KEY), 'sessionStorage');
    const request =
      (isValidRequest(localRequest) && localRequest) ||
      (isValidRequest(sessionRequest) && sessionRequest) ||
      localRequest ||
      sessionRequest ||
      null;

    return request;
  } catch (error) {
    console.warn('Beanies Restart Button: failed to read reopen-lobby request.', error);
    clearRequest();
    return null;
  }
}

function parseStoredRequest(raw, label) {
  if (!raw) {
    return null;
  }

  try {
    const envelope = JSON.parse(raw);
    if (!envelope || typeof envelope != 'object' || Array.isArray(envelope)) {
      logBadStorageOnce(label, raw, 'non-envelope');
      clearKnownContaminants(raw);
      removeStoredRequestValue(label);
      return null;
    }

    if (envelope.magic != REQUEST_MAGIC || !envelope.request || typeof envelope.request != 'object' || Array.isArray(envelope.request)) {
      logBadStorageOnce(label, raw, 'non-restart');
      clearKnownContaminants(raw);
      removeStoredRequestValue(label);
      return null;
    }

    const request = envelope.request;
    normalizeRequest(request);
    return request;
  } catch (error) {
    console.warn(`Beanies Restart Button: failed to parse ${label} reopen-lobby request.`, error);
    removeStoredRequestValue(label);
    return null;
  }
}

function logBadStorageOnce(label, raw, reason) {
  const signature = `${label}:${reason}:${raw.slice(0, 300)}`;
  if (signature == ignoredBadStorageSignature) {
    return;
  }

  ignoredBadStorageSignature = signature;
  console.warn(
    `Beanies Restart Button: ignored ${reason} ${label} payload for ${STORAGE_KEY}. ` +
      `length=${raw.length}, raw=${raw.slice(0, 300)}`,
  );
}

function clearKnownContaminants(raw) {
  if (!raw || raw.indexOf('MEMENTO_') < 0) {
    return;
  }

  try {
    for (const key of KNOWN_CONTAMINANT_STORAGE_KEYS) {
      removeStorageValue(localStorage, key);
      if (typeof sessionStorage != 'undefined') {
        removeStorageValue(sessionStorage, key);
      }
    }
    console.warn('Beanies Restart Button: cleared known memento storage contaminant.');
  } catch (error) {
    console.warn('Beanies Restart Button: failed to clear known storage contaminant.', error);
  }
}

function removeStoredRequestValue(label) {
  try {
    if (label == 'localStorage') {
      removeStorageValue(localStorage, STORAGE_KEY);
    } else if (label == 'sessionStorage' && typeof sessionStorage != 'undefined') {
      removeStorageValue(sessionStorage, STORAGE_KEY);
    }
  } catch (error) {
    console.warn(`Beanies Restart Button: failed to remove bad ${label} reopen-lobby request.`, error);
  }
}

function readStorageValue(storage, key) {
  if (!storage) {
    return null;
  }

  const propertyValue = storage[key];
  if (typeof propertyValue == 'string' && propertyValue) {
    return propertyValue;
  }

  if (typeof storage.getItem == 'function') {
    return storage.getItem(key);
  }

  return null;
}

function writeStorageValue(storage, key, value) {
  if (!storage) {
    return;
  }

  storage[key] = value;

  if (typeof storage.setItem == 'function') {
    storage.setItem(key, value);
  }
}

function removeStorageValue(storage, key) {
  if (!storage) {
    return;
  }

  try {
    delete storage[key];
  } catch (_error) {
  }

  if (typeof storage.removeItem == 'function') {
    storage.removeItem(key);
  }
}

function writeRequest(request) {
  try {
    const raw = JSON.stringify({
      magic: REQUEST_MAGIC,
      request,
    });
    writeStorageValue(localStorage, STORAGE_KEY, raw);
    if (typeof sessionStorage != 'undefined') {
      writeStorageValue(sessionStorage, STORAGE_KEY, raw);
    }
  } catch (error) {
    console.warn('Beanies Restart Button: failed to update reopen-lobby request.', error);
  }
}

function clearRequest() {
  try {
    removeStorageValue(localStorage, STORAGE_KEY);
    if (typeof sessionStorage != 'undefined') {
      removeStorageValue(sessionStorage, STORAGE_KEY);
    }
    removeBusyOverlay();
  } catch (error) {
    console.warn('Beanies Restart Button: failed to clear reopen-lobby request.', error);
  }
}

function canApplyRequest(request) {
  if (!request || request.status == 'complete') {
    return false;
  }

  if (!isValidRequest(request)) {
    const signature = JSON.stringify(request);
    if (signature == ignoredInvalidRequestSignature) {
      return false;
    }

    ignoredInvalidRequestSignature = signature;
    console.warn(
      `Beanies Restart Button: clearing invalid reopen-lobby request: ${getInvalidRequestReasons(request).join(', ')}. ` +
        `raw=${signature.slice(0, 300)}`,
    );
    clearRequest();
    return false;
  }

  writeRequest(request);

  if (request.retryAfter && Date.now() < request.retryAfter) {
    return false;
  }

  if (Date.now() - request.createdAt > REQUEST_TTL_MS) {
    console.warn('Beanies Restart Button: reopen-lobby request expired.');
    clearRequest();
    return false;
  }

  if ((request.attempts ?? 0) >= MAX_AUTOMATION_ATTEMPTS) {
    console.warn('Beanies Restart Button: clearing reopen-lobby request after too many attempts.');
    clearRequest();
    return false;
  }

  if (typeof UI != 'undefined' && typeof UI.isInGame == 'function' && UI.isInGame()) {
    return false;
  }

  return (
    typeof Configuration != 'undefined' &&
    typeof GameSetup != 'undefined' &&
    typeof Network != 'undefined'
  );
}

function normalizeRequest(request) {
  if (!request || typeof request != 'object' || Array.isArray(request)) {
    return false;
  }

  let changed = false;

  if (request.version == null) {
    request.version = 1;
    changed = true;
  }

  if (request.source == null) {
    request.source = 'pause-menu';
    changed = true;
  }

  if (request.status == null) {
    request.status = 'pending';
    changed = true;
  }

  if (typeof request.createdAt == 'string' && request.createdAt.trim() != '') {
    request.createdAt = Number(request.createdAt);
    changed = true;
  }

  for (const seedKey of ['mapSeed', 'gameSeed']) {
    if (typeof request[seedKey] == 'string' && request[seedKey].trim() != '') {
      request[seedKey] = Number(request[seedKey]);
      changed = true;
    }
  }

  if (!Array.isArray(request.gameParameters)) {
    request.gameParameters = [];
    changed = true;
  }

  if (!Array.isArray(request.players)) {
    request.players = [];
    changed = true;
  }

  if (!Number.isFinite(request.attempts)) {
    request.attempts = 0;
    changed = true;
  }

  return changed;
}

function getInvalidRequestReasons(request) {
  const reasons = [];

  if (!request || typeof request != 'object' || Array.isArray(request)) {
    return ['not a request object'];
  }

  if (request.version != 1) {
    reasons.push('bad version');
  }
  if (request.source != 'pause-menu') {
    reasons.push('bad source');
  }
  if (request.status != 'pending') {
    reasons.push('bad status');
  }
  if (!Number.isFinite(request.createdAt)) {
    reasons.push('missing createdAt');
  }
  if (!Number.isFinite(request.mapSeed)) {
    reasons.push('missing mapSeed');
  }
  if (!Number.isFinite(request.gameSeed)) {
    reasons.push('missing gameSeed');
  }
  if (!Array.isArray(request.gameParameters)) {
    reasons.push('bad gameParameters');
  }
  if (!Array.isArray(request.players)) {
    reasons.push('bad players');
  }

  return reasons.length ? reasons : ['unknown reason'];
}

function isValidRequest(request) {
  return (
    request &&
    typeof request == 'object' &&
    !Array.isArray(request) &&
    request.version == 1 &&
    request.source == 'pause-menu' &&
    request.status == 'pending' &&
    Number.isFinite(request.createdAt) &&
    Number.isFinite(request.mapSeed) &&
    Number.isFinite(request.gameSeed) &&
    Array.isArray(request.gameParameters) &&
    Array.isArray(request.players)
  );
}

function isShellBusyRequest(request) {
  if (!isValidRequest(request)) {
    return false;
  }

  if (Date.now() - request.createdAt > REQUEST_TTL_MS) {
    return false;
  }

  if (typeof UI != 'undefined' && typeof UI.isInGame == 'function' && UI.isInGame()) {
    return false;
  }

  return true;
}

function getBusyStageText(stage) {
  switch (stage) {
    case 'clicked-main-menu-multiplayer':
      return 'Opening multiplayer.';
    case 'clicked-internet-multiplayer':
      return 'Opening internet games.';
    case 'clicked-create-game':
      return 'Opening game setup.';
    case 'create-game-applied':
      return 'Hosting lobby.';
    case 'waiting-for-internet-multiplayer-button':
      return 'Waiting for online services.';
    case 'waiting-for-host-lobby-button':
      return 'Waiting for lobby controls.';
    default:
      return 'Preparing a fresh multiplayer lobby.';
  }
}

function createBusyOverlay() {
  const overlay = document.createElement('div');
  overlay.id = BUSY_OVERLAY_ID;
  overlay.innerHTML = `
    <style>
      #${BUSY_OVERLAY_ID} {
        position: fixed;
        left: 0;
        top: 0;
        width: 100vw;
        height: 100vh;
        z-index: 2147483647;
        display: block;
        pointer-events: auto;
        background: rgba(4, 5, 10, 0.78);
        color: #f4ead2;
        font-family: "Noto Sans", "Arial", sans-serif;
      }

      #${BUSY_OVERLAY_ID} .beanies-restart-button-busy-panel {
        position: absolute;
        left: 50vw;
        top: 50vh;
        transform: translate(-50%, -50%);
        min-width: 360px;
        max-width: 520px;
        padding: 28px 36px 30px;
        border: 1px solid rgba(218, 190, 128, 0.78);
        background: rgba(18, 18, 22, 0.92);
        box-shadow: 0 18px 60px rgba(0, 0, 0, 0.45);
        text-align: center;
      }

      #${BUSY_OVERLAY_ID} .beanies-restart-button-busy-title {
        margin-bottom: 12px;
        font-family: "Noto Serif", "Georgia", serif;
        font-size: 24px;
        letter-spacing: 2px;
        text-transform: uppercase;
      }

      #${BUSY_OVERLAY_ID} .beanies-restart-button-busy-stage {
        min-height: 22px;
        margin-bottom: 22px;
        color: #d6d0c2;
        font-size: 15px;
      }

      #${BUSY_OVERLAY_ID} .beanies-restart-button-busy-spinner {
        width: 34px;
        height: 34px;
        margin: 0 auto;
        border: 3px solid rgba(244, 234, 210, 0.22);
        border-top-color: #dabe80;
        border-radius: 50%;
        animation: beanies-restart-button-spin 0.9s linear infinite;
      }

      @keyframes beanies-restart-button-spin {
        to {
          transform: rotate(360deg);
        }
      }
    </style>
    <div class="beanies-restart-button-busy-panel">
      <div class="beanies-restart-button-busy-title">Creating Lobby</div>
      <div class="beanies-restart-button-busy-stage"></div>
      <div class="beanies-restart-button-busy-spinner"></div>
    </div>
  `;

  for (const eventName of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel']) {
    overlay.addEventListener(eventName, (event) => {
      event.stopPropagation();
      event.preventDefault();
    });
  }

  document.body.appendChild(overlay);
  return overlay;
}

function removeBusyOverlay() {
  document.getElementById(BUSY_OVERLAY_ID)?.remove();
}

function updateBusyOverlay(request) {
  if (!isShellBusyRequest(request)) {
    removeBusyOverlay();
    return;
  }

  const overlay = document.getElementById(BUSY_OVERLAY_ID) ?? createBusyOverlay();
  const stage = overlay.querySelector('.beanies-restart-button-busy-stage');

  if (stage) {
    stage.textContent = getBusyStageText(request.stage);
  }
}

function setGameParameter(parameterId, value) {
  if (value == null) {
    return false;
  }

  try {
    if (typeof GameSetup.setGameParameterValue == 'function') {
      GameSetup.setGameParameterValue(parameterId, value);
      return true;
    }
  } catch (error) {
    console.warn(`Beanies Restart Button: failed to set game parameter ${parameterId}.`, error);
  }

  return false;
}

function applyGameParameters(request) {
  let applied = 0;

  for (const parameter of request.gameParameters ?? []) {
    if (!parameter?.parameterId) {
      continue;
    }

    if (setGameParameter(parameter.parameterId, parameter.value)) {
      applied++;
    }
  }

  console.warn(`Beanies Restart Button: applied ${applied} stored game setup parameters.`);
}

function setPlayerParameter(playerId, parameterId, value) {
  if (value == null || value == '') {
    return false;
  }

  try {
    if (typeof GameSetup.setPlayerParameterValue == 'function') {
      GameSetup.setPlayerParameterValue(playerId, parameterId, value);
      return true;
    }
  } catch (error) {
    console.warn(
      `Beanies Restart Button: failed to set player ${playerId} parameter ${parameterId}=${value}.`,
      error,
    );
  }

  return false;
}

function applySeeds(request) {
  try {
    Configuration.editMap()?.setMapSeed(request.mapSeed);
    Configuration.editGame()?.setGameSeed(request.gameSeed);
  } catch (error) {
    console.warn('Beanies Restart Button: failed to set configuration seeds.', error);
  }

  setGameParameter('MapRandomSeed', request.mapSeed);
  setGameParameter('GameRandomSeed', request.gameSeed);
}

function applyPlayerPicks(request) {
  let applied = 0;

  for (const player of request.players ?? []) {
    const playerId = player.playerId;

    if (setPlayerParameter(playerId, 'PlayerLeader', player.leaderType)) {
      applied++;
    }
    if (setPlayerParameter(playerId, 'PlayerCivilization', player.civilizationType)) {
      applied++;
    }
    if (setPlayerParameter(playerId, 'PlayerMementoMajorSlot', player.mementoMajor)) {
      applied++;
    }
    if (setPlayerParameter(playerId, 'PlayerMementoMinorSlot1', player.mementoMinor1)) {
      applied++;
    }
  }

  console.warn(`Beanies Restart Button: applied ${applied} stored player pick parameters.`);
}

function normalizeServerType(serverType) {
  if (serverType != null) {
    return serverType;
  }

  if (typeof ServerType != 'undefined') {
    return ServerType.SERVER_TYPE_INTERNET;
  }

  return 0;
}

function isVisible(element) {
  if (!element) {
    return false;
  }

  try {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility != 'hidden';
  } catch (_error) {
    return true;
  }
}

function isUsable(element) {
  return isVisible(element) && element.getAttribute('disabled') != 'true';
}

function findVisible(selector) {
  return Array.from(document.querySelectorAll(selector)).find(isUsable) ?? null;
}

function getElementSearchText(element) {
  return [
    element.getAttribute('caption'),
    element.getAttribute('title'),
    element.getAttribute('data-l10n-id'),
    element.textContent,
  ]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
}

function findVisibleByText(selector, needles) {
  return (
    Array.from(document.querySelectorAll(selector)).find((element) => {
      const text = getElementSearchText(element);
      return isUsable(element) && needles.some((needle) => text.includes(needle));
    }) ?? null
  );
}

function activateElement(element, label) {
  if (!element) {
    return false;
  }

  try {
    element.dispatchEvent(
      new CustomEvent('action-activate', {
        bubbles: true,
        cancelable: true,
        detail: { x: 0, y: 0 },
      }),
    );
    element.click?.();
    console.warn(`Beanies Restart Button: activated ${label}.`);
    return true;
  } catch (error) {
    console.warn(`Beanies Restart Button: failed to activate ${label}.`, error);
    return false;
  }
}

function isLobbyOpen() {
  return !!findVisible('screen-mp-lobby');
}

function isCreateGameOpen() {
  return !!findVisible('screen-mp-create-game');
}

function isMultiplayerLandingOpen() {
  return !!findVisible('screen-mp-landing');
}

function isMultiplayerBrowserOpen() {
  return !!findVisible('screen-mp-browser');
}

function clickMainMenuMultiplayer() {
  const button =
    findVisible(
      'main-menu .main-menu-button-container fxs-text-button[data-audio-activate-ref="data-audio-clicked-multiplayer"], .main-menu-button-container fxs-text-button[data-audio-activate-ref="data-audio-clicked-multiplayer"]',
    ) ??
    findVisibleByText(
      'main-menu .main-menu-button-container fxs-text-button, .main-menu-button-container fxs-text-button',
      ['MULTIPLAYER', 'LOC_MAIN_MENU_MULTIPLAYER'],
    );

  return activateElement(button, 'Main Menu Multiplayer');
}

function clickInternetMultiplayer() {
  const button =
    findVisible('screen-mp-landing .mp-landing-new__internet-button, .mp-landing-new__internet-button') ??
    findVisibleByText(
      'screen-mp-landing fxs-chooser-item, screen-mp-landing fxs-button, screen-mp-landing fxs-activatable',
      ['INTERNET', 'LOC_UI_MP_LANDING_INTERNET'],
    );

  return activateElement(button, 'Internet Multiplayer');
}

function clickCreateGame() {
  const button = findVisible('screen-mp-browser .mp_browser__create-button, .mp_browser__create-button');
  return activateElement(button, 'Create Game');
}

function clickHostLobby() {
  const button =
    findVisible('screen-mp-create-game fxs-hero-button[caption="LOC_UI_MP_HOST_LOBBY"]') ??
    Array.from(document.querySelectorAll('screen-mp-create-game fxs-hero-button, screen-mp-create-game fxs-button'))
      .find((element) => {
        const text = `${element.getAttribute('caption') ?? ''} ${element.textContent ?? ''}`.toUpperCase();
        return isVisible(element) && (text.includes('HOST') || text.includes('LOBBY'));
      });

  return activateElement(button, 'Host Lobby');
}

function deferRequest(request, stage) {
  request.status = 'pending';
  request.stage = stage;
  request.attempts = (request.attempts ?? 0) + 1;
  request.retryAfter = Date.now() + AUTOMATION_STEP_DELAY_MS;
  writeRequest(request);
}

function processRequest() {
  if (isProcessing) {
    return;
  }

  const request = readRequest();
  updateBusyOverlay(request);

  if (!canApplyRequest(request)) {
    return;
  }

  isProcessing = true;

  if (isLobbyOpen()) {
    console.warn('Beanies Restart Button: multiplayer lobby is open; clearing reopen-lobby request.');
    clearRequest();
    isProcessing = false;
    return;
  }

  request.serverType = normalizeServerType(request.serverType);

  if (!isCreateGameOpen()) {
    if (isMultiplayerBrowserOpen() && clickCreateGame()) {
      deferRequest(request, 'clicked-create-game');
    } else if (isMultiplayerLandingOpen()) {
      if (clickInternetMultiplayer()) {
        deferRequest(request, 'clicked-internet-multiplayer');
      } else {
        console.warn('Beanies Restart Button: waiting for Internet multiplayer button.');
        deferRequest(request, 'waiting-for-internet-multiplayer-button');
      }
    } else if (clickMainMenuMultiplayer()) {
      deferRequest(request, 'clicked-main-menu-multiplayer');
    } else {
      console.warn('Beanies Restart Button: waiting for main menu multiplayer navigation.');
      deferRequest(request, 'waiting-for-main-menu-multiplayer-button');
    }

    isProcessing = false;
    return;
  }

  if (request.stage != 'create-game-applied') {
    console.warn(
      `Beanies Restart Button: applying lobby setup with map seed ${request.mapSeed}, game seed ${request.gameSeed}.`,
    );

    applyGameParameters(request);
    applySeeds(request);
    applyPlayerPicks(request);
    request.stage = 'create-game-applied';
    request.retryAfter = Date.now() + AUTOMATION_STEP_DELAY_MS;
    writeRequest(request);
    isProcessing = false;
    return;
  }

  if (clickHostLobby()) {
    request.status = 'complete';
    request.stage = 'clicked-host-lobby';
    request.hostingAt = Date.now();
    clearRequest();
  } else {
    console.warn('Beanies Restart Button: waiting for create-game Host Lobby button.');
    deferRequest(request, 'waiting-for-host-lobby-button');
  }

  isProcessing = false;
}

clearLegacyRequests();

window.addEventListener('load', processRequest);
setInterval(processRequest, POLL_INTERVAL_MS);
processRequest();
