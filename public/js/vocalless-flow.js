export function shouldStopYoutubeForVocalless(status) {
  return status === 'ready';
}

export function nextVocallessAction(status) {
  if (status === 'ready') return 'play';
  if (status === 'processing' || status === 'queued') return 'wait';
  return 'prepare';
}

export function vocallessErrorText(detail) {
  const reason = detail ? `：${detail}` : '';
  return `去人聲失敗${reason}。原曲會繼續播放，再按一次「去人聲」可重試。`;
}
