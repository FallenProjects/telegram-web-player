import { state, allowedDuration, validPasscode, platform, telegram, hasSession, preferences, on, notify, haptic, send, connect, initializePlatform, requestWriteAccess, openInBrowser, searchAPI, musicAPI, toggleFullscreen, isFullscreen, canControl, canPlay, canManageSettings, formatTime, safeURL, recommendationSource, recommendationQuery } from './js/core.js';
import { createPlayback } from './js/playback.js';
import { createVoice } from './js/voice.js';
import { createChoiceScreens } from './js/choices.js';
import { createSessionScreen } from './js/session.js';
import { createAtmosphere, setTrackArtwork, fallbackArtwork, refreshFallbackArtwork } from './js/artwork.js';
import { createLyrics } from './js/lyrics.js';
import { element, icon, actionButton, empty, trackCount, normalizeSong, avatar, loadingState } from './js/ui.js';
import { createTrackRenderer } from './js/tracks.js';
import { createAppearance } from './js/appearance.js';
import { createActionDialog } from './js/dialog.js';

const ids = ['app','page-title','workspace','queue-mount','queue-rail','connection-dot','connection-label','connection-banner','connection-detail','listener-count','header-avatar','home-artwork','home-track-status','home-track-title','home-track-artist','home-requester','home-recommendations','home-recommendation-tracks','home-playlists-meta','home-listeners-meta','home-main-action','home-play-action','home-play-icon','home-play-label','home-queue-action','home-queue-count','mix-summary','recent-count','mix-button','mix-results','recent-tracks','library-recent-tracks','search-form','search-input','search-clear','search-summary','search-results','library-message','library-playlists','sidebar-playlists','playlist-detail','playlist-detail-title','playlist-detail-meta','playlist-tracks','account-name','account-username','account-id','account-message-state','account-message-allow','account-connection','profile-avatar','profile-name','profile-handle','profile-role','partner-password-status','partner-public-desc','partner-note','write-access-notice','settings-title','fullscreen-button','fullscreen-hint','repeat-select','autoplay-toggle','sleep-select','sleep-status','profile-room-id','profile-connection','room-admin-settings','chat-enabled-toggle','chat-cooldown','chat-cooldown-labels','chat-cooldown-value','group-chat-settings','chat-play-mode','chat-admin-mode','chat-cmd-delete','chat-autoplay','chat-auto-delete','chat-auto-delete-minutes','chat-language','chat-settings-status','chat-language-row','room-listeners','queue-empty','queue-now-group','queue-next-group','queue-count','queue-current','queue-tracks','player','player-artwork','player-title','player-artist','player-status','player-save-button','play-button','play-icon','player-view-button','player-seek','player-elapsed','player-remaining','player-volume','player-lyrics-shortcut','volume-button','volume-icon','listen-banner','listeners-panel','listeners-summary','listener-participants','chat-self-avatar','chat-panel','chat-unread','chat-state','chat-messages','chat-form','chat-input','chat-send','chat-composer-state','voice-panel','voice-header-label','voice-connection','voice-admin-controls','voice-settings-button','voice-settings','voice-noise-toggle','voice-join-policy','voice-settings-note','voice-participants','voice-join','voice-mic','voice-mic-icon','voice-mic-label','voice-speaker','voice-leave','voice-mini','voice-mini-mic','voice-mini-mic-icon','action-dialog','dialog-form','dialog-title','dialog-description','dialog-input-label','dialog-input','dialog-select-label','dialog-select','dialog-submit','session-notice','session-title','session-description','toast','music-audio','voice-audios'];
const dom = Object.fromEntries([...ids, 'home-recent', 'home-recent-tracks', 'home-discovery-shelves', 'home-trending', 'home-trending-tracks', ...['charts', 'languages', 'artists', 'albums', 'playlists', 'mixes'].flatMap(type => [`home-${type}`, `home-${type}-items`]), 'music-discovery-status', 'music-collection-title', 'music-collection-meta', 'music-collection-cover', 'music-collection-play', 'music-collection-tracks', 'artists-count', 'artists-list', 'artist-title', 'artist-cover', 'artist-subscribers', 'artist-description', 'artist-play', 'artist-songs-section', 'artist-songs', 'artist-albums-section', 'artist-albums', 'artist-singles-section', 'artist-singles', 'artist-status'].map(id => [id, document.getElementById(id)]));
for (const [id, element] of Object.entries(dom)) if (!element) throw new Error(`Missing application element: ${id}`);
const appearance = createAppearance({ telegram, native: platform.isTelegramWebApp, preferences, onSelect: manual => { if (manual) haptic('selection'); refreshFallbackArtwork(); atmosphere.refresh(); } });
on('dispose', () => appearance.dispose());
const playback = createPlayback(dom['music-audio']);
const videoElement = dom['music-audio'];
const videoStage = document.querySelector('.player-video-stage');
const videoControls = document.getElementById('player-video-controls');
const videoRequest = document.getElementById('player-video-request');
const videoFullscreen = document.getElementById('player-video-fullscreen');
let videoView = true, videoIdentity = '', videoAudioFallback = false;
function exitVideoFullscreen() {
    if (document.fullscreenElement === videoStage || document.fullscreenElement === videoElement) document.exitFullscreen?.().catch(() => {});
    if (videoElement.webkitDisplayingFullscreen) { try { videoElement.webkitExitFullscreen?.(); } catch { /* Already exiting. */ } }
}
function supportsVideoRequest(track) { return track?.platform === 'youtube' && Boolean(track.id || track.url); }
function renderVideo() {
    const track = state.room?.track;
    const identity = track ? `${track.id}:${track.isVideo}:${track.videoUrl}:${track.audioUrl}` : '';
    if (identity !== videoIdentity) { exitVideoFullscreen(); videoIdentity = identity; videoAudioFallback = false; }
    const isVideo = Boolean(track?.isVideo);
    const visible = isVideo && videoView && state.expandedPlayer;
    if (!visible) exitVideoFullscreen();
    dom.player.dataset.video = String(visible);
    videoStage.hidden = !visible;
    dom.player.querySelector('.player-artwork').hidden = visible;
    videoControls.hidden = !isVideo;
    const toggle = videoControls.querySelector('button');
    toggle.setAttribute('aria-pressed', String(videoView));
    toggle.setAttribute('aria-label', videoView ? 'Switch to audio view' : 'Switch to video view');
    toggle.title = videoView ? 'Audio view · keep listening without video' : 'Video view · watch on this device';
    for (const label of toggle.querySelectorAll('[data-video-view]')) label.classList.toggle('is-selected', (label.dataset.videoView === 'video') === videoView);
    videoRequest.hidden = !track || isVideo || !supportsVideoRequest(track);
    videoRequest.disabled = !canPlay() || track?.ready === false;
    videoRequest.textContent = canControl() ? 'Play video' : 'Queue video';
    videoRequest.title = canControl() ? 'Restart this track as video for the room' : 'Add a video version to the room queue';
    renderVideoStatus();
}
function renderVideoStatus() {
    const track = state.room?.track;
    const visible = dom.player.dataset.video === 'true';
    const audioOnly = videoAudioFallback || (videoElement.readyState >= 1 && !videoElement.videoWidth);
    text('player-video-note', visible ? audioOnly ? 'Video unavailable · Audio is still playing. Switch to Audio.' : track?.ready === false ? 'Preparing video…' : videoElement.readyState < 2 ? 'Loading video…' : '' : '');
    videoFullscreen.disabled = !visible || videoElement.readyState < 1 || audioOnly;
    videoFullscreen.hidden = !(videoStage.requestFullscreen || videoElement.webkitEnterFullscreen);
}
// Paused WebViews can coalesce readiness events during seek/source changes.
// The existing room-clock tick also reconciles the overlay against actual media state.
on('progress', renderVideoStatus);
async function fullscreenVideo() {
    if (videoFullscreen.disabled) return;
    if (document.fullscreenElement === videoStage) { await document.exitFullscreen(); return; }
    // Invoke fullscreen directly in the click gesture; Telegram fullscreen is app-only.
    try {
        if (videoStage.requestFullscreen) await videoStage.requestFullscreen();
        else if (videoElement.webkitEnterFullscreen) videoElement.webkitEnterFullscreen();
        else notify('Video fullscreen is unavailable on this device.', 'warning');
    } catch {
        try {
            if (!videoElement.webkitEnterFullscreen) throw new Error('Unavailable');
            videoElement.webkitEnterFullscreen();
        } catch { notify('Fullscreen couldn’t open. You can keep watching inline.', 'warning'); }
    }
}
function requestCurrentVideo() {
    const track = state.room?.track;
    if (!canPlay() || !track || track.isVideo || !supportsVideoRequest(track)) return;
    videoView = true;
    requestTrack({ ...track, isVideo: true }, canControl());
    if (!canControl()) notify('Video version added to the room queue.');
}
on('media-metadata', renderVideo);
on('video-fallback', () => { videoAudioFallback = true; renderVideo(); });
const videoRenderEvents = ['loadeddata', 'emptied', 'canplay', 'seeked', 'playing'];
for (const event of videoRenderEvents) videoElement.addEventListener(event, renderVideo);
on('dispose', () => {
    for (const event of videoRenderEvents) videoElement.removeEventListener(event, renderVideo);
});
document.addEventListener('fullscreenchange', () => {
    const active = document.fullscreenElement === videoStage;
    videoFullscreen.setAttribute('aria-label', active ? 'Exit fullscreen video' : 'Fullscreen video');
    videoFullscreen.setAttribute('aria-pressed', String(active));
});
const lyrics = createLyrics({ player: dom.player, stage: document.getElementById('lyrics-stage'), panel: document.getElementById('lyrics-panel'), status: document.getElementById('lyrics-status'), lines: document.getElementById('lyrics-lines'), headerTitle: document.getElementById('player-heading'), headerSubtitle: document.getElementById('player-lyrics-artist'), triggers: document.querySelectorAll('[data-action="open-lyrics"]'), seek: seconds => playback.seek(seconds), nativeBack: platform.supportsNativeBack });
document.getElementById('lyrics-back').addEventListener('click', () => lyrics.close());
function setPlayerChrome(color) {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = color;
    if (platform.isTelegramWebApp) {
        for (const method of ['setHeaderColor', 'setBackgroundColor', 'setBottomBarColor']) {
            try { telegram?.[method]?.(color); } catch { /* Older Telegram clients may not support color APIs. */ }
        }
    }
}
const atmosphere = createAtmosphere(document.getElementById('player-atmosphere'), document.getElementById('player-backdrop'), color => {
    dom['player'].style.setProperty('--player-palette', color);
    if (state.expandedPlayer) setPlayerChrome(color);
});
const trackActionsMenu = document.getElementById('track-actions-menu');
let trackMenuTrigger = null;
refreshFallbackArtwork();
const voice = createVoice(dom['voice-audios']);
const session = createSessionScreen({ startListening: () => { playback.join(); } });
const choices = createChoiceScreens(document.querySelectorAll('select'), { nativeBack: platform.supportsNativeBack, onOpen: updateBackButton, onClose: updateBackButton });
choices.connect('sleep-select', document.getElementById('player-sleep-button'));
const { renderTracks, refreshTracks, trackRegistry } = createTrackRenderer(dom);
const renderKeys = new Map();
function text(id, value) { const el = dom[id] || document.getElementById(id); if (el && el.textContent !== String(value)) el.textContent = value; }
function setIcon(id, name) { dom[id].setAttribute('href', `/static/assets/icons.svg?v=90#${name}`); }
function artwork(img, url) { setTrackArtwork(img, safeURL(url, fallbackArtwork)); }
function changed(key, value) { const next = JSON.stringify(value); if (renderKeys.get(key) === next) return false; renderKeys.set(key, next); return true; }
function renderBotProfile() {
    const profile = state.botProfile;
    if (!profile || typeof profile !== 'object') return;
    const name = 'Sylphira Music';
    const username = typeof profile.username === 'string' && /^[a-zA-Z0-9_]{5,32}$/.test(profile.username) ? profile.username : '';
    const count = Number(profile.monthlyActiveUsers);
    for (const node of document.querySelectorAll('[data-bot-name]')) { node.textContent = name; node.title = name; }
    for (const node of document.querySelectorAll('[data-bot-active]')) {
        node.hidden = !Number.isSafeInteger(count) || count <= 0;
        node.textContent = node.hidden ? '' : `${new Intl.NumberFormat().format(count)} monthly users`;
    }
    for (const link of document.querySelectorAll('[data-bot-link]')) {
        link.hidden = !username; link.textContent = username ? `@${username}` : '';
        if (username) link.href = `https://t.me/${username}`; else link.removeAttribute('href');
    }
    const photo = safeURL(profile.photoUrl);
    for (const container of document.querySelectorAll('[data-bot-photo]')) {
        const fallback = container.previousElementSibling;
        if (container.dataset.source !== photo) {
            container.dataset.source = photo; container.dataset.failed = '';
            container.replaceChildren();
            if (photo) {
                const image = element('img', { src: photo, alt: '' });
                image.onerror = () => { container.dataset.failed = 'true'; container.hidden = true; fallback.removeAttribute('hidden'); };
                container.append(image);
            }
        }
        container.hidden = !photo || container.dataset.failed === 'true';
        fallback.toggleAttribute('hidden', !container.hidden);
    }
}
on('bot-profile', () => { renderBotProfile(); renderPartnerInvite(); });
function participant(user, { voiceParticipant = false } = {}) {
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Listener';
    const image = element('div', { class: 'avatar' }); avatar(image, user);
    let description = user.isAdmin ? 'Room admin' : 'Listening';
    if (voiceParticipant) description = user.allowedToSpeak === false ? (user.isAdminMuted ? 'Muted by admin' : 'Listening only') : user.isSelfMuted ? 'Muted' : user.isSpeaking ? 'Speaking' : 'Listening';
    const row = element('div', { class: `participant${user.isSpeaking ? ' is-speaking' : ''}`, 'data-user': user.userId }, [image, element('div', {}, [element('strong', { text: `${name}${user.userId === state.permissions.userId ? ' · You' : ''}` }), element('p', { text: description })])]);
    if (voiceParticipant && state.permissions.isAdmin && user.userId !== state.permissions.userId) row.append(actionButton('admin-mute', user.isAdminMuted ? 'Remove admin mute' : 'Mute participant', user.isAdminMuted ? 'mic' : 'mic-off', { 'data-user': user.userId, 'data-muted': !user.isAdminMuted }));
    return row;
}

const wideLayout = matchMedia('(min-width: 1100px)');
const viewTitles = new Map([['home', 'Sylphira Music'], ['search', 'Search'], ['queue', 'Queue'], ['library', 'Library'], ['playlist', 'Playlist'], ['music-collection', 'Collection'], ['artists', 'Artists'], ['artist', 'Artist'], ['profile', 'Settings'], ['settings', 'Settings'], ['mix', 'Similar tracks'], ['history', 'Recently played']]);
const settingsTitles = new Map([['account', 'Account'], ['playback', 'Playback'], ['appearance', 'Appearance'], ['room', 'Room settings'], ['partner', 'Partner access']]);
let settingsSection = 'playback';
function openSettings(section) {
    if (!settingsTitles.has(section)) return;
    settingsSection = section;
    text('settings-title', settingsTitles.get(section));
    for (const group of document.querySelectorAll('[data-settings-section]')) group.hidden = group.dataset.settingsSection !== section;
    if (section === 'room' && state.connection === 'connected') send('get_chat_settings');
    navigate('settings');
}
let expandedFocus = null;
let chatFocus = null;
let voiceFocus = null;
let listenersFocus = null;
function arrangeQueue() {
    if (wideLayout.matches) {
        dom['app'].insertBefore(dom['queue-rail'], dom['player']);
        if (state.view === 'queue') navigate('home');
    } else dom['queue-mount'].append(dom['queue-rail']);
}
function updateHomeDock() {
    const docked = document.body.classList.contains('home-scrolled');
    const threshold = docked ? 72 : 160;
    const next = state.view === 'home' && dom.workspace.scrollTop > threshold && Boolean(state.room?.track);
    if (docked === next) return;
    const first = dom.player.getBoundingClientRect();
    dom.player.getAnimations?.().forEach(animation => animation.cancel());
    document.body.classList.toggle('home-scrolled', next);
    const last = dom.player.getBoundingClientRect();
    if (!first.width || !last.width || state.expandedPlayer || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dx = first.left + first.width / 2 - last.left - last.width / 2;
    const dy = first.top + first.height / 2 - last.top - last.height / 2;
    dom.player.animate?.([{ transform: `translate(${dx}px, ${dy}px) scale(${first.width / last.width}, ${first.height / last.height})` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
}
dom.workspace.addEventListener('scroll', updateHomeDock, { passive: true });
function navigate(view, { focus = true } = {}) {
    const title = view === 'settings' ? settingsTitles.get(settingsSection) : viewTitles.get(view);
    if (!title) return;
    choices.close(); if (trackActionsMenu.open) trackActionsMenu.close(); closeListeners(); closeChat(false); closeVoice(false); collapsePlayer();
    if (view === 'queue' && wideLayout.matches) { dom['queue-rail'].focus(); return; }
    state.view = view; renderPageTitle();
    document.body.dataset.view = view;
    for (const section of document.querySelectorAll('.workspace-view')) section.hidden = section.id !== `${view}-view`;
    const selectedView = ['mix', 'history', 'music-collection', 'artists', 'artist'].includes(view) ? 'home' : view === 'settings' ? 'profile' : view === 'playlist' ? 'library' : view;
    for (const button of document.querySelectorAll('.primary-nav [data-nav], .mobile-nav [data-nav], .sidebar-bottom [data-nav]')) {
        if (button.dataset.nav === selectedView) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
    dom['workspace'].scrollTop = 0;
    updateHomeDock();
    if (focus) dom['workspace'].focus({ preventScroll: true });
    if (view === 'search') dom['search-input'].focus({ preventScroll: true });
    if (view === 'library' && state.libraryStatus === 'idle') loadLibrary();
    ensureMix();
    ensureMusicShelves();
    updateBackButton();
}
function renderPageTitle() {
    if (state.view === 'home') {
        const name = document.getElementById('home-title')?.textContent;
        let title = 'Sylphira Music';
        if (document.documentElement.classList.contains('telegram-title-slot')) title = name || 'Home';
        else if (name && name !== 'Home') title = `Sylphira Music · ${name}`;
        text('page-title', title);
        return;
    }
    const title = state.view === 'settings' ? settingsTitles.get(settingsSection) : state.view === 'playlist' ? selectedPlaylist()?.name : viewTitles.get(state.view);
    text('page-title', title || 'Sylphira Music');
}
function updateBackButton() {
    document.body.classList.toggle('conversation-open', state.chat.open || state.voice.open);
    for (const panel of ['chat', 'voice']) for (const button of document.querySelectorAll(`[data-action="open-${panel}"]`)) button.setAttribute('aria-expanded', String(state[panel].open));
    document.getElementById('workspace-back').hidden = platform.supportsNativeBack || !['settings', 'mix', 'history', 'playlist', 'music-collection', 'artists', 'artist'].includes(state.view);
    for (const button of document.querySelectorAll('.browser-back:not(.lyrics-back), .panel-back')) button.hidden = platform.supportsNativeBack;
    if (!platform.supportsNativeBack) return;
    if (choices.isOpen() || dom['action-dialog'].open || state.expandedPlayer || state.view !== 'home' || state.chat.open || state.voice.open || !dom['listeners-panel'].hidden) telegram.BackButton?.show(); else telegram.BackButton?.hide();
}
function expandPlayer(trigger) {
    if (state.expandedPlayer) return;
    choices.close(); closeListeners();
    expandedFocus = trigger instanceof HTMLElement ? trigger : document.activeElement; state.expandedPlayer = true; dom['player'].classList.add('is-expanded');
    for (const node of document.querySelectorAll('.topbar,.sidebar,#workspace,#queue-rail,.mobile-nav')) node.inert = true;
    dom['player'].setAttribute('tabindex', '-1'); dom['player'].focus(); renderPlayerView(); renderListening(); updateBackButton();
}
function collapsePlayer() {
    if (!state.expandedPlayer) return;
    choices.close();
    state.expandedPlayer = false; dom['player'].classList.remove('is-expanded'); dom['player'].removeAttribute('tabindex');
    for (const node of document.querySelectorAll('.topbar,.sidebar,#workspace,#queue-rail,.mobile-nav')) node.inert = false;
    setPlayerChrome(getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim());
    if (expandedFocus?.isConnected) expandedFocus.focus({ preventScroll: true }); renderPlayerView(); renderListening(); updateBackButton();
}
function renderPlayerView() {
    lyrics.viewChanged(); renderVideo();
    const expanded = state.expandedPlayer;
    atmosphere.setExpanded(expanded);
    dom['player-seek'].tabIndex = !expanded && matchMedia('(max-width: 699px)').matches ? -1 : 0;
}
function openListeners() {
    if (!dom['listeners-panel'].hidden) return;
    closeChat(false); closeVoice(false);
    listenersFocus = document.activeElement; dom['listeners-panel'].hidden = false;
    document.body.classList.add('listeners-open');
    updateBackButton(); dom['listeners-panel'].focus({ preventScroll: true });
}
function closeListeners() {
    if (dom['listeners-panel'].hidden) return;
    dom['listeners-panel'].hidden = true; document.body.classList.remove('listeners-open');
    if (listenersFocus?.isConnected) listenersFocus.focus({ preventScroll: true });
    updateBackButton();
}
function openChat() { closeListeners(); closeVoice(false); chatFocus = document.activeElement; state.chat.open = true; state.chat.unread = 0; dom['chat-panel'].hidden = false; renderChatHistory(); renderChatStatus(); renderVoiceLocal(); dom['chat-input'].focus(); updateBackButton(); }
function closeChat(restoreFocus = true) { if (!state.chat.open) return; state.chat.open = false; dom['chat-panel'].hidden = true; renderVoiceLocal(); if (restoreFocus) chatFocus?.focus({ preventScroll: true }); updateBackButton(); }
function openVoice() { closeListeners(); closeChat(false); voiceFocus = document.activeElement; state.voice.open = true; dom['voice-panel'].hidden = false; dom['voice-panel'].querySelector('button:not([hidden])')?.focus(); renderVoiceLocal(); updateBackButton(); }
function closeVoice(restoreFocus = true) { if (!state.voice.open) return; state.voice.open = false; dom['voice-panel'].hidden = true; renderVoiceLocal(); if (restoreFocus) voiceFocus?.focus({ preventScroll: true }); updateBackButton(); }
wideLayout.addEventListener('change', arrangeQueue);
matchMedia('(max-width: 699px)').addEventListener('change', renderPlayerView);
on('back', () => {
    if (!dom['session-notice'].hidden) return;
    if (choices.close(true)) return;
    if (dom['action-dialog'].open) dom['action-dialog'].close();
    else if (lyrics.isOpen()) lyrics.close();
    else if (!dom['listeners-panel'].hidden) closeListeners(); else if (state.voice.open) closeVoice(); else if (state.chat.open) closeChat(); else if (state.expandedPlayer) collapsePlayer(); else navigate(backView());
});

function renderConnection() {
    const labels = { idle: 'Offline', connecting: 'Connecting', connected: 'Connected', reconnecting: 'Reconnecting', closed: 'Disconnected' };
    const label = labels[state.connection]; text('connection-label', label); text('account-connection', label); text('profile-connection', label);
    dom['connection-dot'].classList.toggle('connected', state.connection === 'connected');
    dom['connection-banner'].hidden = state.connection === 'connected' || !hasSession;
    text('connection-detail', 'Connection lost. Your music will sync again when you reconnect.');
    renderPermissions(); renderChatStatus(); renderVoiceLocal(); ensureMix(); ensureMusicShelves();
}
const slowModePresets = [0, 2, 4, 7, 9, 15, 30, 60];
let slowModeSteps = [...slowModePresets];
function slowModeLabel(seconds) {
    return !seconds ? 'Off' : `${seconds}s`;
}
function previewSlowMode() {
    const seconds = slowModeSteps[Number(dom['chat-cooldown'].value)];
    text('chat-cooldown-value', slowModeLabel(seconds));
    const description = !seconds ? 'Off' : seconds >= 60 && seconds % 60 === 0 ? `${seconds / 60} ${seconds === 60 ? 'minute' : 'minutes'}` : `${seconds} seconds`;
    dom['chat-cooldown'].setAttribute('aria-valuetext', description);
    for (const [index, label] of [...dom['chat-cooldown-labels'].children].entries()) label.classList.toggle('is-selected', index === Number(dom['chat-cooldown'].value));
}
function renderSlowMode(seconds) {
    seconds = Math.max(0, Math.min(60, seconds));
    const steps = slowModePresets.includes(seconds) ? slowModePresets : [...slowModePresets, seconds].sort((a, b) => a - b);
    if (dom['chat-cooldown-labels'].children.length !== steps.length || steps.some((value, index) => value !== slowModeSteps[index])) {
        dom['chat-cooldown-labels'].replaceChildren(...steps.map((value, index) => {
            const label = element('span', { text: slowModeLabel(value) });
            label.style.left = `${index / (steps.length - 1) * 100}%`; return label;
        }));
    }
    slowModeSteps = steps;
    dom['chat-cooldown'].max = String(steps.length - 1); dom['chat-cooldown'].value = String(steps.indexOf(seconds));
    previewSlowMode();
}
let chatSettingsRequest = null;
let autoplayRequest = null;
function toggleAutoplay() {
    if (!canManageSettings() || !state.permissions.allowsWriteToPM || !state.room?.track || autoplayRequest) return;
    autoplayRequest = send('autoplay'); renderPermissions();
}
function renderChatSettings() {
    const room = state.room, settings = room?.chatSettings, group = Number(state.roomId) < 0;
    dom['group-chat-settings'].hidden = !group; dom['chat-language-row'].hidden = !group;
    const editable = canManageSettings() && (!group || Boolean(settings));
    const values = { chatEnabled: Boolean(room?.chatEnabled), chatCooldown: room?.chatCooldown || 0,
        restrictedPlay: Boolean(settings?.restrictedPlay), adminMode: settings?.adminMode || 'everyone',
        cmdDelete: Boolean(settings?.cmdDelete), autoplay: Boolean(room?.autoplay), autoDelete: Boolean(settings?.autoDelete),
        autoDeleteMinutes: settings?.autoDeleteMinutes || 2 };
    const adminLabel = group ? 'Admins and authorized users' : 'Only me';
    const adminDisplay = group ? 'Admins' : 'Only me';
    const playOpt = dom['chat-play-mode']?.querySelector('option[value="admins"]');
    if (playOpt) { playOpt.textContent = adminLabel; playOpt.dataset.display = adminDisplay; }
    const adminOpt = dom['chat-admin-mode']?.querySelector('option[value="admins"]');
    if (adminOpt) { adminOpt.textContent = adminLabel; adminOpt.dataset.display = adminDisplay; }
    if (dom['chat-play-mode']) {
        dom['chat-play-mode'].dataset.choiceDescription = group
            ? 'Admins and authorized users can always play music.'
            : 'The room owner can always play music.';
    }
    if (dom['chat-admin-mode']) {
        dom['chat-admin-mode'].dataset.choiceDescription = group
            ? 'Admins and authorized users can always control music.'
            : 'The room owner can always control music.';
    }
    const playbackNote = document.getElementById('chat-playback-note');
    if (playbackNote) {
        playbackNote.textContent = group
            ? 'Admins and authorized users can always play and control music. Autoplay continues with recommended tracks.'
            : 'The room owner can always play and control music. Autoplay continues with recommended tracks.';
    }
    for (const [id, [field]] of chatSettingControls) {
        const node = dom[id];
        node.disabled = Boolean(chatSettingsRequest) || !editable || (field === 'autoplay' && (!room?.track || !state.permissions.allowsWriteToPM));
        if (chatSettingsRequest) continue;
        const value = values[field];
        if (field === 'chatCooldown') { renderSlowMode(value); continue; }
        if (node.type === 'checkbox') node.checked = value;
        else node.value = field === 'restrictedPlay' ? value ? 'admins' : 'everyone' : String(value);
    }
    dom['chat-cooldown'].closest('.slow-mode-control').setAttribute('aria-disabled', String(dom['chat-cooldown'].disabled));
    const status = chatSettingsRequest ? 'Saving…' : group && !settings ? 'Settings are unavailable. Reopen Room settings to try again.' : '';
    text('chat-settings-status', status); dom['chat-settings-status'].hidden = !status;
    text('chat-language', settings?.language && settings.language !== 'en' ? settings.language : 'English');
    choices.refresh();
}
function renderPermissions() {
    const permissions = state.permissions;
    renderPartnerInvite();
    text('profile-role', permissions.isAdmin ? 'Room admin' : permissions.isAuth ? 'Authorized user' : 'Listener');
    for (const node of document.querySelectorAll('[data-permission]')) node.disabled = node.dataset.permission === 'settings' ? !canManageSettings() : node.dataset.permission === 'control' ? !canControl() : !canPlay();
    for (const node of dom['player'].querySelectorAll('[data-permission]')) node.disabled = !(node.dataset.permission === 'settings' ? canManageSettings() : node.dataset.permission === 'play' ? canPlay() : canControl()) || !state.room?.track;
    dom['room-admin-settings'].hidden = !permissions.isAdmin;
    dom['voice-admin-controls'].hidden = !permissions.isAdmin;
    dom['account-message-state'].hidden = !permissions.allowsWriteToPM;
    dom['account-message-allow'].hidden = permissions.allowsWriteToPM;
    document.querySelector('[data-action="stop-room"]').disabled = !canControl() || !state.room?.track;
    document.querySelector('[data-action="clear-queue"]').disabled = !canControl() || !state.room?.queue?.length;
    dom['autoplay-toggle'].disabled = !canManageSettings() || !state.permissions.allowsWriteToPM || !state.room?.track || Boolean(autoplayRequest);
    dom['repeat-select'].disabled = !canManageSettings() || !state.permissions.allowsWriteToPM || !state.room?.track;
    dom['home-play-action'].disabled = !canControl() || !state.room?.track || state.room.track.ready === false;
    dom['music-collection-play'].disabled = !canControl() || !musicCollectionTracks.length;
    dom['artist-play'].disabled = !canControl() || !artistSongs.length;
    renderChatSettings(); renderVideo();
    renderQueue(); renderSearch(); renderMix(); renderHistory(); renderPlaylistDetail(); renderVoiceState(); renderChatStatus(); choices.refresh();
    if (!dom['home-trending'].hidden) refreshTracks('home-trending-tracks');
}
function renderRoom() {
    const room = state.room;
    if (!room) return;
    const track = room.track;
    if (!track && state.expandedPlayer) collapsePlayer();
    document.body.dataset.playback = track ? 'active' : 'idle';
    updateHomeDock();
    document.querySelector('.player-title-button').dataset.action = document.querySelector('.player-artwork').dataset.action = track ? 'expand-player' : 'find-music';
    document.querySelector('.player-artwork').setAttribute('aria-label', track ? 'Expand player' : 'Find music');
    text('listener-count', `${room.listeners?.length || 0} listening`);
    text('home-listeners-meta', room.listeners?.length ? `${room.listeners.length} listening` : "See who's listening");
    text('profile-room-id', room.roomId);
    const nowFeature = dom['home-track-title'].closest('.now-feature');
    nowFeature.classList.toggle('is-empty', !track);
    const isPlaying = Boolean(track && track.ready !== false && room.playback.status === 'playing');
    nowFeature.dataset.playback = !track ? 'idle' : isPlaying ? 'playing' : 'paused';
    dom['home-track-status'].hidden = !track; dom['home-requester'].hidden = !track;
    dom['home-track-status'].parentElement.hidden = !track;
    text('home-track-status', track ? track.ready === false ? 'Preparing…' : isPlaying ? 'Playing' : 'Paused' : '');
    text('home-track-title', track?.title || 'What’s your next play?');
    text('home-track-artist', track?.artist || (track ? 'Music' : 'Find a song to start listening.'));
    text('home-requester', track ? `by ${track.user || 'a listener'}` : '');
    dom['home-requester'].title = track ? `Requested by ${track.user || 'a listener'}` : '';
    artwork(dom['home-artwork'], track?.thumbnail); artwork(dom['player-artwork'], track?.thumbnail);
    atmosphere.setArtwork(safeURL(track?.thumbnail, fallbackArtwork));
    text('player-title', track?.title || 'Pick a song'); text('player-artist', track?.artist || (track ? '' : 'Tap to explore'));
    dom['home-artwork'].parentElement.disabled = !track;
    const main = dom['home-main-action'];
    main.hidden = Boolean(track);
    dom['home-play-action'].hidden = !track;
    dom['home-play-action'].disabled = !track || track.ready === false || !canControl();
    dom['home-queue-action'].hidden = !track;
    const upcomingCount = room.queue?.length || 0;
    text('home-queue-count', upcomingCount);
    dom['home-queue-count'].hidden = !upcomingCount;
    setIcon('home-play-icon', isPlaying ? 'pause' : 'play');
    text('home-play-label', isPlaying ? 'Pause' : 'Resume');
    dom['home-play-action'].setAttribute('aria-label', isPlaying ? 'Pause room playback' : 'Play room playback');
    setIcon('play-icon', isPlaying ? 'pause' : 'play'); dom['play-button'].setAttribute('aria-label', isPlaying ? 'Pause room playback' : 'Play room playback');
    dom['player-seek'].max = track?.duration || 0;
    dom['player-save-button'].disabled = !track;
    document.getElementById('player-share-button').disabled = !track?.url;
    renderProgress(Number(dom['player-seek'].value));
    // Preserve valid non-preset values received from Telegram controls.
    const loop = String(room.loop || 0);
    if (![...dom['repeat-select'].options].some(o => o.value === loop)) dom['repeat-select'].append(element('option', { value: loop, text: `${loop} times` }));
    dom['repeat-select'].value = loop; dom['autoplay-toggle'].checked = room.autoplay;
    renderChatSettings();
    if (changed('listeners', room.listeners)) {
        for (const id of ['room-listeners', 'listener-participants']) dom[id].replaceChildren(...(room.listeners?.length ? room.listeners.map(user => {
            const row = participant(user);
            if (id === 'listener-participants') row.setAttribute('role', 'listitem');
            return row;
        }) : [empty('No listeners yet', '', 'user', true)]));
        const count = room.listeners?.length || 0;
        dom['listener-participants'].setAttribute('role', count ? 'list' : 'group');
        text('listeners-summary', `${count} ${count === 1 ? 'listener' : 'listeners'}`);
    }
    renderPermissions(); renderListening(); renderPlayerStatus();
    if (state.view === 'music-collection') refreshTracks('music-collection-tracks');
    if (state.view === 'artist') refreshTracks('artist-songs');
    if (state.view === 'mix' && hasPlannedUpNext(room)) navigate('home');
    ensureMix();
    ensureMusicShelves();
}
function renderQueue() {
    const room = state.room;
    const queue = room?.queue || [];
    const isEmpty = Boolean(room && !room.track && !queue.length);
    dom['queue-empty'].hidden = !isEmpty;
    dom['queue-rail'].classList.toggle('is-empty', isEmpty);
    dom['queue-now-group'].hidden = Boolean(room && !room.track);
    dom['queue-next-group'].hidden = !room || isEmpty;
    dom['queue-count'].hidden = !queue.length;
    text('queue-count', queue.length);
    document.querySelector('[data-action="clear-queue"]').hidden = !queue.length;
    if (!room) { dom['queue-current'].replaceChildren(loadingState('Loading queue', 1)); return; }
    if (room.track) renderTracks('queue-current', [room.track], { current: true });
    if (queue.length) renderTracks('queue-tracks', queue, { upNext: true });
    else dom['queue-tracks'].replaceChildren(empty('Add a song to keep the music going.', '', 'queue', true));
}

let seeking = false;
function renderProgress(position) {
    if (seeking) return;
    const duration = Number(dom['player-seek'].max);
    const elapsed = Math.max(0, Math.min(Number(position) || 0, duration));
    const percent = duration > 0 ? elapsed / duration * 100 : 0;
    dom['player-seek'].value = elapsed;
    text('player-elapsed', formatTime(elapsed));
    text('player-remaining', `-${formatTime(Math.max(0, duration - elapsed))}`);
    dom['player-seek'].style.setProperty('--fill', `${percent}%`);
    dom['player'].style.setProperty('--playback-progress', String(percent));
    dom['player-seek'].setAttribute('aria-valuetext', `${formatTime(elapsed)} elapsed, ${formatTime(Math.max(0, duration - elapsed))} remaining`);
}
function renderListening() { dom['listen-banner'].hidden = !hasSession || state.joinedListening || state.stopped || state.expandedPlayer; }
function renderPlayerStatus() {
    const value = state.audioStatus === 'Paused' ? '' : state.audioStatus;
    const buffering = Boolean(state.room?.track && (state.room.track.ready === false || ['Buffering…', 'Loading the track…'].includes(value)));
    dom['player'].dataset.buffering = String(buffering);
    const isPlaying = Boolean(state.room?.track && state.room.track.ready !== false && state.room.playback.status === 'playing');
    dom['player'].dataset.playback = !state.room?.track ? 'idle' : isPlaying ? 'playing' : 'paused';
    dom['play-button'].setAttribute('aria-busy', String(buffering));
    dom['player'].dataset.notice = String(Boolean(value && !state.audioBlocked));
    if (value.includes('Retry')) dom['player-status'].replaceChildren(element('button', { class: 'text-button', text: 'Can’t play · Retry', 'aria-label': value, 'data-action': 'retry-audio' }));
    else text('player-status', value);
}
function renderVolume() { const { volume, muted } = playback.getVolume(); dom['player-volume'].value = volume; dom['player-volume'].style.setProperty('--fill', `${volume * 100}%`); setIcon('volume-icon', muted ? 'muted' : 'volume'); dom['volume-button'].setAttribute('aria-pressed', String(muted)); dom['volume-button'].setAttribute('aria-label', muted ? 'Unmute music' : 'Mute music'); }
function renderHistory() {
    text('recent-count', trackCount(state.history.length));
    for (const button of document.querySelectorAll('[data-action="clear-history"]')) button.hidden = !state.history.length;
    dom['home-recent'].hidden = !state.history.length;
    document.getElementById('library-recent-section').hidden = !state.history.length;
    dom['home-recent'].querySelector('[data-nav="history"]').hidden = state.history.length <= 3;
    if (state.history.length) renderTracks('home-recent-tracks', state.history.slice(0, 3), { history: true });
    else if (dom['home-recent-tracks'].childNodes.length) dom['home-recent-tracks'].replaceChildren();
    for (const id of ['recent-tracks', 'library-recent-tracks']) {
        if (state.history.length) renderTracks(id, state.history, { history: true });
        else if (dom[id].querySelector('.track-row') || changed(id, ['empty'])) dom[id].replaceChildren(empty('No recent plays', 'Tracks you listen to will appear here.', 'clock'));
    }
    ensureMusicShelves();
}

const musicCollections = new Map();
const musicShelvesTTL = 10 * 60 * 1000;
const musicShelvesKey = `music-shelves:${state.roomId}`;
const savedMusicShelves = preferences.get(musicShelvesKey);
let musicShelves = { status: savedMusicShelves ? 'ready' : 'idle', loadedAt: 0, usedHistory: false, playlistTitle: '', opened: [], home: [], trending: [], charts: [], languages: [], artists: [], albums: [], playlists: [], mixes: [], ...savedMusicShelves };
if (!Array.isArray(musicShelves.artists) || musicShelves.artists.some(artist => !artist.id)) { musicShelves.artists = []; musicShelves.loadedAt = 0; }
let musicShelvesAbort = null, musicCollectionAbort = null, musicCollectionTracks = [];
let artistAbort = null, artistSongs = [], activeArtist = null, collectionReturn = 'home';
function backView() { return state.view === 'settings' ? 'profile' : state.view === 'playlist' ? 'library' : state.view === 'music-collection' ? collectionReturn : state.view === 'artist' ? 'artists' : 'home'; }
function saveMusicShelves() { preferences.set(musicShelvesKey, musicShelves); }
function chartRegion() {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const zones = {
        IN: 'Asia/Kolkata Asia/Calcutta', US: 'America/New_York America/Chicago America/Denver America/Los_Angeles America/Phoenix America/Anchorage Pacific/Honolulu',
        GB: 'Europe/London', CA: 'America/Toronto America/Vancouver America/Edmonton', AU: 'Australia/Sydney Australia/Melbourne Australia/Brisbane Australia/Perth',
        DE: 'Europe/Berlin', FR: 'Europe/Paris', ES: 'Europe/Madrid', IT: 'Europe/Rome', NL: 'Europe/Amsterdam',
        JP: 'Asia/Tokyo', KR: 'Asia/Seoul', SG: 'Asia/Singapore', PH: 'Asia/Manila', ID: 'Asia/Jakarta',
        TH: 'Asia/Bangkok', VN: 'Asia/Ho_Chi_Minh Asia/Saigon', PK: 'Asia/Karachi', BD: 'Asia/Dhaka',
        AE: 'Asia/Dubai', SA: 'Asia/Riyadh', TR: 'Europe/Istanbul', BR: 'America/Sao_Paulo', MX: 'America/Mexico_City',
        ZA: 'Africa/Johannesburg', NG: 'Africa/Lagos', EG: 'Africa/Cairo', NZ: 'Pacific/Auckland'
    };
    return Object.keys(zones).find(country => zones[country].split(' ').includes(zone)) || navigator.language.match(/-([A-Za-z]{2})\b/)?.[1]?.toUpperCase() || 'ZZ';
}
function mergeMusicItems(type, fresh) {
    const items = [...(Array.isArray(fresh) ? fresh : []), ...musicShelves[type]].filter(item => item?.id && item.title);
    const pinned = new Set(musicShelves.opened);
    const seen = new Set();
    return [...items.filter(item => pinned.has(item.id)), ...items].filter(item => {
        const key = type === 'albums' ? item.artist?.toLowerCase() || item.id : item.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }).slice(0, 24);
}
function artistButton(artist, full) {
    const image = element('img', { alt: '', loading: 'lazy', width: full ? '52' : '82', height: full ? '52' : '82' });
    artwork(image, artist.thumbnail);
    const details = full ? element('span', {}, [element('strong', { text: artist.name }), element('small', { text: artist.subscribers || 'Artist' })]) : element('strong', { text: artist.name });
    return element('button', { class: full ? 'artist-list-item' : 'music-shelf-card artist-card', type: 'button', 'data-action': 'open-music-artist', 'data-artist': artist.id, 'aria-label': `Open ${artist.name}` }, [image, details]);
}
function artistCollections(type, items) {
    const container = dom[`artist-${type}`];
    dom[`artist-${type}-section`].hidden = !items.length;
    container.replaceChildren(...items.map(item => {
        musicCollections.set(item.id, item);
        const image = element('img', { alt: '', loading: 'lazy', width: '160', height: '160' });
        artwork(image, item.thumbnail);
        return element('button', { class: 'music-shelf-card', type: 'button', 'data-action': 'open-music-collection', 'data-collection': item.id }, [image, element('strong', { text: item.title }), element('span', { text: type === 'albums' ? 'Album' : 'Single' })]);
    }));
}
function collectionCard(item) {
    musicCollections.set(item.id, item);
    const image = element('img', { alt: '', loading: 'lazy', width: '160', height: '160' });
    artwork(image, item.thumbnail);
    return element('button', { class: 'music-shelf-card', type: 'button', 'data-action': 'open-music-collection', 'data-collection': item.id, 'aria-label': `Open ${item.title}` }, [image, element('strong', { text: item.title }), element('span', { text: item.artist || (item.kind === 'album' ? 'Album' : item.kind === 'mix' ? 'Mix' : 'Playlist') })]);
}
function discoveryShelf(shelf, index) {
    const heading = element('h2', { id: `home-discovery-title-${index}`, text: shelf.title });
    const copy = element('div');
    if (shelf.subtitle) copy.append(element('p', { class: 'shelf-subtitle', text: shelf.subtitle }));
    copy.append(heading);
    return element('section', { class: 'music-section music-shelf home-discovery-shelf', 'aria-labelledby': heading.id }, [
        element('div', { class: 'section-heading' }, [copy]),
        element('div', { class: 'music-shelf-list' }, shelf.items.map(collectionCard))
    ]);
}
function renderMusicShelves() {
    musicCollections.clear();
    dom['home-discovery-shelves'].replaceChildren(...(musicShelves.home || []).map(discoveryShelf));
    const trending = (musicShelves.trending || []).map(song => ({ id: song.id, title: song.title, artist: song.channel, thumbnail: song.thumbnail, duration: song.duration, platform: song.platform, url: song.url }));
    dom['home-trending'].hidden = !trending.length;
    text('home-trending-title', musicShelves.trendingTitle || 'Trending songs');
    if (trending.length) renderTracks('home-trending-tracks', trending);
    text('home-playlists-title', musicShelves.playlistTitle || 'Playlists for you');
    const region = musicShelves.region || chartRegion();
    text('home-charts-region', region === 'ZZ' ? 'Global' : Intl.DisplayNames ? new Intl.DisplayNames([navigator.language], { type: 'region' }).of(region) : region);
    for (const type of ['charts', 'languages', 'albums', 'playlists', 'mixes']) {
        const items = musicShelves[type] || [];
        dom[`home-${type}`].hidden = !items.length;
        dom[`home-${type}-items`].replaceChildren(...items.map(collectionCard));
    }
    const artists = musicShelves.artists || [];
    dom['home-artists'].hidden = !artists.length;
    dom['home-artists-items'].replaceChildren(...artists.slice(0, 10).map(artist => artistButton(artist, false)));
    text('artists-count', `${artists.length} artists`);
    dom['artists-list'].replaceChildren(...artists.map(artist => artistButton(artist, true)));
    if (activeArtist) for (const item of [...activeArtist.albums, ...activeArtist.singles]) musicCollections.set(item.id, item);
    const status = dom['music-discovery-status'];
    status.hidden = !['loading', 'error'].includes(musicShelves.status);
    if (musicShelves.status === 'error') status.replaceChildren('Couldn’t load music discovery. ', element('button', { class: 'text-button', type: 'button', text: 'Try again', 'data-action': 'retry-music-discovery' }));
    else status.textContent = musicShelves.status === 'loading' ? 'Loading music…' : '';
}
async function openMusicArtist(id) {
    const artist = musicShelves.artists.find(item => item.id === id);
    if (!artist) return;
    artistAbort?.abort();
    artistSongs = []; activeArtist = null;
    viewTitles.set('artist', artist.name);
    text('artist-title', artist.name);
    text('artist-subscribers', artist.subscribers || 'Artist');
    text('artist-description', '');
    text('artist-status', 'Loading artist…');
    artwork(dom['artist-cover'], artist.thumbnail);
    dom['artist-play'].disabled = true;
    dom['artist-songs-section'].hidden = true;
    dom['artist-albums-section'].hidden = true;
    dom['artist-singles-section'].hidden = true;
    navigate('artist');
    const controller = artistAbort = new AbortController();
    try {
        const data = await musicAPI(`artist?id=${encodeURIComponent(id)}`, { signal: controller.signal });
        if (controller !== artistAbort) return;
        activeArtist = { albums: data.albums || [], singles: data.singles || [] };
        artistSongs = (data.songs || []).filter(allowedDuration).map(song => ({ ...song, thumbnail: song.thumbnail || artist.thumbnail }));
        text('artist-title', data.artist?.name || artist.name);
        viewTitles.set('artist', data.artist?.name || artist.name); renderPageTitle();
        text('artist-subscribers', data.artist?.subscribers || artist.subscribers || 'Artist');
        text('artist-description', data.description || '');
        artwork(dom['artist-cover'], data.artist?.thumbnail || artist.thumbnail);
        dom['artist-play'].disabled = !canControl() || !artistSongs.length;
        dom['artist-songs-section'].hidden = !artistSongs.length;
        if (artistSongs.length) renderTracks('artist-songs', artistSongs);
        artistCollections('albums', activeArtist.albums);
        artistCollections('singles', activeArtist.singles);
        text('artist-status', artistSongs.length || activeArtist.albums.length || activeArtist.singles.length ? '' : 'No music is available for this artist yet.');
    } catch (error) {
        if (controller === artistAbort && error.name !== 'AbortError') text('artist-status', 'Artist unavailable. Try again later.');
    }
}
function ensureMusicShelves(force = false) {
    if (!hasSession || state.connection !== 'connected' || state.view !== 'home') return;
    const artists = new Set();
    const seeds = state.history.filter(track => {
        const artist = track.artist?.trim().toLowerCase();
        const key = artist && artist !== 'youtube' ? artist : track.id || track.title;
        if (artists.has(key)) return false;
        artists.add(key);
        return true;
    }).slice(0, 6).map(track => ({ id: track.platform === 'youtube' ? track.id : '', title: track.title || '', artist: track.artist || '', thumbnail: track.thumbnail || '' }));
    const hasHistory = Boolean(seeds.length);
    const region = chartRegion();
    if (!force && musicShelves.region === region && musicShelves.usedHistory === hasHistory && (musicShelves.status === 'loading' || musicShelves.status === 'error' || (musicShelves.status === 'ready' && Date.now() - musicShelves.loadedAt < musicShelvesTTL))) return;
    musicShelvesAbort?.abort();
    musicShelves.usedHistory = hasHistory;
    const hasShelves = ['home', 'trending', 'charts', 'languages', 'artists', 'albums', 'playlists', 'mixes'].some(type => musicShelves[type]?.length);
    musicShelves.status = 'loading';
    if (!hasShelves) renderMusicShelves();
    const controller = musicShelvesAbort = new AbortController();
    musicAPI('discovery', { method: 'POST', body: JSON.stringify({ seeds, region }), signal: controller.signal }).then(data => {
        if (controller !== musicShelvesAbort) return;
        let playlistTitle = musicShelves.playlistTitle;
        if (data.playlists?.length) playlistTitle = musicShelves.playlists.length && playlistTitle !== data.playlistTitle ? '' : data.playlistTitle || '';
        musicShelves = { ...musicShelves, status: data.home?.length || data.trending?.length || data.charts?.length || data.artists?.length ? 'ready' : 'error', loadedAt: Date.now(), region, playlistTitle,
            home: data.home || [], trending: data.trending || [], trendingTitle: data.trendingTitle || '',
            charts: data.charts || [], languages: data.languages || [], artists: data.artists || [],
            albums: mergeMusicItems('albums', data.albums || []), playlists: mergeMusicItems('playlists', data.playlists || []), mixes: mergeMusicItems('mixes', data.mixes || []) };
        saveMusicShelves();
        renderMusicShelves();
    }).catch(error => {
        if (controller !== musicShelvesAbort || error.name === 'AbortError') return;
        musicShelves.status = 'error';
        musicShelves.loadedAt = Date.now();
        renderMusicShelves();
    });
}
async function openMusicCollection(id) {
    const item = musicCollections.get(id);
    if (!item) return;
    collectionReturn = state.view === 'artist' ? 'artist' : 'home';
    musicShelves.opened = [id, ...musicShelves.opened.filter(opened => opened !== id)].slice(0, 6);
    saveMusicShelves();
    musicCollectionAbort?.abort();
    musicCollectionTracks = [];
    dom['music-collection-play'].disabled = true;
    navigate('music-collection');
    text('music-collection-title', item.title);
    text('music-collection-meta', `${item.kind === 'album' ? 'Album' : item.kind === 'mix' ? 'Mix' : 'Playlist'}${item.artist && item.artist !== 'YouTube Music' ? ` · ${item.artist}` : ''}`);
    artwork(dom['music-collection-cover'], item.thumbnail);
    dom['music-collection-tracks'].replaceChildren(loadingState('Loading collection'));
    const controller = musicCollectionAbort = new AbortController();
    try {
        const data = await musicAPI(`collection?id=${encodeURIComponent(id)}`, { signal: controller.signal });
        if (controller !== musicCollectionAbort) return;
        const songs = (data.results || []).filter(allowedDuration).map(song => ({ ...song, thumbnail: song.thumbnail || item.thumbnail }));
        musicCollectionTracks = songs;
        dom['music-collection-play'].disabled = !songs.length || !canControl();
        if (songs.length) renderTracks('music-collection-tracks', songs);
        else dom['music-collection-tracks'].replaceChildren(empty('No playable tracks', 'Try another collection.', 'music', true));
    } catch (error) {
        if (controller === musicCollectionAbort && error.name !== 'AbortError') dom['music-collection-tracks'].replaceChildren(empty('Collection unavailable', 'Try another collection.', 'music', true));
    }
}
let searchAbort = null;
let searchDebounce = null;
let searchGeneration = 0;
async function search() {
    clearTimeout(searchDebounce); searchAbort?.abort(); const generation = ++searchGeneration;
    const query = dom['search-input'].value.trim(); state.search.query = query;
    if (!query) { state.search.status = 'idle'; state.search.results = []; renderSearch(); return; }
    searchAbort = new AbortController(); state.search.status = 'loading'; renderSearch();
    const timeout = setTimeout(() => searchAbort?.abort(), 15000);
    try {
        const { results } = await searchAPI(query, searchAbort.signal);
        if (generation !== searchGeneration) return;
        state.search = { query, results, status: 'ready', error: '' };
    } catch (error) {
        if (generation !== searchGeneration) return;
        state.search = { query, results: [], status: 'error', error: error.name === 'AbortError' ? 'Search took too long. Try again.' : error.message };
    } finally { clearTimeout(timeout); if (generation === searchGeneration) renderSearch(); }
}
function renderSearch() {
    dom['search-clear'].hidden = !dom['search-input'].value;
    const search = state.search;
    search.results = search.results.filter(allowedDuration);
    dom['search-results'].setAttribute('aria-busy', String(search.status === 'loading'));
    text('search-summary', search.status === 'loading' ? 'Searching…' : search.status === 'ready' ? `${search.results.length} results` : '');
    if (search.status === 'ready' && search.results.length) { renderTracks('search-results', search.results); return; }
    if (!changed('search-results', [search.status, search.error])) return;
    if (search.status === 'loading') { dom['search-results'].replaceChildren(loadingState('Searching for music')); return; }
    if (search.status === 'idle') { dom['search-results'].replaceChildren(empty('What would you like to hear?', 'Search for a song or artist, or paste a supported music link.', 'search')); return; }
    const messages = { ready: ['No tracks found', 'Try another song, artist, or music link.'], error: ['Search unavailable', search.error] };
    const [title, detail] = messages[search.status];
    const feedback = empty(title, detail, search.status === 'error' ? 'info' : 'search');
    feedback.classList.toggle('is-error', search.status === 'error');
    if (search.status === 'error') feedback.append(element('button', { class: 'button primary', text: 'Try again', 'data-action': 'retry-search' }));
    dom['search-results'].replaceChildren(feedback);
}
function requestTrack(track, force) {
    if (!track || (force ? !canControl() : !canPlay())) return;
    if (!allowedDuration(track)) { notify('This track exceeds the playback duration limit.', 'warning'); return; }
    playback.join(); send(force ? 'play' : 'enqueue', { track, force });
}
function playMusicCollection(index = 0) {
    if (!canControl()) return;
    const tracks = musicCollectionTracks.slice(index, index + 100);
    if (!tracks.length) return;
    playback.join();
    send('play_collection', { tracks });
}
function playMusicArtist() {
    if (!canControl() || !artistSongs.length) return;
    playback.join(); send('play_collection', { tracks: artistSongs.slice(0, 100) });
}
let discoveryAbort = null;
const mixSeed = () => recommendationSource(state.room) || state.history[0];
const hasPlannedUpNext = room => Boolean(room?.queue?.some(track => track.user !== 'Autoplay'));
function ensureMix() {
    if (!state.room || !['home', 'mix'].includes(state.view) || state.connection !== 'connected') return;
    if (state.room.track && hasPlannedUpNext(state.room)) return;
    if (state.mix.status === 'idle' || state.mix.query !== recommendationQuery(mixSeed())) fetchMix();
}
async function fetchMix() {
    if (state.connection !== 'connected') return;
    const track = mixSeed(), query = recommendationQuery(track);
    if (state.mix.status === 'loading' && state.mix.query === query) return;
    discoveryAbort?.abort();
    state.mix = { results: [], status: 'loading', query }; renderMix();
    if (track) {
        state.mix.requestId = send('mix', { track, count: 10 });
        if (!state.mix.requestId) { state.mix.status = 'error'; renderMix(); }
        return;
    }
    const controller = discoveryAbort = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
        const { results } = await searchAPI('popular songs', controller.signal);
        if (controller !== discoveryAbort || state.mix.query !== query) return;
        state.mix = { results: results || [], status: 'ready', query };
    } catch (error) {
        if (controller !== discoveryAbort || state.mix.query !== query) return;
        state.mix = { results: [], status: 'error', query };
    } finally { clearTimeout(timeout); if (controller === discoveryAbort) renderMix(); }
}

function renderMix() {
    const mix = state.mix, track = state.room?.track, results = state.mix.results.filter(allowedDuration);
    const upNext = track ? state.room?.queue || [] : [];
    const showUpNext = Boolean(upNext.length && hasPlannedUpNext(state.room));
    dom['home-recommendations'].classList.toggle('is-up-next', showUpNext);
    if (showUpNext) {
        dom['home-recommendations'].hidden = false;
        document.getElementById('home-recommendations-title').textContent = 'Up next';
        document.getElementById('home-autoplay-control').hidden = true;
        dom['mix-button'].disabled = true;
        dom['home-recommendation-tracks'].setAttribute('aria-live', 'off');
        dom['home-recommendation-tracks'].setAttribute('aria-busy', 'false');
        renderTracks('home-recommendation-tracks', upNext, { upNext: true });
        return;
    }
    dom['home-recommendation-tracks'].setAttribute('aria-live', 'polite');
    const identity = song => song.url || `${song.platform}:${song.id || `${song.title}:${song.artist}`}`;
    const autoplayBatch = Boolean(state.room?.autoplay);
    const seen = new Set((autoplayBatch ? [] : [...(track ? [track] : []), ...state.history.slice(0, 3)]).map(identity));
    const homeResults = results.filter(song => { const key = identity(song); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, autoplayBatch ? 10 : 6);
    text('mix-summary', mix.status === 'ready' ? trackCount(results.length) : mix.status === 'loading' ? 'Finding tracks…' : '');
    const autoplay = Boolean(state.room?.autoplay);
    dom['mix-button'].disabled = !canManageSettings() || !state.permissions.allowsWriteToPM || !track || Boolean(autoplayRequest);
    dom['mix-button'].checked = autoplay;
    dom['mix-button'].setAttribute('aria-busy', String(Boolean(autoplayRequest)));
    dom['mix-button'].setAttribute('aria-label', 'Autoplay');
    dom['mix-button'].title = `${autoplay ? 'Disable' : 'Enable'} autoplay`;
    const homeAutoplay = document.getElementById('home-autoplay');
    document.getElementById('home-autoplay-control').hidden = !track;
    homeAutoplay.disabled = dom['mix-button'].disabled;
    homeAutoplay.checked = autoplay;
    homeAutoplay.setAttribute('aria-busy', String(Boolean(autoplayRequest)));
    const hasRecent = !track && state.history.length > 0;
    dom['home-recommendations'].hidden = !state.room || !(homeResults.length || (!hasRecent && ['loading', 'error'].includes(mix.status)));
    document.getElementById('home-recommendations-title').textContent = track ? 'Similar tracks' : 'Discover tracks';
    for (const id of ['mix-results', 'home-recommendation-tracks']) {
        dom[id].setAttribute('aria-busy', String(mix.status === 'loading'));
        const list = id === 'mix-results' ? results : homeResults;
        if (mix.status === 'ready' && list.length) {
            renderTracks(id, list);
            continue;
        }
        if (!changed(id, [mix.status, mix.error, list.length, Boolean(track), state.connection, state.limits.maxTrackDuration])) continue;
        for (const key of trackRegistry.keys()) if (key.startsWith(`${id}:`)) trackRegistry.delete(key);
        const message = mix.status === 'error' ? 'Couldn’t load tracks. Try again.' : mix.status === 'ready' ? 'Find your next favorite in Search.' : state.connection !== 'connected' ? 'Reconnect to discover music.' : 'Finding your next track…';
        dom[id].replaceChildren(mix.status === 'loading' ? loadingState('Finding related tracks', 2) : element('p', { class: 'recommendation-status muted', role: 'status', text: message }));
        if (mix.status === 'error' && id === 'home-recommendation-tracks') {
            const retry = element('button', { class: 'text-button', text: 'Try again', 'data-action': 'mix' });
            retry.disabled = state.connection !== 'connected'; dom[id].append(retry);
        }
    }
}

function loadLibrary() {
    if (!state.permissions.userId) return;
    state.libraryStatus = 'loading'; renderLibrary();
    if (!send('get_playlists')) { state.libraryStatus = 'error'; renderLibrary(); }
}
function selectPlaylist(id) { state.selectedPlaylist = id; navigate('playlist'); renderPlaylistDetail(); }
function collection(playlist) {
    const songs = playlist.songs?.slice(0, 4) || [];
    const images = songs.map(song => { const image = element('img', { alt: '', loading: 'lazy' }); artwork(image, song.thumbnail); return image; });
    const cover = element('div', { class: songs.length ? 'collection-cover' : 'collection-cover settings-icon', 'data-count': songs.length || undefined, 'data-tone': 'cyan' }, images.length ? images : [icon('settings-library')]);
    return element('button', { class: 'collection', 'data-action': 'select-playlist', 'data-playlist': playlist.id }, [cover, element('div', { class: 'collection-copy' }, [element('strong', { text: playlist.name }), element('span', { text: trackCount(playlist.songs?.length || 0) })]), icon('chevron-right')]);
}
function renderLibrary() {
    text('home-playlists-meta', state.libraryStatus === 'loading' ? 'Loading…' : state.libraryStatus === 'error' ? 'Unavailable' : state.playlists.length ? `${state.playlists.length} ${state.playlists.length === 1 ? 'playlist' : 'playlists'}` : 'None yet');
    text('library-message', state.libraryStatus === 'loading' ? 'Loading playlists…' : state.libraryStatus === 'error' ? 'Couldn’t load playlists. Try again.' : '');
    if (changed('collections', [state.playlists, state.libraryStatus, state.permissions.userId])) {
        if (state.playlists.length) dom['library-playlists'].replaceChildren(...state.playlists.slice(0, 10).map(collection));
        else if (state.libraryStatus === 'loading') dom['library-playlists'].replaceChildren(loadingState('Loading playlists', 2));
        else {
            const failed = state.libraryStatus === 'error';
            const feedback = empty(failed ? 'Playlists unavailable' : state.permissions.userId ? 'No playlists yet' : 'Open in Telegram', failed ? 'Check your connection and try again.' : state.permissions.userId ? 'Create a playlist and save your favorite tracks.' : 'Connect to see your playlists.', failed ? 'info' : 'library');
            feedback.classList.toggle('is-error', failed);
            if (failed) feedback.append(element('button', { class: 'button primary', text: 'Try again', 'data-action': 'retry-library' }));
            dom['library-playlists'].replaceChildren(feedback);
        }
        if (state.libraryStatus === 'error' && state.playlists.length) dom['library-playlists'].append(element('button', { class: 'button quiet', text: 'Try again', 'data-action': 'retry-library' }));
        dom['sidebar-playlists'].replaceChildren(...(state.playlists.length ? state.playlists.map(pl => element('button', { 'data-action': 'select-playlist', 'data-playlist': pl.id }, [icon('music'), element('span', { text: pl.name })])) : [element('p', { text: 'No playlists yet', class: 'muted' })]));
    }
    renderPlaylistDetail();
}
function selectedPlaylist() { return state.playlists.find(pl => pl.id === state.selectedPlaylist); }
function renderPlaylistDetail() {
    const playlist = selectedPlaylist(); dom['playlist-detail'].hidden = !playlist;
    if (!playlist) { if (state.view === 'playlist') navigate('library'); return; }
    text('playlist-detail-title', playlist.name); text('playlist-detail-meta', trackCount(playlist.songs?.length || 0));
    if (state.view === 'playlist') renderPageTitle();
    if (playlist.songs?.length) renderTracks('playlist-tracks', playlist.songs.map(normalizeSong), { playlist: true });
    else {
        const feedback = empty('No tracks yet', 'Find a song and save it to this playlist.', 'heart');
        feedback.append(element('button', { class: 'button primary', text: 'Find music', 'data-nav': 'search' }));
        dom['playlist-tracks'].replaceChildren(feedback);
    }
}
const dialog = createActionDialog(dom, choices, updateBackButton);
async function createPlaylist() {
    if (!state.permissions.userId) { notify('Open the player in Telegram to create playlists.'); return; }
    if (state.playlists.length >= state.limits.maxPlaylists) { notify(`You can have up to ${state.limits.maxPlaylists} playlists.`, 'warning'); return; }
    const name = await dialog({ title: 'New playlist', description: '', input: '', action: 'Create playlist' });
    if (name) send('create_playlist', { playlistName: name });
}
async function renamePlaylist() {
    const playlist = selectedPlaylist(); if (!playlist) return;
    const name = await dialog({ title: 'Rename playlist', description: '', input: playlist.name, action: 'Save' });
    if (name) send('rename_playlist', { playlistId: playlist.id, playlistName: name });
}
async function deletePlaylist() {
    const playlist = selectedPlaylist(); if (!playlist) return;
    if (await dialog({ title: 'Delete playlist?', description: `“${playlist.name}” will be removed from your library.`, action: 'Delete playlist', danger: true })) send('delete_playlist', { playlistId: playlist.id });
}
async function saveTrack(track) {
    if (!track || !state.permissions.userId) { notify('Connect in Telegram to save music.'); return; }
    if (state.libraryStatus === 'loading') { notify('Your playlists are still loading. Try again in a moment.'); return; }
    if (state.libraryStatus === 'error') { loadLibrary(); return; }
    const choice = await dialog({ title: 'Save to playlist', description: state.playlists.length ? `“${track.title}”` : 'Creates “My Playlist”.', choices: state.playlists.length ? state.playlists.map(pl => ({ id: pl.id, name: pl.name })) : undefined, action: 'Save track' });
    if (choice) send('add_to_playlist', { track, playlistId: typeof choice === 'string' ? choice : '' });
}

const partnerPublicToggle = document.getElementById('partner-public-toggle');
let inviteRequest = null;
let inviteMessage = '';
function botChatURL() { const username = state.botProfile?.username; return typeof username === 'string' && /^[a-zA-Z0-9_]{5,32}$/.test(username) ? `https://t.me/${username}` : ''; }
function renderPartnerInvite() {
    const owner = Number(state.roomId) > 0 && Number(state.roomId) === state.permissions.userId;
    document.getElementById('partner-access').hidden = !owner;
    document.getElementById('partner-context').hidden = owner;
    document.getElementById('partner-lead').hidden = !owner;
    document.getElementById('partner-note').hidden = !owner;
    document.getElementById('partner-open-chat').hidden = !botChatURL();
    document.getElementById('partner-context-title').textContent = Number(state.roomId) < 0 ? 'Your own space for two' : 'Make it your own';
    document.getElementById('partner-context-description').textContent = Number(state.roomId) < 0 ? 'Partner access is for your personal player. This group’s music stays shared with everyone here.' : 'You’re listening in someone else’s player. Open your personal player to invite a partner of your own.';
    const disabled = state.connection !== 'connected' || !platform.isTelegramWebApp || Boolean(inviteRequest);
    for (const button of document.querySelectorAll('[data-invite-control], #remove-partner-password')) button.disabled = disabled;
}
function resetPasscodeControl(input, toggle) {
    if (input) {
        input.value = '';
        input.type = 'password';
        input.setCustomValidity('');
        input.setAttribute('aria-invalid', 'false');
    }
    if (toggle) {
        const use = toggle.querySelector('use');
        if (use) use.setAttribute('href', '/static/assets/icons.svg?v=90#eye');
        toggle.setAttribute('aria-label', 'Show passcode');
        toggle.title = 'Show passcode';
        toggle.setAttribute('aria-pressed', 'false');
    }
}
function syncPartnerInvite(settings) {
    if (!settings) return;
    const isPublic = !settings.hasPassword && settings.publicAccess !== false;
    if (partnerPublicToggle) partnerPublicToggle.checked = isPublic;
    text('partner-public-desc', settings.hasPassword
        ? 'Passcode protection is active. Listeners must enter your passcode.'
        : isPublic
            ? 'Anyone with your player link can join and listen.'
            : 'Public access is off. Set a passcode or enable public access to let listeners in.');
    text('partner-password-status', settings.hasPassword ? 'Passcode is on. Save a new one to change it.' : 'Use 4–64 characters. Partners enter it from your player link.');
    document.getElementById('remove-partner-password').hidden = !settings.hasPassword;
    const pwdInput = document.getElementById('partner-password');
    if (pwdInput) {
        pwdInput.placeholder = settings.hasPassword ? 'Change passcode' : 'Create a passcode';
    }
    resetPasscodeControl(pwdInput, document.querySelector('[data-action="toggle-passcode"][data-input="partner-password"]'));
    text('partner-note', settings.hasPassword
        ? 'To join another player, open the owner’s player link and enter their passcode.'
        : !isPublic
            ? 'Public access is off. Enable public access or set a passcode to let listeners in.'
            : 'Anyone with your player link can join and listen. Set a passcode or turn off public access to restrict joining.');
}
if (partnerPublicToggle) {
    partnerPublicToggle.addEventListener('change', () => {
        if (state.connection !== 'connected' || !platform.isTelegramWebApp || Boolean(inviteRequest)) return;
        const publicAccess = partnerPublicToggle.checked;
        inviteMessage = publicAccess ? 'Public access enabled.' : 'Public access disabled.';
        inviteRequest = send('set_partner_public_access', { publicAccess });
        renderPartnerInvite();
    });
}
on('permissions', () => syncPartnerInvite(state.permissions.partnerInvite));

function setPartnerPassword(password) {
    if (state.connection !== 'connected' || !platform.isTelegramWebApp || Boolean(inviteRequest)) return;
    if (!validPasscode(password, true)) {
        const input = document.getElementById('partner-password');
        input.setCustomValidity('Use 4–64 characters without leading or trailing spaces.');
        input.setAttribute('aria-invalid', 'true');
        input.reportValidity();
        return;
    }
    const pwdInput = document.getElementById('partner-password');
    resetPasscodeControl(pwdInput, document.querySelector('[data-action="toggle-passcode"][data-input="partner-password"]'));
    inviteMessage = password ? 'Passcode saved.' : 'Passcode removed.';
    inviteRequest = send('set_partner_password', { password });
    renderPartnerInvite();
}
document.getElementById('partner-password').addEventListener('input', event => {
    event.target.setCustomValidity('');
    event.target.setAttribute('aria-invalid', 'false');
});
document.getElementById('partner-password-form').addEventListener('submit', event => {
    event.preventDefault();
    setPartnerPassword(document.getElementById('partner-password').value);
});
on('partner-invite-created', data => {
    if (data.requestId !== inviteRequest) return;
    inviteRequest = null;
    renderPartnerInvite();
    syncPartnerInvite(data);
    resetPasscodeControl(document.getElementById('partner-password'), document.querySelector('[data-action="toggle-passcode"][data-input="partner-password"]'));
    notify(inviteMessage, 'success');
});
function renderProfile() {
    const firstName = typeof state.user.first_name === 'string' ? state.user.first_name.trim() : '';
    const name = Array.from(firstName);
    text('home-title', name.length > 24 ? `${name.slice(0, 24).join('')}…` : firstName || 'Home');
    document.getElementById('home-title').title = firstName;
    renderPageTitle();
    text('profile-name', [state.user.first_name, state.user.last_name].filter(Boolean).join(' ') || 'Telegram listener');
    text('profile-handle', state.user.username ? `@${state.user.username}` : state.user.id ? `Telegram ID ${state.user.id}` : 'Open in Telegram to connect.');
    text('account-name', [state.user.first_name, state.user.last_name].filter(Boolean).join(' ') || 'Telegram listener');
    text('account-username', state.user.username ? `@${state.user.username}` : 'Not set');
    text('account-id', state.user.id || '—');
    avatar(dom['header-avatar'], state.user); avatar(dom['profile-avatar'], state.user); avatar(dom['chat-self-avatar'], state.user);
    choices.refresh(); renderFullscreen();
}
function renderFullscreen() {
    const enabled = platform.supportsBrowserFullscreen || (platform.isTelegramWebApp && platform.supportsTelegramFullscreen);
    dom['fullscreen-button'].disabled = !enabled;
    const active = isFullscreen(), action = active ? 'Exit fullscreen' : 'Enter fullscreen';
    text('fullscreen-button', active ? 'On' : 'Off');
    dom['fullscreen-button'].setAttribute('aria-label', action); dom['fullscreen-button'].title = action;
    text('fullscreen-hint', enabled ? '' : 'Unavailable on this device');
    dom['fullscreen-hint'].hidden = enabled;
}
function setSleep(minutes) { if (!Number.isInteger(minutes) || minutes < 0 || minutes > 120) return; state.sleepUntil = minutes ? Date.now() + minutes * 60000 : 0; renderSleep(); }
function renderSleep() {
    text('sleep-status', state.sleepUntil ? `Music stops in ${formatTime((state.sleepUntil - Date.now()) / 1000)}` : 'Stops music on this device.');
    dom['sleep-status'].hidden = !state.sleepUntil;
    for (const button of document.querySelectorAll('[data-action="sleep-focus"]')) {
        button.dataset.active = String(Boolean(state.sleepUntil));
        button.setAttribute('aria-label', state.sleepUntil ? `Sleep timer: ${formatTime(Math.max(0, (state.sleepUntil - Date.now()) / 1000))} remaining` : 'Set sleep timer');
    }
    if (!state.sleepUntil) dom['sleep-select'].value = '0'; choices.refresh();
}

function messageNode(message) {
    const timestamp = Number(message.timestamp) || Date.now();
    const own = message.userId === state.permissions.userId;
    const bubble = element('div', { class: 'chat-bubble' });
    if (!own) bubble.append(element('strong', { class: 'chat-sender', text: `${message.sender || 'Listener'}${message.isAdmin ? ' · Admin' : ''}` }));
    bubble.append(element('p', { text: message.text }), element('time', { datetime: new Date(timestamp).toISOString(), text: new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }));
    const nodes = [];
    if (!own) { const image = element('div', { class: 'avatar message-avatar', 'aria-label': message.sender || 'Listener' }); avatar(image, { first_name: message.sender, photo_url: message.photoURL || message.photoUrl }); nodes.push(image); }
    return element('article', { class: `chat-message${own ? ' self' : ''}`, 'data-message': message.id }, [...nodes, bubble]);
}
function renderChatHistory() {
    dom['chat-messages'].replaceChildren(...(state.chat.messages.length ? state.chat.messages.map(messageNode) : [empty('No messages yet', 'Say hello to your room.', 'chat')]));
    dom['chat-messages'].scrollTop = dom['chat-messages'].scrollHeight;
}
function appendMessage(message) {
    if (dom['chat-messages'].querySelector(`[data-message="${CSS.escape(message.id)}"]`)) return;
    const list = dom['chat-messages']; const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    list.querySelector('.empty-state')?.remove(); list.append(messageNode(message));
    while (list.children.length > 100) list.firstElementChild.remove();
    if (atBottom || message.userId === state.permissions.userId) list.scrollTop = list.scrollHeight;
    if (message.userId === state.permissions.userId) dom['chat-input'].value = '';
    renderChatStatus();
}
function renderChatStatus() {
    const remaining = Math.max(0, Math.ceil((state.chat.cooldownUntil - Date.now()) / 1000));
    const enabled = state.room?.chatEnabled;
    const connected = state.connection === 'connected' && state.permissions.userId;
    text('chat-state', !connected ? 'Reconnecting…' : !enabled ? 'Chat disabled by admin' : '');
    dom['chat-state'].hidden = connected && enabled;
    dom['chat-input'].disabled = !connected || !enabled;
    dom['chat-send'].disabled = !connected || !enabled || remaining > 0 || !dom['chat-input'].value.trim() || Array.from(dom['chat-input'].value).length > state.limits.maxChatMessageLength;
    const length = [...dom['chat-input'].value].length;
    text('chat-composer-state', remaining > 0 ? `Wait ${remaining}s` : length >= 400 ? `${length} / 500` : '');
    dom['chat-composer-state'].hidden = !dom['chat-composer-state'].textContent;
    text('chat-unread', state.chat.unread); dom['chat-unread'].hidden = state.chat.unread === 0;
}
function sendChat() {
    const value = dom['chat-input'].value.trim();
    if (!value || dom['chat-send'].disabled) return;
    if ([...value].length > 500) { notify('Messages can contain up to 500 characters.'); return; }
    if (send('chat_message', { text: value })) { state.chat.cooldownUntil = Date.now() + Math.max(.5, state.room?.chatCooldown || 0) * 1000; renderChatStatus(); }
}

function renderVoiceState() {
    const participants = state.voice.room.participants;
    if (changed('voice-participants', [participants, state.permissions.isAdmin])) dom['voice-participants'].replaceChildren(...(participants.length ? participants.map(user => participant(user, { voiceParticipant: true })) : [empty('No one’s in voice chat yet', 'Join to start the conversation.', 'mic')]));
    const restricted = state.voice.room.muteNewParticipants || participants.some(p => !p.isAdmin && p.isAdminMuted);
    dom['voice-join-policy'].dataset.muted = String(!restricted);
    text('voice-join-policy', restricted ? 'Unmute all participants' : 'Mute new participants');
    text('voice-header-label', participants.length ? `Voice · ${participants.length}` : 'Voice chat');
    renderVoiceLocal();
}
function renderVoiceSpeaking(data) {
    for (const node of dom['voice-participants'].querySelectorAll('.participant')) {
        if (String(data.userId) !== node.dataset.user) continue;
        node.classList.toggle('is-speaking', data.isSpeaking);
        const user = state.voice.room.participants.find(p => p.userId === data.userId);
        if (user?.allowedToSpeak && !user.isSelfMuted) node.querySelector('p').textContent = data.isSpeaking ? 'Speaking' : 'Listening';
    }
}
function renderVoiceLocal() {
    const vc = state.voice;
    dom['voice-settings'].hidden = !vc.settingsOpen;
    dom['voice-settings-button'].setAttribute('aria-expanded', String(vc.settingsOpen));
    const noiseAvailable = Boolean(navigator.mediaDevices?.getSupportedConstraints?.().noiseSuppression);
    dom['voice-noise-toggle'].checked = vc.noiseSuppression; dom['voice-noise-toggle'].disabled = !noiseAvailable;
    text('voice-settings-note', noiseAvailable ? '' : 'Noise suppression is unavailable on this device.');
    dom['voice-settings-note'].hidden = noiseAvailable;
    const labels = { idle: 'Not connected', joining: 'Joining…', connecting: 'Connecting…', connected: `${vc.room.participants.length} participants`, reconnecting: 'Reconnecting…', error: 'Voice connection failed. Leave and join again.', unsupported: 'Voice chat is unavailable on this device.' };
    const browserVoice = !platform.supportsVoice && platform.isTelegramWebApp;
    text('voice-connection', browserVoice ? 'Join voice chat in your browser.' : labels[vc.status]);
    text('voice-join', browserVoice ? 'Join in browser' : vc.status === 'joining' ? 'Joining…' : 'Join voice chat');
    dom['voice-join'].hidden = vc.joined; dom['voice-join'].disabled = ['joining', 'connecting'].includes(vc.status) || state.connection !== 'connected' || !state.permissions.userId;
    dom['voice-mic'].hidden = !vc.joined; dom['voice-speaker'].hidden = !vc.joined; dom['voice-leave'].hidden = !vc.joined;
    dom['voice-mini'].hidden = !vc.joined || vc.open || state.chat.open;
    const self = vc.room.participants.find(p => p.userId === state.permissions.userId);
    dom['voice-mic'].disabled = self?.allowedToSpeak === false;
    dom['voice-mini-mic'].disabled = self?.allowedToSpeak === false;
    dom['voice-mini-mic'].setAttribute('aria-label', self?.allowedToSpeak === false ? 'Microphone unavailable' : vc.muted ? 'Unmute microphone' : 'Mute microphone');
    text('voice-mic-label', self?.allowedToSpeak === false ? 'Listening only' : vc.muted ? 'Unmute mic' : 'Mute mic');
    setIcon('voice-mic-icon', vc.muted ? 'mic-off' : 'mic'); setIcon('voice-mini-mic-icon', vc.muted ? 'mic-off' : 'mic');
    dom['voice-speaker'].setAttribute('aria-pressed', String(vc.outputMuted)); dom['voice-speaker'].setAttribute('aria-label', vc.outputMuted ? 'Unmute voice chat' : 'Mute voice chat');
}

const pendingActions = new Map();
const localActions = new Set(['toggle-video','video-fullscreen','select-playlist','workspace-back','toggle-passcode','expand-player','collapse-player','open-lyrics','open-listeners','close-listeners','open-chat','close-chat','open-voice','voice-settings','clear-search','sleep-focus','cancel-dialog','open-settings','create-playlist','rename-playlist','save-track','save-current','share-track','share-current','clear-queue','stop-room','clear-history','remove-history','find-music','write-access','toggle-autoplay','track-menu','open-music-collection','open-music-artist','play-music-artist','retry-music-discovery']);
let sharing = false;
async function shareTrack(track) {
    if (!track?.url || sharing) return;
    if (!platform.isTelegramWebApp) { notify('Open this player in Telegram to share a song.', 'warning'); return; }
    if (!telegram?.isVersionAtLeast?.('8.0') || typeof telegram.shareMessage !== 'function') {
        notify('Update Telegram to share songs from the player.', 'warning'); return;
    }
    sharing = true;
    try {
        const response = await fetch('/api/share', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': telegram.initData },
            body: JSON.stringify({ title: track.title, artist: track.artist, url: track.url })
        });
        if (!response.ok) throw new Error('Telegram could not prepare this song for sharing.');
        const { id } = await response.json();
        if (!id) throw new Error('Telegram could not prepare this song for sharing.');
        try { telegram.shareMessage(id); }
        catch (error) {
            if (error?.message !== 'WebAppShareMessageOpened' || typeof window.Telegram?.WebView?.postEvent !== 'function') throw error;
            window.Telegram.WebView.postEvent('web_app_send_prepared_message', false, { id });
        }
    } catch (error) {
        notify(error?.message === 'WebAppShareMessageOpened' ? 'Telegram is still closing the previous share. Try again.' : error.message || 'Could not share this song. Try again.', 'error');
    } finally { sharing = false; }
}
function openTrackMenu(button) {
    const track = trackRegistry.get(button.dataset.track);
    if (!track) return;
    const scope = button.dataset.scope;
    const available = {
        'queue-track': scope !== 'queue-current' && scope !== 'queue-tracks' && !(scope === 'home-recommendation-tracks' && state.room?.track && hasPlannedUpNext(state.room)) && canPlay() && allowedDuration(track),
        'save-track': Boolean(state.permissions.userId),
        'share-track': Boolean(track.url),
        'remove-history': ['home-recent-tracks', 'recent-tracks', 'library-recent-tracks'].includes(scope),
        'remove-song': scope === 'playlist-tracks' && Boolean(selectedPlaylist()),
        'remove-queue': (scope === 'queue-tracks' || (scope === 'home-recommendation-tracks' && state.room?.track && hasPlannedUpNext(state.room))) && canControl()
    };
    for (const item of trackActionsMenu.querySelectorAll('button[data-action]')) {
        item.hidden = !available[item.dataset.action];
        item.dataset.track = button.dataset.track;
        if (button.dataset.index) item.dataset.index = button.dataset.index;
        else delete item.dataset.index;
    }
    if (!Object.values(available).some(Boolean)) return;
    trackMenuTrigger = button;
    document.getElementById('track-actions-title').textContent = `${track.title || 'Track'} options`;
    button.setAttribute('aria-expanded', 'true');
    trackActionsMenu.showModal();
    if (matchMedia('(min-width: 700px)').matches) {
        const anchor = button.getBoundingClientRect(), menu = trackActionsMenu.getBoundingClientRect();
        const left = Math.max(12, Math.min(anchor.right - menu.width, innerWidth - menu.width - 12));
        const top = anchor.bottom + menu.height + 8 < innerHeight ? anchor.bottom + 8 : Math.max(12, anchor.top - menu.height - 8);
        trackActionsMenu.style.setProperty('--track-menu-left', `${left}px`);
        trackActionsMenu.style.setProperty('--track-menu-top', `${top}px`);
        trackActionsMenu.style.setProperty('--track-menu-bottom', 'auto');
        trackActionsMenu.style.setProperty('--track-menu-transform', 'none');
    } else for (const name of ['left', 'top', 'bottom', 'transform']) trackActionsMenu.style.removeProperty(`--track-menu-${name}`);
    trackActionsMenu.querySelector('button:not([hidden])')?.focus();
}
function triggerPlayPause() {
    if (canControl() && state.room?.track && state.room.track.ready !== false) {
        const nextPlaying = state.room.playback.status !== 'playing';
        dom['player'].dataset.playback = nextPlaying ? 'playing' : 'paused';
        if (nextPlaying) {
            dom['player'].dataset.buffering = 'false';
            dom['play-button'].setAttribute('aria-busy', 'false');
        }
        const nowFeature = dom['home-track-title'].closest('.now-feature');
        if (nowFeature) nowFeature.dataset.playback = nextPlaying ? 'playing' : 'paused';
        setIcon('play-icon', nextPlaying ? 'pause' : 'play');
        setIcon('home-play-icon', nextPlaying ? 'pause' : 'play');
        text('home-play-label', nextPlaying ? 'Pause' : 'Resume');
    }
    playback.toggle();
}

const actions = {
    'toggle-video': () => { videoView = !videoView; renderVideo(); },
    'video-fullscreen': fullscreenVideo,
    'play-current-video': requestCurrentVideo,
    'find-music': () => navigate('search'),
    'workspace-back': () => navigate(backView()),
    'toggle-passcode': button => {
        const input = document.getElementById(button.dataset.input);
        const visible = input.type === 'password';
        input.type = visible ? 'text' : 'password';
        button.querySelector('use').setAttribute('href', `/static/assets/icons.svg?v=90#${visible ? 'eye-off' : 'eye'}`);
        button.setAttribute('aria-label', visible ? 'Hide passcode' : 'Show passcode');
        button.title = button.getAttribute('aria-label');
        button.setAttribute('aria-pressed', String(visible));
    },
    'toggle-autoplay': toggleAutoplay,
    'remove-partner-password': () => setPartnerPassword(''),
    'open-settings': button => openSettings(button.dataset.section),
    'open-in-browser': openInBrowser,
    'open-bot-chat': () => { const url = botChatURL(); if (url) { if (platform.isTelegramWebApp) telegram.openTelegramLink(url); else window.open(url, '_blank', 'noopener,noreferrer'); } },
    'expand-player': expandPlayer, 'collapse-player': collapsePlayer, 'open-lyrics': () => lyrics.open(),
    'open-listeners': openListeners, 'close-listeners': closeListeners,
    'clear-search': () => { dom['search-input'].value = ''; search(); dom['search-input'].focus(); },
    'voice-settings': () => { state.voice.settingsOpen = !state.voice.settingsOpen; renderVoiceLocal(); },
    'voice-join-policy': button => { const muted = button.dataset.muted === 'true'; if (canManageSettings() && send('vc_admin_set_join_muted', { muted })) notify(muted ? 'New participants will join muted.' : 'Participants can choose when to unmute.', 'success'); },
    'open-chat': openChat, 'close-chat': closeChat, 'open-voice': openVoice, 'close-voice': closeVoice,
    'join-listening': () => playback.join(), 'play-pause': triggerPlayPause, 'retry-audio': () => playback.retry(),
    'restart-track': () => playback.seek(0), 'skip-track': () => { if (canControl()) send('skip'); },
    'mute-music': () => playback.mute(), 'sleep-focus': button => choices.open('sleep-select', button),
    'write-access': requestWriteAccess, fullscreen: toggleFullscreen, reconnect: connect,
    'retry-search': search, mix: fetchMix, 'create-playlist': createPlaylist, 'rename-playlist': renamePlaylist, 'delete-playlist': deletePlaylist,
    'open-music-collection': button => openMusicCollection(button.dataset.collection),
    'open-music-artist': button => openMusicArtist(button.dataset.artist),
    'play-music-artist': playMusicArtist,
    'play-music-collection': button => playMusicCollection(Number(button.dataset.index) || 0),
    'play-up-next': button => { const track = trackRegistry.get(button.dataset.track); if (track && canControl()) send('play_up_next', { index: Number(button.dataset.index), trackId: track.id }); },
    'retry-music-discovery': () => ensureMusicShelves(true),
    'retry-library': loadLibrary, 'select-playlist': button => selectPlaylist(button.dataset.playlist),
    'track-menu': openTrackMenu,
    'play-track': button => requestTrack(trackRegistry.get(button.dataset.track), true),
    'queue-track': button => requestTrack(trackRegistry.get(button.dataset.track), false),
    'save-track': button => saveTrack(trackRegistry.get(button.dataset.track)), 'save-current': () => saveTrack(state.room?.track),
    'share-track': button => shareTrack(trackRegistry.get(button.dataset.track)), 'share-current': () => shareTrack(state.room?.track),
    'remove-history': button => { const track = trackRegistry.get(button.dataset.track); if (track) { state.history = state.history.filter(item => item.id !== track.id); preferences.set(`history:${state.roomId}`, state.history); renderHistory(); renderMix(); ensureMix(); notify('Removed from recently played', 'success'); } },
    'clear-history': async () => { if (state.history.length && await dialog({ title: 'Clear recently played?', description: 'Removes your recently played songs for this room.', action: 'Clear history', danger: true })) { state.history = []; preferences.set(`history:${state.roomId}`, []); renderHistory(); renderMix(); ensureMix(); notify('History cleared', 'success'); } },
    'remove-song': button => { const track = trackRegistry.get(button.dataset.track); if (track && selectedPlaylist()) send('remove_from_playlist', { playlistId: state.selectedPlaylist, trackId: track.id }); },
    'play-playlist': () => { if (selectedPlaylist() && canControl()) { playback.join(); send('play_playlist', { playlistId: state.selectedPlaylist }); } },
    'queue-playlist': () => { if (selectedPlaylist() && canPlay()) { playback.join(); send('enqueue_playlist', { playlistId: state.selectedPlaylist }); } },
    'remove-queue': button => {
        const index = Number(button.dataset.index), track = trackRegistry.get(button.dataset.track);
        if (canControl() && track && state.room?.queue?.[index - 1]?.id === track.id) send('remove', { index, trackId: track.id });
        else notify('Queue changed. Open track options again.', 'warning');
    },
    'clear-queue': async () => { if (canControl() && state.room?.queue?.length && await dialog({ title: 'Clear Up next?', description: 'All upcoming tracks will be removed. The current track will keep playing.', action: 'Clear queue' })) send('clear_queue'); },
    'stop-room': async () => { if (canControl() && state.room?.track && await dialog({ title: 'Stop room playback?', description: 'Music will stop for all listeners and the queue will be cleared. Voice chat stays connected.', action: 'Stop music', danger: true })) send('stop'); },
    'join-voice': () => voice.join(), 'leave-voice': () => voice.leave(), 'voice-mic': () => voice.toggleMic(), 'voice-speaker': () => voice.toggleOutput(),
    'admin-mute': button => send('vc_admin_mute', { targetUserId: Number(button.dataset.user), muted: button.dataset.muted === 'true' }),
    'cancel-dialog': () => dom['action-dialog'].close()
};
document.addEventListener('click', event => {
    const button = event.target.closest('button[data-action],button[data-nav]');
    if (!button || button.disabled) return;
    if (trackActionsMenu.open && trackActionsMenu.contains(button)) trackActionsMenu.close();
    if (button.dataset.nav) {
        haptic('selection');
        navigate(button.dataset.nav);
        if (button.dataset.nav === 'search' && button.dataset.searchQuery) {
            dom['search-input'].value = button.dataset.searchQuery;
            dom['search-clear'].hidden = false;
            search();
        }
        return;
    }
    const action = button.dataset.action;
    const key = `${action}:${button.dataset.track || button.dataset.user || ''}`;
    const previous = pendingActions.get(key) || 0;
    if (!localActions.has(action)) {
        if (Date.now() - previous < 400) return;
        pendingActions.set(key, Date.now());
    }
    haptic(localActions.has(action) ? 'selection' : 'light');
    if (pendingActions.size > 100) pendingActions.clear();
    Promise.resolve(actions[action]?.(button)).catch(error => { console.error(error); notify('That action could not finish. Please try again.', 'error'); });
});
trackActionsMenu.addEventListener('close', () => { trackMenuTrigger?.setAttribute('aria-expanded', 'false'); if (!dom['action-dialog'].open && trackMenuTrigger?.isConnected) trackMenuTrigger.focus({ preventScroll: true }); });
trackActionsMenu.addEventListener('click', event => { if (event.target === trackActionsMenu) trackActionsMenu.close(); });
document.getElementById('settings-view').addEventListener('click', event => {
    if (event.target.closest('button,input,select,a,label')) return;
    const control = event.target.closest('.setting-row')?.querySelector('.choice-trigger,input[type="checkbox"],button[data-action]');
    if (control && !control.disabled) control.click();
});
dom['player'].addEventListener('click', event => {
    if (!state.expandedPlayer && !event.target.closest('button,input,select,a,[role="combobox"]')) expandPlayer(dom['player'].querySelector('.player-artwork'));
});
let playerSwipeStart = null;
let playerSwipeHandledAt = 0;
dom.player.addEventListener('touchstart', event => {
    playerSwipeStart = null;
    const lyricsOpen = lyrics.isOpen();
    if (!state.expandedPlayer || choices.isOpen() || (!lyricsOpen && dom.player.scrollTop > 2) || event.touches.length !== 1) return;
    if (event.target.closest('.progress,.transport,.player-extras,.player-shortcuts,.player-track-copy,.player-save-button,.player-browser-back,.player-video-stage,.player-video-controls,.player-video-request')) return;
    playerSwipeStart = { x: event.touches[0].clientX, y: event.touches[0].clientY, lyrics: lyricsOpen };
}, { passive: true });
dom.player.addEventListener('touchend', event => {
    if (!playerSwipeStart || event.changedTouches.length !== 1) return;
    const dx = event.changedTouches[0].clientX - playerSwipeStart.x;
    const dy = event.changedTouches[0].clientY - playerSwipeStart.y;
    const fromLyrics = playerSwipeStart.lyrics;
    playerSwipeStart = null;
    if (fromLyrics && dx > 90 && dx > Math.abs(dy) * 1.3) {
        playerSwipeHandledAt = Date.now();
        lyrics.close();
    } else if (!fromLyrics && dy > 90 && dy > Math.abs(dx) * 1.3 && dom.player.scrollTop <= 2) {
        playerSwipeHandledAt = Date.now();
        collapsePlayer();
    }
}, { passive: true });
dom.player.addEventListener('touchcancel', () => { playerSwipeStart = null; }, { passive: true });
dom.player.addEventListener('click', event => {
    if (Date.now() - playerSwipeHandledAt < 500) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);
document.addEventListener('error', event => { if (event.target instanceof HTMLImageElement) { const img = event.target; if (!img.dataset.artworkSource && !img.dataset.avatar && img.getAttribute('src') !== fallbackArtwork) img.src = fallbackArtwork; } }, true);
// Touch can leave :hover latched in WebViews, including devices with a mouse.
function updatePointerMode(event) {
    document.body.classList.toggle('using-mouse', event.pointerType === 'mouse');
}
document.addEventListener('pointerdown', event => {
    document.body.classList.remove('using-keyboard'); updatePointerMode(event);
}, true);
document.addEventListener('pointermove', updatePointerMode, { capture: true, passive: true });
document.addEventListener('keydown', event => {
    if (['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' '].includes(event.key)) document.body.classList.add('using-keyboard');
}, true);
document.addEventListener('keydown', event => {
    if (!dom['session-notice'].hidden) return;
    if (event.key === 'Tab' && state.expandedPlayer && !dom['action-dialog'].open && !choices.isOpen()) {
        const surfaces = [dom['player'], dom['listeners-panel'], dom['chat-panel'], dom['voice-panel'], dom['voice-mini'], dom['listen-banner'], dom['write-access-notice']];
        const targets = surfaces.flatMap(surface => [...surface.querySelectorAll('button,input,select,a[href],[tabindex="0"]')]).filter(node => !node.disabled && node.getClientRects().length);
        const first = targets[0], last = targets.at(-1);
        if (first && event.shiftKey && (document.activeElement === first || document.activeElement === dom['player'])) { event.preventDefault(); last.focus(); }
        else if (first && !event.shiftKey && (document.activeElement === last || document.activeElement === dom['player'])) { event.preventDefault(); first.focus(); }
    }
    if (event.key === 'Escape' && !dom['action-dialog'].open && !trackActionsMenu.open && !choices.isOpen()) { if (!dom['listeners-panel'].hidden) closeListeners(); else if (state.voice.open) closeVoice(); else if (state.chat.open) closeChat(); else if (lyrics.isOpen()) lyrics.close(); else collapsePlayer(); }
    if (event.code === 'Space' && !event.target.closest('input,textarea,select,button,a,dialog,#lyrics-panel') && canControl()) { event.preventDefault(); triggerPlayPause(); }
});
dom['search-form'].addEventListener('submit', event => { event.preventDefault(); search(); });
dom['search-input'].addEventListener('input', () => { dom['search-clear'].hidden = !dom['search-input'].value; clearTimeout(searchDebounce); searchAbort?.abort(); searchGeneration++; searchDebounce = setTimeout(search, 400); });
dom['repeat-select'].addEventListener('change', () => { if (canManageSettings()) send('loop', { count: Number(dom['repeat-select'].value) }); });
dom['autoplay-toggle'].addEventListener('change', toggleAutoplay);
dom['mix-button'].addEventListener('change', toggleAutoplay);
document.getElementById('home-autoplay').addEventListener('change', toggleAutoplay);
dom['sleep-select'].addEventListener('change', () => { haptic('selection'); setSleep(Number(dom['sleep-select'].value)); });
const chatSettingControls = new Map([
    ['chat-enabled-toggle', ['chatEnabled', node => node.checked]],
    ['chat-cooldown', ['chatCooldown', node => slowModeSteps[Number(node.value)]]],
    ['chat-play-mode', ['restrictedPlay', node => node.value === 'admins']],
    ['chat-admin-mode', ['adminMode', node => node.value]],
    ['chat-cmd-delete', ['cmdDelete', node => node.checked]],
    ['chat-autoplay', ['autoplay', node => node.checked]],
    ['chat-auto-delete', ['autoDelete', node => node.checked]],
    ['chat-auto-delete-minutes', ['autoDeleteMinutes', node => Number(node.value)]]
]);
dom['chat-cooldown'].addEventListener('input', previewSlowMode);
for (const [id, [field, value]] of chatSettingControls) dom[id].addEventListener('change', () => {
    const permission = state.permissions.isAdmin;
    if (!canManageSettings() || !permission || chatSettingsRequest || dom[id].disabled) { renderChatSettings(); return; }
    const selected = value(dom[id]);
    if (field === 'chatCooldown' && selected === state.room?.chatCooldown) { renderChatSettings(); return; }
    if (field === 'autoDeleteMinutes' && (!Number.isInteger(selected) || selected < 2 || selected > 7)) { notify('Choose a timer from 2 to 7 minutes.', 'error'); renderChatSettings(); return; }
    chatSettingsRequest = send('chat_settings', { [field]: selected }); renderChatSettings();
});
dom['player-volume'].addEventListener('input', () => playback.volume(Number(dom['player-volume'].value)));
dom['player-seek'].addEventListener('input', () => {
    seeking = true;
    const elapsed = Number(dom['player-seek'].value), duration = Number(dom['player-seek'].max);
    text('player-elapsed', formatTime(elapsed));
    text('player-remaining', `-${formatTime(Math.max(0, duration - elapsed))}`);
    dom['player-seek'].style.setProperty('--fill', `${duration ? elapsed / duration * 100 : 0}%`);
});
dom['player-seek'].addEventListener('change', () => { seeking = false; playback.seek(Number(dom['player-seek'].value)); });
dom['player-seek'].addEventListener('blur', () => { seeking = false; });
dom['chat-form'].addEventListener('submit', event => { event.preventDefault(); sendChat(); });
dom['chat-input'].addEventListener('input', renderChatStatus);
dom['voice-noise-toggle'].addEventListener('change', () => voice.setNoiseSuppression(dom['voice-noise-toggle'].checked));
let toastTimer = null, toastExitTimer = null;
function hideToast() {
    dom.toast.classList.add('is-leaving');
    toastExitTimer = setTimeout(() => {
        dom.toast.hidden = true;
        if (dom.toast.hidePopover && dom.toast.matches(':popover-open')) dom.toast.hidePopover();
    }, 180);
}
on('notice', notice => {
    const { message, type = '' } = typeof notice === 'string' ? { message: notice } : notice;
    if (!message) return;
    clearTimeout(toastTimer); clearTimeout(toastExitTimer);
    dom.toast.classList.remove('is-leaving');
    dom.toast.dataset.tone = type;
    dom.toast.replaceChildren(icon(type === 'success' ? 'check' : 'info'), element('span', { text: message }));
    dom.toast.hidden = false;
    // Keep feedback visible above dialogs without stealing focus or intercepting taps.
    if (dom.toast.showPopover && !dom.toast.matches(':popover-open')) dom.toast.showPopover();
    const duration = type === 'success' ? 2200 : Math.min(8000, Math.max(type === 'error' || type === 'warning' ? 4500 : 2800, message.length * 45));
    toastTimer = setTimeout(hideToast, duration);
});
on('request-success', ({ type }) => {
    if (type === 'autoplay') { autoplayRequest = null; renderPermissions(); }
    if (type === 'play_collection' || type === 'play_playlist') navigate('home');
    const message = { enqueue: 'Added to queue', enqueue_playlist: 'Playlist added to queue', remove: 'Removed from queue', clear_queue: 'Queue cleared' }[type];
    if (message) notify(message, 'success');
});
on('room', renderRoom); on('connection', renderConnection); on('permissions', () => { renderProfile(); renderPermissions(); if (state.permissions.userId && state.libraryStatus === 'idle') loadLibrary(); });
on('fullscreen', () => {
    document.documentElement.classList.toggle('telegram-title-slot', platform.isTelegramWebApp && isFullscreen());
    renderFullscreen(); renderPageTitle();
});
on('progress', renderProgress); on('player-status', renderPlayerStatus); on('volume', renderVolume); on('listening', renderListening);
on('history', () => { renderHistory(); renderMix(); }); on('mix', renderMix);
on('library', event => { renderLibrary(); if (event !== 'user_playlists') notify({ playlist_created: 'Playlist created', playlist_renamed: 'Playlist renamed', playlist_deleted: 'Playlist deleted', song_added_to_playlist: 'Saved to playlist', song_removed_from_playlist: 'Removed from playlist' }[event], 'success'); });
on('chat-history', renderChatHistory); on('chat-message', appendMessage); on('chat-status', renderChatStatus);
on('voice-state', renderVoiceState); on('voice-local', renderVoiceLocal); on('voice-speaking', renderVoiceSpeaking);
on('tick', () => { renderSleep(); if (state.chat.open || state.chat.cooldownUntil > Date.now()) renderChatStatus(); });
on('chat-settings-saved', data => { if (data.requestId === chatSettingsRequest) { chatSettingsRequest = null; renderChatSettings(); notify('Settings saved', 'success'); } });
on('request-error', data => {
    if (data.type === 'autoplay') { autoplayRequest = null; renderPermissions(); }
    if (['set_partner_password', 'set_partner_public_access'].includes(data.type) && data.requestId === inviteRequest) { inviteRequest = null; renderPartnerInvite(); }
    if (data.type === 'chat_settings' && data.requestId === chatSettingsRequest) { chatSettingsRequest = null; renderChatSettings(); }
    if (data.type === 'get_playlists') { state.libraryStatus = 'error'; renderLibrary(); }
    if (data.type === 'mix' && data.requestId === state.mix.requestId) { state.mix.status = 'error'; state.mix.error = String(data.message); renderMix(); }
    if (data.type === 'chat_message') { state.chat.cooldownUntil = 0; renderChatStatus(); }
});
on('transport-lost', () => { autoplayRequest = null; inviteRequest = null; renderPartnerInvite(); chatSettingsRequest = null; renderChatSettings(); if (state.libraryStatus === 'loading') state.libraryStatus = 'error'; if (state.mix.status === 'loading') state.mix.status = 'error'; renderLibrary(); renderMix(); });
function stopSessionPlayback() { choices.close(); collapsePlayer(); state.joinedListening = false; dom['music-audio'].pause(); voice.leave(); renderListening(); }
on('session-ended', stopSessionPlayback);
on('authentication-failed', stopSessionPlayback);
on('sleep-expired', () => { renderSleep(); renderListening(); });
on('dispose', () => { searchAbort?.abort(); discoveryAbort?.abort(); musicShelvesAbort?.abort(); musicCollectionAbort?.abort(); clearTimeout(searchDebounce); clearTimeout(toastTimer); clearTimeout(toastExitTimer); });

initializePlatform(); arrangeQueue(); renderPlayerView(); renderProfile(); renderConnection(); renderQueue(); renderLibrary(); renderMusicShelves(); renderHistory(); renderSearch(); renderChatHistory(); renderChatStatus(); renderVoiceState(); renderVolume(); renderListening();
if (!hasSession) { session.show('telegram_required'); text('connection-label', 'Telegram required'); }
else if (state.roomId === '0' || !/^-?\d+$/.test(state.roomId)) { session.show('invalid_room_identity'); }
else connect();
