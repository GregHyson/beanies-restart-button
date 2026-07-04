import { DialogBoxManager } from '../../../../core/ui/dialog-box/manager-dialog-box.js';
import { DialogBoxAction } from '../../../../core/ui/dialog-box/model-dialog-box.js';

const BUTTON_ID = 'beanies-restart-button';
const STORAGE_KEY = 'beanies-restart-v4';
const REQUEST_MAGIC = 'BRB_V4';
const KNOWN_CONTAMINANT_STORAGE_KEYS = [
  'beanies-memento-favourites.ids',
];
const SCAN_INTERVAL_MS = 500;
const MAX_RANDOM_SEED = 2147483646;
const ACTIVATION_DEBOUNCE_MS = 750;

console.warn('Beanies Restart Button: injector loaded.');

let lastActivationTime = 0;
let networkApiLogged = false;

function isBlockedByRerollRules() {
  try {
    const gameConfiguration = Configuration.getGame();
    const mapConfiguration = Configuration.getMap();

    return (
      gameConfiguration.previousAgeCount > 0 ||
      gameConfiguration.isSavedGame ||
      mapConfiguration.script.toLowerCase().endsWith('civ7map')
    );
  } catch (_error) {
    return false;
  }
}

function randomSeed() {
  return Math.floor(Math.random() * MAX_RANDOM_SEED) + 1;
}

function isLocalHost() {
  try {
    if (typeof Network.getHostPlayerId != 'function') {
      return true;
    }

    return Network.getHostPlayerId() == GameContext.localPlayerID;
  } catch (_error) {
    return true;
  }
}

function logNetworkApiOnce() {
  if (networkApiLogged) {
    return;
  }

  networkApiLogged = true;

  try {
    const names = Object.getOwnPropertyNames(Network)
      .filter((name) => /game|lobby|multi|session|host|start|restart|seed|server/i.test(name))
      .sort();
    console.warn(`Beanies Restart Button: Network API candidates: ${names.join(', ')}`);
    console.warn(
      `Beanies Restart Button: shell handoff functions: ` +
        `hostMultiplayerGame=${typeof Network.hostMultiplayerGame}, ` +
        `getServerType=${typeof Network.getServerType}.`,
    );
  } catch (error) {
    console.warn('Beanies Restart Button: failed to inspect Network API.', error);
  }
}

function readGameSetupPlayerValue(playerId, parameterId) {
  try {
    const parameter = GameSetup.findPlayerParameter?.(playerId, parameterId);
    const value = parameter?.value?.value ?? parameter?.value;
    return value == null ? null : value.toString();
  } catch (_error) {
    return null;
  }
}

function resolveGameSetupString(value) {
  try {
    if (value == null) {
      return null;
    }

    return GameSetup.resolveString?.(value) ?? value.toString();
  } catch (_error) {
    return value?.toString?.() ?? null;
  }
}

function serializeGameSetupValue(value) {
  if (value == null) {
    return null;
  }

  if (Array.isArray(value)) {
    return value.map((item) => item?.value ?? item).filter((item) => item != null);
  }

  if (typeof value == 'object' && 'value' in value) {
    return value.value;
  }

  return value;
}

function captureGameParameters() {
  try {
    if (typeof GameSetup.getGameParameters != 'function') {
      return [];
    }

    return GameSetup.getGameParameters()
      .map((parameter) => {
        const parameterId = resolveGameSetupString(parameter?.ID);
        const value = serializeGameSetupValue(parameter?.value);

        if (!parameterId || value == null) {
          return null;
        }

        return {
          parameterId,
          value,
        };
      })
      .filter(Boolean);
  } catch (error) {
    console.warn('Beanies Restart Button: failed to capture game setup parameters.', error);
    return [];
  }
}

function lookupTypeName(collection, numericType, propertyName) {
  try {
    if (numericType == null || numericType < 0) {
      return null;
    }

    return collection?.lookup?.(numericType)?.[propertyName] ?? null;
  } catch (_error) {
    return null;
  }
}

function capturePlayer(playerId) {
  try {
    const player = Players.get(playerId);
    const playerConfiguration = Configuration.getPlayer?.(playerId);

    if (!player && !playerConfiguration) {
      return null;
    }

    const isHuman = player?.isHuman ?? playerConfiguration?.isHuman ?? true;
    const isAI = playerConfiguration?.isAI ?? !isHuman;
    const setupLeaderType = readGameSetupPlayerValue(playerId, 'PlayerLeader');
    const setupCivilizationType = readGameSetupPlayerValue(playerId, 'PlayerCivilization');
    const leaderType =
      isAI ? 'RANDOM' : setupLeaderType ?? lookupTypeName(GameInfo.Leaders, player?.leaderType, 'LeaderType');
    const civilizationType =
      isAI
        ? 'RANDOM'
        : setupCivilizationType ?? lookupTypeName(GameInfo.Civilizations, player?.civilizationType, 'CivilizationType');

    return {
      playerId,
      slotName: playerConfiguration?.slotName ?? player?.name ?? '',
      isHuman,
      isAI,
      slotStatus: playerConfiguration?.slotStatus ?? null,
      leaderType,
      civilizationType,
      mementoMajor: readGameSetupPlayerValue(playerId, 'PlayerMementoMajorSlot'),
      mementoMinor1: readGameSetupPlayerValue(playerId, 'PlayerMementoMinorSlot1'),
    };
  } catch (error) {
    console.warn(`Beanies Restart Button: failed to capture player ${playerId}.`, error);
    return null;
  }
}

function capturePlayers() {
  try {
    const ids = new Set();

    const maxMajorPlayers = Configuration.getMap?.()?.maxMajorPlayers ?? 0;
    for (let playerId = 0; playerId < maxMajorPlayers; playerId++) {
      const playerConfiguration = Configuration.getPlayer?.(playerId);
      const isClosed =
        typeof SlotStatus != 'undefined' &&
        playerConfiguration?.slotStatus == SlotStatus.SS_CLOSED;

      if (playerConfiguration && !isClosed) {
        ids.add(playerId);
      }
    }

    if (typeof Players.getWasEverAliveMajorIds == 'function') {
      for (const playerId of Players.getWasEverAliveMajorIds()) {
        ids.add(playerId);
      }
    }

    if (ids.size == 0) {
      ids.add(GameContext.localPlayerID);
    }

    const players = Array.from(ids)
      .map((playerId) => capturePlayer(playerId))
      .filter((player) => player && (player.leaderType || player.civilizationType));

    const aiRandomCount = players.filter(
      (player) => player.isAI && player.leaderType == 'RANDOM' && player.civilizationType == 'RANDOM',
    ).length;
    console.warn(
      `Beanies Restart Button: captured ${players.length} player slots, ` +
        `${aiRandomCount} AI slots forced to RANDOM.`,
    );

    return players;
  } catch (error) {
    console.warn('Beanies Restart Button: failed to capture player list.', error);
    return [capturePlayer(GameContext.localPlayerID)].filter(Boolean);
  }
}

function createReopenLobbyRequest() {
  const mapSeed = randomSeed();
  const gameSeed = randomSeed();
  const gameConfiguration = Configuration.getGame();
  const mapConfiguration = Configuration.getMap();

  return {
    version: 1,
    status: 'pending',
    createdAt: Date.now(),
    attempts: 0,
    source: 'pause-menu',
    serverType: typeof Network.getServerType == 'function' ? Network.getServerType() : null,
    mapSeed,
    gameSeed,
    previousMapSeed: mapConfiguration?.mapSeed ?? null,
    previousGameSeed: gameConfiguration?.gameSeed ?? null,
    mapScript: mapConfiguration?.script ?? null,
    gameParameters: captureGameParameters(),
    players: capturePlayers(),
  };
}

function reopenLobbyWithNewSeeds() {
  logNetworkApiOnce();

  if (!isLocalHost()) {
    console.warn('Beanies Restart Button: only the host can reopen the multiplayer lobby.');
    return;
  }

  if (isBlockedByRerollRules()) {
    console.warn('Beanies Restart Button: new lobby blocked by age, save-game, or world-builder map rules.');
    return;
  }

  const request = createReopenLobbyRequest();

  try {
    const raw = JSON.stringify({
      magic: REQUEST_MAGIC,
      request,
    });
    clearKnownStorageContaminants();
    writeStorageValue(localStorage, STORAGE_KEY, raw);

    if (typeof sessionStorage != 'undefined') {
      writeStorageValue(sessionStorage, STORAGE_KEY, raw);
    }

    const propertyReadback = localStorage[STORAGE_KEY];
    const methodReadback = typeof localStorage.getItem == 'function' ? localStorage.getItem(STORAGE_KEY) : null;
    const propertyOk = isStoredRequestReadbackValid(propertyReadback, request);
    const methodOk = isStoredRequestReadbackValid(methodReadback, request);
    const readbackOk = methodOk;
    console.warn(
      `Beanies Restart Button: request storage readback key=${STORAGE_KEY}, ` +
        `property=${propertyReadback?.length ?? 0}, method=${methodReadback?.length ?? 0}, ` +
        `propertyOk=${propertyOk}, methodOk=${methodOk}, ok=${readbackOk}, preview=${String(methodReadback ?? propertyReadback).slice(0, 160)}, ` +
        `session=${typeof sessionStorage == 'undefined' ? 'unavailable' : (readStorageValue(sessionStorage, STORAGE_KEY)?.length ?? 0)}.`,
    );

    if (!readbackOk) {
      console.error('Beanies Restart Button: stored reopen-lobby request failed readback; staying in game.');
      return;
    }
  } catch (error) {
    console.error('Beanies Restart Button: failed to store reopen-lobby request.', error);
    return;
  }

  console.warn(
    `Beanies Restart Button: stored reopen-lobby request with map seed ${request.mapSeed}, ` +
      `game seed ${request.gameSeed}, ${request.gameParameters.length} game parameters, ` +
      `${request.players.length} player picks.`,
  );

  try {
    engine.call('exitToMainMenu');
  } catch (error) {
    console.error('Beanies Restart Button: failed to exit to main menu.', error);
  }
}

function clearKnownStorageContaminants() {
  for (const key of KNOWN_CONTAMINANT_STORAGE_KEYS) {
    removeStorageValue(localStorage, key);
    if (typeof sessionStorage != 'undefined') {
      removeStorageValue(sessionStorage, key);
    }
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

function isStoredRequestReadbackValid(raw, request) {
  if (!raw) {
    return false;
  }

  try {
    const envelope = JSON.parse(raw);
    return (
      envelope?.magic == REQUEST_MAGIC &&
      envelope?.request?.createdAt == request.createdAt &&
      envelope?.request?.mapSeed == request.mapSeed &&
      envelope?.request?.gameSeed == request.gameSeed
    );
  } catch (_error) {
    return false;
  }
}

function confirmReopenLobby() {
  DialogBoxManager.createDialog_ConfirmCancel({
    body:
      'This will leave the current match, return to the main menu, and try to host a fresh multiplayer lobby with new seeds. Players will need to reconnect.',
    title: 'LOC_PAUSE_MENU_RESTART',
    callback: (action) => {
      if (action == DialogBoxAction.Confirm) {
        reopenLobbyWithNewSeeds();
      }
    },
  });
}

function isActivationEvent(event) {
  if (event.type == 'click') {
    return true;
  }

  const detail = event.detail;
  if (!detail) {
    return false;
  }

  const isFinish =
    typeof InputActionStatuses == 'undefined' ||
    detail.status == InputActionStatuses.FINISH;

  return (
    isFinish &&
    (detail.name == 'mousebutton-left' ||
      detail.name == 'touch-tap' ||
      detail.name == 'keyboard-enter' ||
      detail.name == 'accept')
  );
}

function onRestartActivated(event) {
  if (!isActivationEvent(event)) {
    return;
  }

  event.preventDefault();
  event.stopImmediatePropagation?.();
  event.stopPropagation();

  const now = Date.now();
  if (now - lastActivationTime < ACTIVATION_DEBOUNCE_MS) {
    console.warn('Beanies Restart Button: ignored duplicate activation event.');
    return;
  }

  lastActivationTime = now;
  confirmReopenLobby();
}

function setButtonText(button, text) {
  const textTargets = Array.from(button.querySelectorAll('div, span'))
    .filter((node) => (node.textContent || '').trim().length > 0);
  const target = textTargets[textTargets.length - 1] || button;

  target.textContent = text;
}

function findJoinCodeButton(container) {
  return Array.from(container.querySelectorAll('.pause-menu-button, .fxs-button, [role="button"]'))
    .find((button) => (button.textContent || '').toUpperCase().includes('JOIN CODE'));
}

function ensureRestartButton() {
  const container = document.getElementById('pause-menu-button-container');
  if (!container || document.getElementById(BUTTON_ID)) {
    return;
  }

  const joinCodeButton = findJoinCodeButton(container);
  if (!joinCodeButton) {
    return;
  }

  const restartButton = joinCodeButton.cloneNode(true);
  restartButton.id = BUTTON_ID;
  restartButton.classList.remove('disabled');
  restartButton.removeAttribute('caption');
  restartButton.removeAttribute('action-key');
  restartButton.removeAttribute('data-l10n-id');
  restartButton.removeAttribute('disabled');
  restartButton.removeAttribute('aria-disabled');
  restartButton.setAttribute('role', 'button');
  restartButton.setAttribute('data-activatable', 'true');
  restartButton.setAttribute('data-audio-group-ref', 'pause-menu');
  restartButton.setAttribute('data-audio-activate-ref', 'data-audio-primary-button-activate');
  restartButton.setAttribute('data-audio-focus-ref', 'data-audio-primary-button-focus');
  restartButton.setAttribute('data-tooltip-content', 'Leave this match and host a fresh lobby with new seeds');
  setButtonText(restartButton, 'NEW LOBBY');

  restartButton.addEventListener('click', onRestartActivated, true);
  restartButton.addEventListener('engine-input', onRestartActivated, true);

  joinCodeButton.parentElement?.insertBefore(restartButton, joinCodeButton);
  console.warn('Beanies Restart Button: new lobby button injected.');
}

const observer = new MutationObserver(ensureRestartButton);
observer.observe(document.documentElement, { childList: true, subtree: true });

window.addEventListener('load', ensureRestartButton);
setInterval(ensureRestartButton, SCAN_INTERVAL_MS);
ensureRestartButton();
