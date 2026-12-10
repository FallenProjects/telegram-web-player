/*
 * TgMusicBot - Telegram Music Bot
 *  Copyright (c) 2025-2026 Ashok Shau
 *
 *  Licensed under GNU GPL v3
 *  See https://github.com/AshokShau/telegram-web-player
 */

package webapp

import (
	"ashokshau/tg-web/internal/cache"
	"ashokshau/tg-web/internal/db"
	"ashokshau/tg-web/internal/disk"
	"ashokshau/tg-web/internal/utils"
	"context"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	td "github.com/AshokShau/gotdbot"
)

type RoomPlayback struct {
	Status     string  `json:"status"`     // "playing", "paused", "stopped"
	Position   float64 `json:"position"`   // position in seconds
	ServerTime int64   `json:"serverTime"` // epoch ms
}

type TrackData struct {
	Ready     bool   `json:"ready"`
	ID        string `json:"id"`
	Title     string `json:"title"`
	Artist    string `json:"artist"`
	Duration  int32  `json:"duration"`
	AudioURL  string `json:"audioUrl,omitempty"`
	IsVideo   bool   `json:"isVideo"`
	VideoURL  string `json:"videoUrl,omitempty"`
	Thumbnail string `json:"thumbnail"`
	Platform  string `json:"platform"`
	User      string `json:"user"`
	URL       string `json:"url"`
}

type RoomStateData struct {
	Revision     uint64           `json:"revision"`
	RoomID       int64            `json:"roomId"`
	Track        *TrackData       `json:"track"`
	Playback     RoomPlayback     `json:"playback"`
	Queue        []*TrackData     `json:"queue"`
	Listeners    []ListenerInfo   `json:"listeners"`
	Loop         int              `json:"loop"`
	Autoplay     bool             `json:"autoplay"`
	AutoplaySeed *TrackData       `json:"autoplaySeed,omitempty"`
	ChatEnabled  bool             `json:"chatEnabled"`
	ChatCooldown int              `json:"chatCooldown"`
	ChatSettings *db.ChatSettings `json:"chatSettings,omitempty"`
	VC           VCRoomState      `json:"vc"`
}

type EventMessage struct {
	Event string `json:"event"`
	Data  any    `json:"data"`
}

type RoomState struct {
	mu                sync.Mutex
	RoomID            int64
	Status            string  // "playing", "paused", "stopped"
	Position          float64 // position at ServerTime
	ServerTime        int64   // epoch ms
	BotClient         *td.Client
	graceTimer        *time.Timer
	trackEndTimer     *time.Timer
	currentTrackID    string
	currentTrackVideo bool
	isTransitioning   bool
	transitionID      uint64
	nextTracks        []*utils.PlayerCache
	autoplaySeed      *utils.PlayerCache
	autoplayCancel    context.CancelFunc
}

type WebAppPlayerManager struct {
	mu    sync.RWMutex
	rooms map[int64]*RoomState
}

var Manager = &WebAppPlayerManager{
	rooms: make(map[int64]*RoomState),
}

func (m *WebAppPlayerManager) getOrCreate(bot *td.Client, chatID int64) *RoomState {
	m.mu.Lock()
	defer m.mu.Unlock()

	room, ok := m.rooms[chatID]
	if !ok {
		room = &RoomState{
			RoomID:     chatID,
			Status:     "stopped",
			Position:   0,
			ServerTime: time.Now().UnixMilli(),
			BotClient:  bot,
		}
		m.rooms[chatID] = room
	} else if room.BotClient == nil && bot != nil {
		room.BotClient = bot
	}
	return room
}

func (r *RoomState) getCurrentPosition() float64 {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.Status != "playing" {
		return r.Position
	}

	track := cache.ChatCache.GetPlayingTrack(r.RoomID)
	if track != nil {
		isReady := track.FilePath != "" || track.Platform == utils.DirectLink || strings.HasPrefix(track.FilePath, "http://") || strings.HasPrefix(track.FilePath, "https://")
		if !isReady {
			return 0
		}
	}

	elapsed := float64(time.Now().UnixMilli()-r.ServerTime) / 1000.0
	currPos := r.Position + elapsed

	if track != nil && track.Duration > 0 && currPos >= float64(track.Duration) {
		currPos = float64(track.Duration)
	}

	return currPos
}

func (m *WebAppPlayerManager) playTrack(bot *td.Client, chatID int64, track *utils.PlayerCache) {
	room := m.getOrCreate(bot, chatID)
	room.mu.Lock()
	current := cache.ChatCache.GetPlayingTrack(chatID)
	if track == nil || current == nil || current.TrackID != track.TrackID || current.IsVideo != track.IsVideo {
		room.mu.Unlock()
		return
	}
	room.cancelGraceTimerLocked()
	room.Status = "playing"
	room.Position = 0
	room.ServerTime = time.Now().UnixMilli()
	room.isTransitioning = false

	room.currentTrackID = track.TrackID
	room.currentTrackVideo = track.IsVideo
	disk.SetPlaying(chatID, track.FilePath)
	room.scheduleTrackEndTimerLocked(track.Duration, 0)

	room.mu.Unlock()
	HubInstance.BroadcastRoomState(bot, chatID)
}

func (r *RoomState) cancelGraceTimerLocked() {
	if r.graceTimer != nil {
		r.graceTimer.Stop()
		r.graceTimer = nil
	}
}

func (r *RoomState) cancelTrackEndTimerLocked() {
	if r.trackEndTimer != nil {
		r.trackEndTimer.Stop()
		r.trackEndTimer = nil
	}
}

func (r *RoomState) scheduleTrackEndTimerLocked(durationSec int32, startPosSec float64) {
	r.cancelTrackEndTimerLocked()
	if durationSec <= 0 {
		return
	}

	remSec := float64(durationSec) - startPosSec
	if remSec <= 0 {
		remSec = 0.1
	}

	chatID := r.RoomID
	trackID := r.currentTrackID
	video := r.currentTrackVideo
	d := time.Duration(remSec * float64(time.Second))

	r.trackEndTimer = time.AfterFunc(d, func() {
		r.mu.Lock()
		if r.Status != "playing" || r.currentTrackID != trackID || r.currentTrackVideo != video {
			r.mu.Unlock()
			return
		}
		bot := r.BotClient
		r.mu.Unlock()

		_ = playNextForTrack(bot, chatID, trackID, video)
	})
}

func (m *WebAppPlayerManager) CheckListenersCount(bot *td.Client, chatID int64) {
	room := m.getOrCreate(bot, chatID)
	room.mu.Lock()
	defer room.mu.Unlock()

	if room.Status == "stopped" {
		return
	}

	listenerCount := len(HubInstance.GetListeners(chatID))
	if listenerCount == 0 {
		if room.graceTimer == nil {
			log.Debug("[WebApp] VC empty, starting 40s grace timer", "chatID", chatID)
			room.graceTimer = time.AfterFunc(40*time.Second, func() {
				room.mu.Lock()
				if room.graceTimer == nil {
					room.mu.Unlock()
					return
				}
				room.graceTimer = nil
				b := room.BotClient
				status := room.Status
				room.mu.Unlock()

				log.Debug("[WebApp] 40s grace timer expired, stopping playback session", "chatID", chatID)
				if status != "stopped" {
					_ = handleNoSong(b, chatID)
				}
			})
		}
	} else {
		if room.graceTimer != nil {
			log.Info("[WebApp] Listener rejoined, canceling grace timer", "chatID", chatID)
			room.cancelGraceTimerLocked()
		}
	}
}

func (m *WebAppPlayerManager) Pause(c *td.Client, chatID int64) (float64, error) {
	room := m.getOrCreate(c, chatID)
	room.mu.Lock()
	pos := room.Position
	if room.Status == "playing" {
		elapsed := float64(time.Now().UnixMilli()-room.ServerTime) / 1000.0
		pos += elapsed
	}
	room.Status = "paused"
	room.Position = pos
	room.ServerTime = time.Now().UnixMilli()
	room.cancelTrackEndTimerLocked()
	room.mu.Unlock()

	HubInstance.BroadcastRoomState(c, chatID)
	return pos, nil
}

func (m *WebAppPlayerManager) Resume(c *td.Client, chatID int64) (float64, error) {
	room := m.getOrCreate(c, chatID)
	room.mu.Lock()
	room.Status = "playing"
	room.ServerTime = time.Now().UnixMilli()
	pos := room.Position
	track := cache.ChatCache.GetPlayingTrack(chatID)
	if track != nil {
		room.currentTrackID = track.TrackID
		room.currentTrackVideo = track.IsVideo
		room.scheduleTrackEndTimerLocked(track.Duration, pos)
	}
	room.mu.Unlock()

	HubInstance.BroadcastRoomState(c, chatID)
	return pos, nil
}

func (m *WebAppPlayerManager) SeekRoom(c *td.Client, chatID int64, seconds float64) (float64, error) {
	room := m.getOrCreate(c, chatID)
	room.mu.Lock()
	if seconds < 0 {
		seconds = 0
	}
	track := cache.ChatCache.GetPlayingTrack(chatID)
	if track != nil && track.Duration > 0 && seconds > float64(track.Duration) {
		seconds = float64(track.Duration)
	}
	room.Position = seconds
	room.ServerTime = time.Now().UnixMilli()
	pos := room.Position
	if room.Status == "playing" && track != nil {
		room.currentTrackID = track.TrackID
		room.currentTrackVideo = track.IsVideo
		room.scheduleTrackEndTimerLocked(track.Duration, pos)
	}
	room.mu.Unlock()

	HubInstance.BroadcastRoomState(c, chatID)
	return pos, nil
}

func (m *WebAppPlayerManager) Stop(c *td.Client, chatID int64) {
	room := m.getOrCreate(c, chatID)
	room.mu.Lock()
	room.cancelGraceTimerLocked()
	room.cancelTrackEndTimerLocked()
	if room.autoplayCancel != nil {
		room.autoplayCancel()
		room.autoplayCancel = nil
	}
	room.Status = "stopped"
	room.Position = 0
	room.ServerTime = time.Now().UnixMilli()
	room.currentTrackID = ""
	disk.SetPlaying(chatID, "")
	room.isTransitioning = false
	room.transitionID++
	room.nextTracks = nil
	room.autoplaySeed = nil
	cache.ChatCache.ClearChat(chatID)
	room.mu.Unlock()

	HubInstance.BroadcastRoomState(c, chatID)
}

func (m *WebAppPlayerManager) PlayedTime(c *td.Client, chatID int64) (float64, error) {
	room := m.getOrCreate(c, chatID)
	return room.getCurrentPosition(), nil
}

func trackDataFromCache(track *utils.PlayerCache) *TrackData {
	return &TrackData{
		ID: track.TrackID, Ready: track.FilePath != "", Title: track.Name,
		Artist: track.Channel, Duration: track.Duration, Thumbnail: track.Thumbnail,
		Platform: track.Platform, User: track.User, URL: track.URL, IsVideo: track.IsVideo,
	}
}

func trackDataForRoom(track *utils.PlayerCache, chatID int64) *TrackData {
	data := trackDataFromCache(track)
	if !data.Ready {
		return data
	}
	mode := "audio"
	if track.IsVideo {
		mode = "video"
	}
	data.AudioURL = "/stream?track_id=" + url.QueryEscape(track.TrackID) + "&chat_id=" + strconv.FormatInt(chatID, 10) + "&media=" + mode
	if track.IsVideo {
		data.VideoURL = data.AudioURL
	} else if !strings.EqualFold(track.Platform, utils.Spotify) && (strings.HasPrefix(track.FilePath, "http://") || strings.HasPrefix(track.FilePath, "https://")) {
		data.AudioURL = track.FilePath
	} else if track.Platform == utils.DirectLink {
		data.AudioURL = track.URL
	}
	return data
}

func (m *WebAppPlayerManager) GetRoomStateData(c *td.Client, chatID int64) RoomStateData {
	room := m.getOrCreate(c, chatID)
	snapshotTime := time.Now().UnixMilli()
	room.mu.Lock()
	currentTrackID := room.currentTrackID
	currentTrackVideo := room.currentTrackVideo
	status := room.Status
	pos := room.Position
	sTime := room.ServerTime
	autoplaySeed := room.autoplaySeed
	preparedTracks := append([]*utils.PlayerCache(nil), room.nextTracks...)
	autoplayState := cache.ChatCache.GetAutoplay(chatID)
	if status == "playing" {
		elapsed := float64(snapshotTime-sTime) / 1000.0
		pos += elapsed
	}
	room.mu.Unlock()
	queueTracks := cache.ChatCache.GetQueue(chatID)
	var playingTrack *utils.PlayerCache
	if len(queueTracks) > 0 {
		playingTrack = queueTracks[0]
	}
	var autoplaySeedData *TrackData
	if autoplaySeed != nil && autoplayState && playingTrack != nil && playingTrack.User == utils.AutoPlay {
		autoplaySeedData = trackDataFromCache(autoplaySeed)
	}
	var trackData *TrackData
	if playingTrack != nil {
		isReady := currentTrackID == playingTrack.TrackID && currentTrackVideo == playingTrack.IsVideo && status != "loading" && (playingTrack.FilePath != "" || playingTrack.Platform == utils.DirectLink)
		if !isReady {
			pos = 0
		}

		trackData = trackDataForRoom(playingTrack, chatID)
		trackData.Ready = isReady
		if !isReady {
			trackData.AudioURL, trackData.VideoURL = "", ""
			status = "loading"
		}
	} else {
		status = "stopped"
		pos = 0
	}

	var queueData []*TrackData
	if len(queueTracks) > 1 {
		for _, q := range queueTracks[1:] {
			if q == nil {
				continue
			}
			queueData = append(queueData, trackDataForRoom(q, chatID))
		}
	}
	for _, next := range preparedTracks {
		if next != nil {
			queueData = append(queueData, trackDataForRoom(next, chatID))
		}
	}

	listenersList := HubInstance.GetListeners(chatID)
	loopCount := cache.ChatCache.GetLoopCount(chatID)
	chatEnabled := db.Instance.GetChatEnabled(chatID)
	chatCooldown := db.Instance.GetChatCooldown(chatID)
	chatSettings, settingsErr := db.Instance.GetChatSettings(chatID)
	if settingsErr != nil {
		log.Warn("Unable to load group settings", "chat_id", chatID)
	}

	vcRoom := VCManagerInstance.GetOrCreateRoom(chatID)
	vcState := vcRoom.GetState()

	return RoomStateData{
		RoomID: chatID,
		Track:  trackData,
		Playback: RoomPlayback{
			Status:     status,
			Position:   pos,
			ServerTime: snapshotTime,
		},
		Queue:        queueData,
		Listeners:    listenersList,
		Loop:         loopCount,
		Autoplay:     autoplayState,
		AutoplaySeed: autoplaySeedData,
		ChatEnabled:  chatEnabled,
		ChatCooldown: chatCooldown,
		ChatSettings: chatSettings,
		VC:           vcState,
	}
}
