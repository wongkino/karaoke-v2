// Room landing screen: join by 4-char code or create a new room
import { state, el } from './state.js';
import { serverApi } from './utils.js';
import { setQrCorner } from './player.js';
import { startSync } from './queue.js';

export function getRoomFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get('room')?.toUpperCase() || null;
}

function setRoomInUrl(code) {
  const url = new URL(window.location.href);
  url.searchParams.set('room', code);
  window.history.pushState({}, '', url);
}

export function showRoomScreen() {
  el.roomScreen.classList.add('active');
  el.playerScreen.classList.remove('active');
  document.body.classList.remove('in-room');
}

function showPlayerScreen() {
  el.roomScreen.classList.remove('active');
  el.playerScreen.classList.add('active');
  document.body.classList.add('in-room');
}

function showRoomError(msg) {
  el.roomError.textContent = msg;
  el.roomCodeInput.setAttribute('aria-invalid', 'true');
}

function clearRoomError() {
  el.roomError.textContent = '';
  el.roomCodeInput.removeAttribute('aria-invalid');
}

function setBusy(btn, busy) {
  btn.disabled = busy;
  btn.setAttribute('aria-busy', String(busy));
}

export async function createRoom() {
  clearRoomError();
  setBusy(el.createRoomBtn, true);
  try {
    const res = await serverApi('/api/rooms', { method: 'POST' });
    await joinRoom(res.code);
  } catch (err) {
    showRoomError('建立房間失敗，請檢查網路後再試一次。');
  } finally {
    setBusy(el.createRoomBtn, false);
  }
}

export async function joinRoom(code) {
  clearRoomError();
  code = (code || '').trim().toUpperCase();
  if (!code || code.length !== 4) {
    showRoomError('請輸入 4 個字的房間代碼');
    el.roomCodeInput.focus();
    return;
  }
  let room;
  setBusy(el.joinRoomBtn, true);
  try {
    room = await serverApi(`/api/rooms/${code}`);
  } catch (err) {
    showRoomError(err.message.includes('404')
      ? '找不到這個房間，請核對代碼或建立新房間。'
      : '連線失敗，請檢查網路後再試一次。');
    return;
  } finally {
    setBusy(el.joinRoomBtn, false);
  }
  state.roomCode = code;
  setRoomInUrl(code);
  el.roomCodeDisplay.textContent = code;
  showPlayerScreen();
  setQrCorner();
  startSync(room);
}

export function leaveRoom() {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  state.roomCode = null;
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.pushState({}, '', url);
  showRoomScreen();
}
