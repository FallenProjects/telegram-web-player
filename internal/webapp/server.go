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
	"ashokshau/tg-web/internal/config"
	"ashokshau/tg-web/internal/disk"
	"ashokshau/tg-web/internal/downloader"
	"ashokshau/tg-web/internal/utils"
	"crypto/sha256"
	"embed"
	"encoding/json"
	"fmt"
	"html/template"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	td "github.com/AshokShau/gotdbot"
	"golang.org/x/net/websocket"
)

//go:embed static/*
var staticFS embed.FS

var publicPages = template.Must(template.ParseFS(staticFS, "static/home.html", "static/privacy.html"))

func servePublicPage(w http.ResponseWriter, r *http.Request, path, name string) {
	if r.URL.Path != path {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cross-Origin-Opener-Policy", "same-origin-allow-popups")
	w.Header().Set("Referrer-Policy", "no-referrer")
	if err := publicPages.ExecuteTemplate(w, name, struct{ SupportURL string }{config.SupportGroup}); err != nil {
		log.Error("[WebApp] Failed to render public page", "page", name, "error", err)
	}
}

func ServeHomeHTML(w http.ResponseWriter, r *http.Request) {
	servePublicPage(w, r, "/", "home.html")
}

func ServePrivacyHTML(w http.ResponseWriter, r *http.Request) {
	servePublicPage(w, r, "/privacy", "privacy.html")
}

func ServeWebAppHTML(w http.ResponseWriter, r *http.Request) {
	content, err := staticFS.ReadFile("static/room.html")
	if err != nil {
		http.Error(w, "web app page not found", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Permissions-Policy", "microphone=*")
	_, _ = w.Write(content)
}

func streamHandler(w http.ResponseWriter, r *http.Request) {
	trackID := strings.TrimSpace(r.URL.Query().Get("track_id"))
	chatID, err := strconv.ParseInt(r.URL.Query().Get("chat_id"), 10, 64)
	if err != nil || chatID == 0 || trackID == "" || len(trackID) > 256 {
		http.Error(w, "invalid track or chat ID", http.StatusBadRequest)
		return
	}

	mode := r.URL.Query().Get("media")
	if mode != "" && mode != "audio" && mode != "video" {
		http.Error(w, "invalid media mode", http.StatusBadRequest)
		return
	}
	video := mode == "video"
	ctx := r.Context()
	ticker := time.NewTicker(200 * time.Millisecond)
	defer ticker.Stop()

	timeout := time.After(6 * time.Second)

	var track *utils.PlayerCache
	for {
		track = cache.ChatCache.GetTrackIfExists(chatID, trackID, video)
		if track == nil {
			playing := cache.ChatCache.GetPlayingTrack(chatID)
			if playing != nil && playing.TrackID == trackID && playing.IsVideo == video {
				track = playing
			}
		}

		if track != nil && track.FilePath != "" {
			break
		}

		select {
		case <-ctx.Done():
			return
		case <-timeout:
			if track == nil {
				http.Error(w, "track not found", http.StatusNotFound)
			} else {
				http.Error(w, "track file download timeout", http.StatusGatewayTimeout)
			}
			return
		case <-ticker.C:
		}
	}

	filePath := track.FilePath
	if strings.HasPrefix(filePath, "http://") || strings.HasPrefix(filePath, "https://") {
		http.Redirect(w, r, filePath, http.StatusFound)
		return
	}
	release := disk.Hold(filePath)
	defer release()

	file, err := os.Open(filePath)
	if err != nil {
		http.Error(w, "track file not found on server", http.StatusNotFound)
		return
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		http.Error(w, "track info error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Accept-Ranges", "bytes")
	// A room/track URL is mutable across queue replays and mode switches.
	// Revalidate rather than letting an immutable audio response shadow video.
	w.Header().Set("Cache-Control", "private, no-cache")
	etag := sha256.Sum256([]byte(fmt.Sprintf("%s:%t:%d:%d", filePath, track.IsVideo, info.Size(), info.ModTime().UnixNano())))
	w.Header().Set("ETag", fmt.Sprintf(`"%x"`, etag))
	contentType := mime.TypeByExtension(filepath.Ext(filePath))
	if strings.EqualFold(filepath.Ext(filePath), ".mp4") && track.IsVideo {
		contentType = "video/mp4"
	}
	if contentType != "" {
		w.Header().Set("Content-Type", contentType)
	}

	http.ServeContent(w, r, info.Name(), info.ModTime(), file)
}

func RegisterRoutes(bot *td.Client, cancelCleanup func(int64)) {
	http.HandleFunc("/static/bot-avatar.jpg", botAvatar.servePhoto)
	http.HandleFunc("/thumbnail/telegram/", func(w http.ResponseWriter, r *http.Request) {
		telegramThumbnailHandler(bot, w, r)
	})
	staticSub, err := fs.Sub(staticFS, "static")
	if err == nil {
		files := http.StripPrefix("/static/", http.FileServer(http.FS(staticSub)))
		http.Handle("/static/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasSuffix(r.URL.Path, ".js") {
				w.Header().Set("Cache-Control", "no-store")
			}
			files.ServeHTTP(w, r)
		}))
	}

	http.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		websocket.Handler(func(ws *websocket.Conn) {
			handleWebSocket(bot, ws, cancelCleanup)
		}).ServeHTTP(w, r)
	})
	http.HandleFunc("/", ServeHomeHTML)
	http.HandleFunc("/privacy", ServePrivacyHTML)
	http.HandleFunc("/stream", streamHandler)
	http.HandleFunc("/room", ServeWebAppHTML)
	http.HandleFunc("/api/search", searchHandler)
	http.HandleFunc("/api/music-discovery", musicDiscoveryHandler)
	http.HandleFunc("/api/music-collection", musicCollectionHandler)
	http.HandleFunc("/api/music-artist", musicArtistHandler)
	http.HandleFunc("/api/lyrics", lyricsHandler)
	http.HandleFunc("/api/share", func(w http.ResponseWriter, r *http.Request) { prepareShareHandler(bot, w, r) })

	log.Info("[WebApp] Web App routes registered successfully")
	go http.ListenAndServe("0.0.0.0:"+config.Port, nil)
}

func searchHandler(w http.ResponseWriter, r *http.Request) {
	initDataRaw := r.URL.Query().Get("init_data")
	if initDataRaw == "" {
		initDataRaw = r.Header.Get("X-Telegram-Init-Data")
	}

	initData, valid := verifyTelegramInitData(initDataRaw, config.Token)
	if !valid || initData == nil || initData.User == nil || initData.User.ID <= 0 {
		http.Error(w, "unauthorized: valid Telegram authentication required", http.StatusUnauthorized)
		return
	}

	w.Header().Set("Access-Control-Allow-Origin", "*")
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if query == "" {
		http.Error(w, "query parameter 'q' required", http.StatusBadRequest)
		return
	}
	if len([]rune(query)) > maxSearchLength {
		http.Error(w, "Searches can contain up to 200 characters.", http.StatusBadRequest)
		return
	}

	wrapper := downloader.NewDlWrapper(query)
	results, err := wrapper.Search()
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":   err.Error(),
			"results": []any{},
		})
		return
	}

	var tracks []*TrackData
	if results != nil && len(results.Results) > 0 {
		for _, t := range results.Results {
			if !allowedTrackDuration(t.Duration) {
				continue
			}
			tracks = append(tracks, &TrackData{
				ID:        t.Id,
				Title:     t.Title,
				Artist:    t.Channel,
				Duration:  t.Duration,
				Thumbnail: t.Thumbnail,
				Platform:  t.Platform,
				URL:       t.Url,
			})
		}
	}

	w.Header().Set("Content-Type", "application/json")
	response := map[string]any{"results": tracks, "maxDuration": config.SongDurationLimit}
	_ = json.NewEncoder(w).Encode(response)
}
