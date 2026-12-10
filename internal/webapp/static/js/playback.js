// A single media element follows the room clock. Local preferences never change room playback.
import { state, on, emit, notify, preferences, playbackPosition, canControl, send, safeURL } from './core.js';
export function createPlayback(audio) {
    let source = '';
    let failedVideoSource = '';
    let mediaAvailable = false;
    let hls = null;
    let generation = 0;
    let retryTimer = null;
    let bufferingTimer = null;
    let retries = 0;
    let playPending = false;
    let lastSync = 0;
    let disposed = false;
    let observedTime = 0;
    let pendingSeek = null, pendingSeekTimer = null;
    const bufferingStatuses = new Set(['Buffering…', 'Loading the track…']);
    function clearBuffering() {
        if (bufferingTimer) { clearTimeout(bufferingTimer); bufferingTimer = null; }
        if (bufferingStatuses.has(state.audioStatus) && !audio.seeking && audio.readyState >= 2) status('');
    }
    function delayBuffering(value, delay = 400) {
        if (bufferingTimer) clearTimeout(bufferingTimer);
        if (!readyToPlay()) return;
        bufferingTimer = setTimeout(() => {
            bufferingTimer = null;
            if (readyToPlay() && (audio.paused || audio.readyState < 3)) status(value);
        }, delay);
    }
    const savedVolume = Number(preferences.get('volume', 1));
    audio.volume = Number.isFinite(savedVolume) ? Math.min(1, Math.max(0, savedVolume)) : 1;
    audio.muted = preferences.get('music-muted', false);
    function status(value) { if (state.audioStatus !== value) { state.audioStatus = value; emit('player-status'); } }
    function destroySource() { hls?.destroy(); hls = null; clearTimeout(retryTimer); if (bufferingTimer) { clearTimeout(bufferingTimer); bufferingTimer = null; } }
    function readyToPlay() { return state.connection === 'connected' && state.permissions.userId && state.joinedListening && state.room?.playback.status === 'playing' && state.room?.track?.ready !== false && source && mediaAvailable && !disposed; }
    async function play() {
        if (!readyToPlay() || playPending || !audio.paused) return;
        const currentGeneration = generation;
        playPending = true;
        try {
            await audio.play();
            if (currentGeneration === generation && !readyToPlay()) audio.pause();
        } catch (error) {
            if (currentGeneration !== generation) return;
            if (error.name === 'NotAllowedError') {
                state.joinedListening = false; state.audioBlocked = true; status('Tap Listen now to hear music.'); emit('listening');
            } else if (error.name !== 'AbortError') status('This track couldn’t start. Tap Retry.');
        } finally { if (currentGeneration === generation) playPending = false; }
    }
    function seekToRoom() {
        if (audio.readyState < 1 || audio.seeking || !source || pendingSeek !== null) return;
        const target = playbackPosition();
        if (Math.abs(audio.currentTime - target) > 1.2) {
            try { audio.currentTime = target; } catch { /* The stream may not be seekable until metadata arrives. */ }
        }
    }
    function load(url) {
        destroySource(); generation++; source = url; mediaAvailable = false; playPending = false; retries = 0;
        audio.pause(); audio.removeAttribute('src'); audio.load(); status(state.joinedListening ? 'Loading music…' : 'Tap Listen now to hear music.');
        if (!url) { audio.removeAttribute('src'); audio.load(); status(''); return; }
        const parsed = new URL(url, location.origin);
        const isHls = /\.m3u8$/i.test(parsed.pathname) || /(?:format|type)=hls/i.test(parsed.search);
        if (isHls && !audio.canPlayType('application/vnd.apple.mpegurl')) {
            if (!window.Hls?.isSupported()) { if (!fallbackToAudio()) status(state.room?.track?.isVideo ? 'Video unavailable on this device. Tap Retry, or choose another track.' : 'This device can’t play this track.'); return; }
            mediaAvailable = true;
            hls = new window.Hls({ enableWorker: true });
            const currentHls = hls, currentGeneration = generation;
            hls.attachMedia(audio);
            hls.on(window.Hls.Events.MEDIA_ATTACHED, () => { if (currentGeneration === generation && hls === currentHls) hls.loadSource(url); });
            hls.on(window.Hls.Events.MANIFEST_PARSED, () => { if (currentGeneration === generation) { seekToRoom(); play(); } });
            hls.on(window.Hls.Events.ERROR, (_, data) => {
                if (currentGeneration !== generation || !data.fatal) return;
                if (fallbackToAudio()) return;
                if (retries++ < 2) {
                    if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls?.startLoad();
                    else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls?.recoverMediaError();
                    else status('This track is unavailable. Tap Retry.');
                } else status('This track is unavailable. Tap Retry.');
            });
        } else { mediaAvailable = true; audio.src = url; audio.load(); }
    }
    function fallbackToAudio() {
        const track = state.room?.track;
        const fallback = safeURL(track?.audioUrl);
        if (!track?.isVideo || source !== safeURL(track.videoUrl) || !fallback || fallback === source) return false;
        failedVideoSource = source;
        load(fallback); synchronize();
        emit('video-fallback', { audioOnly: true });
        notify('Video couldn’t load. Continuing with audio on this device.', 'warning');
        return true;
    }
    function synchronize() {
        if (disposed) return;
        const track = state.room?.track;
        const videoURL = track?.isVideo ? safeURL(track.videoUrl) : '';
        const url = track && track.ready !== false ? (videoURL && videoURL !== failedVideoSource ? videoURL : safeURL(track.audioUrl)) : '';
        if (url !== source) load(url);
        if (track?.ready === false) { status('Preparing the track…'); return; }
        if (!track) { status(''); return; }
        if (!state.joinedListening) { audio.pause(); status('Tap Listen now to hear music.'); return; }
        seekToRoom();
        if (readyToPlay()) play(); else { if (bufferingTimer) { clearTimeout(bufferingTimer); bufferingTimer = null; } audio.pause(); if (state.room.playback.status !== 'playing') status('Paused'); }
        emit('progress', pendingSeek ?? playbackPosition());
    }
    async function join() {
        if (disposed || state.stopped || state.connection !== 'connected' || !state.permissions.userId) return;
        state.joinedListening = true; state.audioBlocked = false;
        if (state.room?.track) { synchronize(); await play(); }
        emit('listening');
    }
    function tick() {
        if (disposed) return;
        if (Date.now() - lastSync > 3000) { lastSync = Date.now(); if (readyToPlay()) { seekToRoom(); play(); } }
        emit('progress', pendingSeek ?? playbackPosition());
        if (state.sleepUntil && Date.now() >= state.sleepUntil) {
            state.sleepUntil = 0; state.joinedListening = false; audio.pause(); emit('sleep-expired'); emit('listening');
            notify('Sleep timer finished. Music stopped on this device.');
        }
        emit('tick');
    }
    const clock = setInterval(tick, 250);
    audio.addEventListener('loadedmetadata', () => { synchronize(); emit('media-metadata'); });
    audio.addEventListener('canplay', () => { clearBuffering(); seekToRoom(); play(); });
    audio.addEventListener('seeked', () => { observedTime = audio.currentTime; clearBuffering(); play(); });
    audio.addEventListener('timeupdate', () => { if (!audio.paused && Math.abs(audio.currentTime - observedTime) > .05) clearBuffering(); observedTime = audio.currentTime; });
    audio.addEventListener('playing', () => { clearBuffering(); status(''); });
    audio.addEventListener('waiting', () => { if (readyToPlay()) delayBuffering('Buffering…'); });
    audio.addEventListener('stalled', () => { if (readyToPlay() && audio.readyState < 3 && !audio.seeking) delayBuffering('Loading the track…'); });
    audio.addEventListener('ended', () => {
        // Track transitions belong to the server timer. Client-ended events must not race it.
        status('Waiting for the next track…');
    });
    audio.addEventListener('error', () => {
        if (!source || !mediaAvailable || disposed) return;
        if (fallbackToAudio()) return;
        status(state.room?.track?.isVideo ? 'Video unavailable on this device. Tap Retry, or choose another track.' : 'This track is unavailable. Tap Retry.');
        if (retries++ < 2) {
            const currentGeneration = generation;
            retryTimer = setTimeout(() => {
                if (currentGeneration !== generation || !source || hls) return;
                audio.load(); play();
            }, 1800);
        }
    });
    audio.addEventListener('volumechange', () => { preferences.set('volume', audio.volume); preferences.set('music-muted', audio.muted); emit('volume'); });
    on('room', () => { pendingSeek = null; clearTimeout(pendingSeekTimer); synchronize(); }); on('clock', seekToRoom); on('listening', synchronize);
    on('request-error', data => { if (data.type === 'seek') { pendingSeek = null; clearTimeout(pendingSeekTimer); emit('progress', playbackPosition()); } });
    on('transport-lost', () => { audio.pause(); status('Reconnecting your player…'); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) synchronize(); });
    on('dispose', () => { disposed = true; clearInterval(clock); clearTimeout(pendingSeekTimer); destroySource(); audio.pause(); });
    window.addEventListener('pageshow', e => { if (e.persisted) synchronize(); });
    return {
        join,
        retry() { if (source) { failedVideoSource = ''; const url = source; source = ''; load(url); synchronize(); } },
        toggle() { if (!canControl() || !state.room?.track) return; if (!state.joinedListening) join(); send(state.room.playback.status === 'playing' ? 'pause' : 'resume'); },
        seek(seconds) {
            if (!canControl() || !state.room?.track || !Number.isFinite(seconds) || seconds < 0 || (state.room.track.duration > 0 && seconds > state.room.track.duration)) return;
            if (!send('seek', { positionSeconds: seconds })) return;
            pendingSeek = seconds; clearTimeout(pendingSeekTimer);
            pendingSeekTimer = setTimeout(() => { pendingSeek = null; emit('progress', playbackPosition()); }, 1500);
            emit('progress', seconds);
        },
        volume(value) { if (!Number.isFinite(value)) return; value = Math.max(0, Math.min(1, value)); audio.volume = value; audio.muted = value === 0; },
        mute() { audio.muted = !audio.muted; if (!audio.muted && audio.volume === 0) audio.volume = .7; },
        getVolume() { return { volume: audio.volume, muted: audio.muted }; }
    };
}
