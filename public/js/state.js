// Shared application state and DOM element refs
export const state = {
  queue: [],
  currentIndex: -1,
  currentSong: null,
  currentTime: 0,
  duration: 0,
  seekSeq: 0,
  version: 0,
  timeReportedAt: 0,
  lyrics: [],        // {time: ms|null, text: string, end?: ms, el?: Element}
  lyricsOffset: 0,
  lyricsSynced: false,
  activeLine: -1,
  searchOpen: false,
  queueOpen: false,
  browseMode: 'youtube',
  controller: false,
  mvEnabled: true,
  lyricsEnabled: true,
  lastVolume: 1,
  roomCode: null,
  eventSource: null,
  vocalRemoval: false,     // user preference: vocal-less mode on/off
  vocallessActive: false,  // currently playing the vocal-less audio track
  vocallessStatus: 'none', // 'none' | 'queued' | 'processing' | 'ready' | 'error'
  vocallessError: '',
};

export const el = {};
