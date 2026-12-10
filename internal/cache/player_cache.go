/*
 * TgMusicBot - Telegram Music Bot
 * Copyright (c) 2025-2026 Ashok Shau
 *
 * Licensed under GNU GPL v3
 * See https://github.com/AshokShau/TgMusicBot
 */

package cache

import (
	"ashokshau/tg-web/internal/utils"
	"math"
	"sync"
	"time"
)

type ChatMessage struct {
	ID        string `json:"id"`
	UserID    int64  `json:"userId"`
	Sender    string `json:"sender"`
	PhotoURL  string `json:"photoUrl,omitempty"`
	Text      string `json:"text"`
	Timestamp int64  `json:"timestamp"` // epoch ms
	IsAdmin   bool   `json:"isAdmin"`
}

// VCData contains the state associated with a chat.
type VCData struct {
	Queue              []*utils.PlayerCache
	Autoplay           bool
	RecommendationSeed string
	Recommendations    []utils.GetUrlTrack
	ChatHistory        []*ChatMessage
	LastSentTimes      map[int64]time.Time
}

type ChatCacher struct {
	mu        sync.RWMutex
	chatCache map[int64]*VCData
}

func newChatCacher() *ChatCacher {
	return &ChatCacher{
		chatCache: make(map[int64]*VCData),
	}
}

// getOrCreate returns the chat state, creating it when necessary.
func (c *ChatCacher) getOrCreate(chatID int64) *VCData {
	data, ok := c.chatCache[chatID]
	if !ok {
		data = &VCData{
			LastSentTimes: make(map[int64]time.Time),
		}
		c.chatCache[chatID] = data
	} else if data.LastSentTimes == nil {
		data.LastSentTimes = make(map[int64]time.Time)
	}
	return data
}

// AddSong appends a track to the end of the queue.
func (c *ChatCacher) AddSong(chatID int64, song *utils.PlayerCache) int {
	c.mu.Lock()
	defer c.mu.Unlock()

	data := c.getOrCreate(chatID)
	data.Queue = append(data.Queue, cloneTrack(song))

	return len(data.Queue)
}

// AddSongs appends multiple tracks to the end of the queue.
func (c *ChatCacher) AddSongs(chatID int64, songs []*utils.PlayerCache) int {
	if len(songs) == 0 {
		return c.GetQueueLength(chatID)
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	data := c.getOrCreate(chatID)
	for _, song := range songs {
		data.Queue = append(data.Queue, cloneTrack(song))
	}

	return len(data.Queue)
}

// AddSongToFront inserts a track immediately after the currently playing track.
//
// If the queue is empty, the track becomes the current track.
func (c *ChatCacher) AddSongToFront(chatID int64, song *utils.PlayerCache) int {
	c.mu.Lock()
	defer c.mu.Unlock()

	data := c.getOrCreate(chatID)

	if len(data.Queue) == 0 {
		data.Queue = append(data.Queue, cloneTrack(song))
		return 1
	}

	data.Queue = append(data.Queue, nil)
	copy(data.Queue[2:], data.Queue[1:])
	data.Queue[1] = cloneTrack(song)

	return len(data.Queue)
}

// MoveTrackToFront moves a track immediately after the currently playing track.
//
// The currently playing track at index 0 is never moved.
func (c *ChatCacher) MoveTrackToFront(chatID int64, trackID string, atIndex ...int) bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	data, ok := c.chatCache[chatID]
	if !ok || len(data.Queue) < 2 {
		return false
	}

	queue := data.Queue

	index := -1
	for i := 1; i < len(queue); i++ {
		if queue[i] != nil && queue[i].TrackID == trackID && (len(atIndex) == 0 || i == atIndex[0]) {
			index = i
			break
		}
	}

	if index == -1 {
		return false
	}

	track := queue[index]
	copy(queue[2:index+1], queue[1:index])

	queue[1] = track

	return true
}

// GetPlayingTrack returns the currently playing track.
func (c *ChatCacher) GetPlayingTrack(chatID int64) *utils.PlayerCache {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, ok := c.chatCache[chatID]
	if !ok || len(data.Queue) == 0 {
		return nil
	}

	return cloneTrack(data.Queue[0])
}

// GetUpcomingTrack returns the next track in the queue.
func (c *ChatCacher) GetUpcomingTrack(chatID int64) *utils.PlayerCache {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, ok := c.chatCache[chatID]
	if !ok || len(data.Queue) < 2 {
		return nil
	}

	return cloneTrack(data.Queue[1])
}

// RemoveCurrentSong removes and returns the currently playing track.
func (c *ChatCacher) RemoveCurrentSong(chatID int64) *utils.PlayerCache {
	c.mu.Lock()
	defer c.mu.Unlock()

	data, ok := c.chatCache[chatID]
	if !ok || len(data.Queue) == 0 {
		return nil
	}

	removed := data.Queue[0]

	queue := data.Queue
	queue[0] = nil
	data.Queue = queue[1:]

	return removed
}

// RemoveTrack removes the track at index.
//
// The queue order of all remaining tracks is preserved.
func (c *ChatCacher) RemoveTrack(chatID int64, index int) bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	data, ok := c.chatCache[chatID]
	if !ok || index < 0 || index >= len(data.Queue) {
		return false
	}

	queue := data.Queue

	copy(queue[index:], queue[index+1:])
	queue[len(queue)-1] = nil

	data.Queue = queue[:len(queue)-1]

	return true
}

// IsActive reports whether the chat currently has a track.
func (c *ChatCacher) IsActive(chatID int64) bool {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, ok := c.chatCache[chatID]
	return ok && len(data.Queue) > 0
}

// GetAutoplay returns the autoplay state for the chat.
func (c *ChatCacher) GetAutoplay(chatID int64) bool {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, ok := c.chatCache[chatID]
	return ok && data.Autoplay
}

// SetAutoplay updates the autoplay state for the chat.
func (c *ChatCacher) SetAutoplay(chatID int64, state bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	data := c.getOrCreate(chatID)
	data.Autoplay = state
}

func (c *ChatCacher) GetRecommendations(chatID int64, seed string, limit int) []utils.GetUrlTrack {
	c.mu.RLock()
	defer c.mu.RUnlock()
	data, ok := c.chatCache[chatID]
	if !ok || data.RecommendationSeed != seed || len(data.Recommendations) == 0 {
		return nil
	}
	return append([]utils.GetUrlTrack(nil), data.Recommendations[:min(limit, len(data.Recommendations))]...)
}

func (c *ChatCacher) SetRecommendations(chatID int64, seed string, tracks []utils.GetUrlTrack) {
	c.mu.Lock()
	defer c.mu.Unlock()
	data := c.getOrCreate(chatID)
	data.RecommendationSeed = seed
	data.Recommendations = append([]utils.GetUrlTrack(nil), tracks...)
}

// ClearChat removes all in-memory state for a chat.
func (c *ChatCacher) ClearChat(chatID int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.chatCache, chatID)
}

// GetQueueLength returns the number of queued tracks.
func (c *ChatCacher) GetQueueLength(chatID int64) int {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, ok := c.chatCache[chatID]
	if !ok {
		return 0
	}

	return len(data.Queue)
}

// GetLoopCount returns the loop count of the currently playing track.
func (c *ChatCacher) GetLoopCount(chatID int64) int {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, ok := c.chatCache[chatID]
	if !ok || len(data.Queue) == 0 || data.Queue[0] == nil {
		return 0
	}

	return data.Queue[0].Loop
}

// SetLoopCount updates the loop count of the currently playing track.
func (c *ChatCacher) SetLoopCount(chatID int64, loop int) bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	data, ok := c.chatCache[chatID]
	if !ok || len(data.Queue) == 0 || data.Queue[0] == nil {
		return false
	}

	data.Queue[0].Loop = loop
	return true
}

// GetQueue returns independent track snapshots of the chat's queue.
func (c *ChatCacher) GetQueue(chatID int64) []*utils.PlayerCache {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, ok := c.chatCache[chatID]
	if !ok || len(data.Queue) == 0 {
		return nil
	}

	queue := make([]*utils.PlayerCache, len(data.Queue))
	for i, song := range data.Queue {
		queue[i] = cloneTrack(song)
	}

	return queue
}

// GetActiveChats returns all chat IDs with at least one queued track.
func (c *ChatCacher) GetActiveChats() []int64 {
	c.mu.RLock()
	defer c.mu.RUnlock()

	active := make([]int64, 0)
	for chatID, data := range c.chatCache {
		if len(data.Queue) > 0 {
			active = append(active, chatID)
		}
	}

	return active
}

// GetTrackIfExists returns a queued track by its ID.
func (c *ChatCacher) GetTrackIfExists(chatID int64, trackID string, video ...bool) *utils.PlayerCache {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, ok := c.chatCache[chatID]
	if !ok {
		return nil
	}

	for _, track := range data.Queue {
		if track != nil && track.TrackID == trackID && (len(video) == 0 || track.IsVideo == video[0]) {
			return cloneTrack(track)
		}
	}

	return nil
}

// GetChatHistory returns a copy of the recent in-memory chat messages for the room.
func (c *ChatCacher) GetChatHistory(chatID int64) []*ChatMessage {
	c.mu.RLock()
	defer c.mu.RUnlock()

	data, ok := c.chatCache[chatID]
	if !ok || len(data.ChatHistory) == 0 {
		return nil
	}

	history := make([]*ChatMessage, len(data.ChatHistory))
	copy(history, data.ChatHistory)
	return history
}

// AddChatMessage appends a message to in-memory history, trimming to max 50 recent messages.
func (c *ChatCacher) AddChatMessage(chatID int64, msg *ChatMessage) {
	if msg == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	data := c.getOrCreate(chatID)
	data.ChatHistory = append(data.ChatHistory, msg)
	const maxMessages = 50
	if len(data.ChatHistory) > maxMessages {
		data.ChatHistory = data.ChatHistory[len(data.ChatHistory)-maxMessages:]
	}
}

// CheckAndSetCooldown checks if user is on rate-limit cooldown for chat messages.
// Returns allowed=true if message can be sent (updating last sent timestamp),
// or allowed=false and remainingSeconds if rate limited.
func (c *ChatCacher) CheckAndSetCooldown(chatID int64, userID int64, enabled bool, cooldownSec int) (bool, float64) {
	if !enabled {
		return false, 0
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	data := c.getOrCreate(chatID)

	if cooldownSec <= 0 {
		data.LastSentTimes[userID] = time.Now()
		return true, 0
	}

	now := time.Now()
	if lastSent, ok := data.LastSentTimes[userID]; ok {
		elapsed := now.Sub(lastSent)
		cdDuration := time.Duration(cooldownSec) * time.Second
		if elapsed < cdDuration {
			remaining := (cdDuration - elapsed).Seconds()
			return false, math.Round(remaining*10) / 10
		}
	}

	data.LastSentTimes[userID] = now
	return true, 0
}

// ChatCache is the global chat-state cache.
var ChatCache = newChatCacher()

// cloneTrack keeps mutable downloader objects outside the cache's lock boundary.
func cloneTrack(track *utils.PlayerCache) *utils.PlayerCache {
	if track == nil {
		return nil
	}
	copy := *track
	return &copy
}

// UpdatePlayingMedia publishes a completed download only if that track still owns playback.
// A download finishing after skip/stop must never restart a superseded track.
func (c *ChatCacher) UpdatePlayingMedia(chatID int64, trackID, filePath string, duration int32, video ...bool) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	data, ok := c.chatCache[chatID]
	if !ok || len(data.Queue) == 0 || data.Queue[0] == nil || data.Queue[0].TrackID != trackID || (len(video) > 0 && data.Queue[0].IsVideo != video[0]) {
		return false
	}
	data.Queue[0].FilePath = filePath
	if duration > 0 {
		data.Queue[0].Duration = duration
	}
	return true
}
