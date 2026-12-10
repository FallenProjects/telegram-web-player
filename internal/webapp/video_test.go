package webapp

import (
	"ashokshau/tg-web/internal/cache"
	"ashokshau/tg-web/internal/db"
	"ashokshau/tg-web/internal/downloader"
	"ashokshau/tg-web/internal/utils"
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func videoTestDatabase(t *testing.T) {
	t.Helper()
	c := cache.NewCache[*db.Chats](time.Minute)
	restore := db.SetTestDatabase(c)
	t.Cleanup(func() { restore(); c.Close() })
}

func TestVideoClientTrustBoundary(t *testing.T) {
	track := &TrackData{ID: "dQw4w9WgXcQ", Title: "Video", URL: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", Platform: utils.YouTube, IsVideo: true, Ready: true, AudioURL: "file:///etc/passwd", VideoURL: "https://attacker.test/video.mp4"}
	for _, kind := range []string{"play", "enqueue"} {
		if err := validateClientMessage(ClientMessage{Type: kind, Track: track}); err != nil {
			t.Fatalf("valid %s: %v", kind, err)
		}
	}
	got := playerCacheFromTrack(track, "Listener")
	if !got.IsVideo || got.FilePath != "" || got.URL != track.URL {
		t.Fatalf("trusted client media/ready: %+v", got)
	}
	loading := trackDataForRoom(got, -90001)
	if loading.Ready || loading.AudioURL != "" || loading.VideoURL != "" {
		t.Fatalf("unready track exposed media: %+v", loading)
	}
	for _, platform := range []string{utils.Telegram, utils.Spotify, utils.DirectLink} {
		bad := *track
		bad.Platform = platform
		if err := validateClientMessage(ClientMessage{Type: "enqueue", Track: &bad}); err == nil {
			t.Errorf("accepted client video platform %s", platform)
		}
	}
	bad := *track
	bad.URL = "https://www.youtube.com/watch?v=aaaaaaaaaaa"
	if err := validateClientMessage(ClientMessage{Type: "play", Track: &bad}); err == nil {
		t.Fatal("mismatched source id accepted")
	}
}

func TestVideoWebsocketPermissionsAndQueue(t *testing.T) {
	videoTestDatabase(t)
	const room int64 = 90002
	cache.ChatCache.ClearChat(room)
	t.Cleanup(func() { cache.ChatCache.ClearChat(room) })
	cache.ChatCache.AddSong(room, &utils.PlayerCache{TrackID: "dQw4w9WgXcQ", URL: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", Platform: utils.YouTube})
	track := &TrackData{ID: "dQw4w9WgXcQ", Title: "Video", URL: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", Platform: utils.YouTube, IsVideo: true, Ready: true, AudioURL: "/fake", VideoURL: "/fake"}
	for _, tc := range []struct {
		name                                string
		user                                int64
		active, write, play, control, force bool
		want                                string
	}{
		{name: "anonymous", active: true, write: true, play: true, want: "authentication"},
		{name: "inactive session", user: 2, write: true, play: true, want: "Use this session"},
		{name: "no write access", user: 2, active: true, play: true, want: "Allow bot messages"},
		{name: "restricted play", user: 2, active: true, write: true, want: "Play mode"},
		{name: "force requires control", user: 2, active: true, write: true, play: true, force: true, want: "force play"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := voiceTestClient(room, tc.user, false)
			client.sessionActive = tc.active
			client.AllowsWriteToPM = tc.write
			client.CanPlay = tc.play
			client.CanControl = tc.control
			handleClientMessage(nil, client, ClientMessage{Type: "enqueue", Track: track, Force: tc.force})
			select {
			case raw := <-client.outbox:
				if !strings.Contains(raw, tc.want) {
					t.Fatalf("wrong rejection: %s", raw)
				}
			default:
				t.Fatal("no permission error")
			}
			if cache.ChatCache.GetQueueLength(room) != 1 {
				t.Fatal("denied request mutated queue")
			}
		})
	}
	client := voiceTestClient(room, 2, false)
	client.sessionActive = true
	client.AllowsWriteToPM = true
	client.CanPlay = true
	handleClientMessage(nil, client, ClientMessage{Type: "enqueue", Track: track})
	queue := cache.ChatCache.GetQueue(room)
	if len(queue) != 2 || !queue[1].IsVideo || queue[1].FilePath != "" {
		t.Fatalf("video not safely queued alongside audio: %+v", queue)
	}
	state := Manager.GetRoomStateData(nil, room)
	if len(state.Queue) != 1 || !state.Queue[0].IsVideo || state.Queue[0].Ready || state.Queue[0].VideoURL != "" {
		t.Fatalf("wrong queue snapshot: %+v", state.Queue)
	}
	handleClientMessage(nil, client, ClientMessage{Type: "enqueue", Track: track})
	if cache.ChatCache.GetQueueLength(room) != 2 {
		t.Fatal("duplicate video was queued")
	}
}

func TestVideoRoomReadinessSeparatesSameSourceModes(t *testing.T) {
	videoTestDatabase(t)
	const room int64 = 90003
	cache.ChatCache.ClearChat(room)
	t.Cleanup(func() { cache.ChatCache.ClearChat(room) })
	cache.ChatCache.AddSong(room, &utils.PlayerCache{TrackID: "dQw4w9WgXcQ", FilePath: "video.mp4", IsVideo: true})
	r := Manager.getOrCreate(nil, room)
	r.mu.Lock()
	r.currentTrackID = "dQw4w9WgXcQ"
	r.currentTrackVideo = false
	r.Status = "playing"
	r.ServerTime = time.Now().UnixMilli()
	r.mu.Unlock()
	state := Manager.GetRoomStateData(nil, room)
	if state.Track.Ready || state.Track.AudioURL != "" || state.Track.VideoURL != "" || state.Playback.Status != "loading" {
		t.Fatalf("audio state marked video ready: %+v", state)
	}
	r.mu.Lock()
	r.currentTrackVideo = true
	r.mu.Unlock()
	state = Manager.GetRoomStateData(nil, room)
	if !state.Track.Ready || !state.Track.IsVideo || state.Track.VideoURL == "" || state.Track.AudioURL != state.Track.VideoURL || !strings.Contains(state.Track.VideoURL, "media=video") {
		t.Fatalf("ready video lacks media contract: %+v", state.Track)
	}
	raw, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(raw, []byte(`"isVideo":true`)) || !bytes.Contains(raw, []byte(`"videoUrl":`)) {
		t.Fatalf("missing JSON fields: %s", raw)
	}
}

func TestRealVideoStreamRangesAndModeCache(t *testing.T) {
	for _, name := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(name); err != nil {
			t.Skipf("%s required: %v", name, err)
		}
	}
	videoTestDatabase(t)
	const room int64 = 90004
	cache.ChatCache.ClearChat(room)
	t.Cleanup(func() { cache.ChatCache.ClearChat(room) })
	dir := t.TempDir()
	video := filepath.Join(dir, "video.mp4")
	audio := filepath.Join(dir, "audio.m4a")
	if out, err := exec.Command("ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=green:s=64x64:r=10", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "0.3", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", video).CombinedOutput(); err != nil {
		t.Fatalf("generate real MP4: %v %s", err, out)
	}
	if out, err := exec.Command("ffmpeg", "-v", "error", "-y", "-i", video, "-vn", "-c:a", "copy", audio).CombinedOutput(); err != nil {
		t.Fatalf("extract audio: %v %s", err, out)
	}
	if err := downloader.ValidateVideoFile(video); err != nil {
		t.Fatal(err)
	}
	cache.ChatCache.AddSongs(room, []*utils.PlayerCache{{TrackID: "same", FilePath: audio}, {TrackID: "same", FilePath: video, IsVideo: true}})
	base := fmt.Sprintf("/stream?chat_id=%d&track_id=same", room)
	request := func(method, mode string, headers map[string]string) *httptest.ResponseRecorder {
		target := base
		if mode != "" {
			target += "&media=" + url.QueryEscape(mode)
		}
		req := httptest.NewRequest(method, target, nil)
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		streamHandler(w, req)
		return w
	}
	audioData, err := os.ReadFile(audio)
	if err != nil {
		t.Fatal(err)
	}
	videoData, err := os.ReadFile(video)
	if err != nil {
		t.Fatal(err)
	}
	a := request(http.MethodGet, "audio", nil)
	v := request(http.MethodGet, "video", nil)
	legacy := request(http.MethodGet, "", nil)
	if a.Code != 200 || !bytes.Equal(a.Body.Bytes(), audioData) || !bytes.Equal(legacy.Body.Bytes(), audioData) {
		t.Fatalf("audio variant wrong: %d", a.Code)
	}
	if v.Code != 200 || !bytes.Equal(v.Body.Bytes(), videoData) || v.Header().Get("Content-Type") != "video/mp4" {
		t.Fatalf("video variant MIME/body: %d %s", v.Code, v.Header())
	}
	if a.Header().Get("ETag") == v.Header().Get("ETag") || v.Header().Get("Cache-Control") != "private, no-cache" {
		t.Fatal("audio/video cache isolation missing")
	}
	part := request(http.MethodGet, "video", map[string]string{"Range": "bytes=0-63"})
	if part.Code != http.StatusPartialContent || !bytes.Equal(part.Body.Bytes(), videoData[:64]) || part.Header().Get("Content-Range") != fmt.Sprintf("bytes 0-63/%d", len(videoData)) {
		t.Fatalf("invalid video byte range: %d %s", part.Code, part.Header())
	}
	head := request(http.MethodHead, "video", nil)
	if head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Content-Length") != fmt.Sprint(len(videoData)) {
		t.Fatalf("invalid HEAD: %d %s", head.Code, head.Header())
	}
	conditional := request(http.MethodGet, "video", map[string]string{"If-None-Match": v.Header().Get("ETag")})
	if conditional.Code != http.StatusNotModified {
		t.Fatalf("ETag not revalidated: %d", conditional.Code)
	}
	switched := request(http.MethodGet, "video", map[string]string{"If-None-Match": a.Header().Get("ETag")})
	if switched.Code != 200 || !bytes.Equal(switched.Body.Bytes(), videoData) {
		t.Fatal("audio validator shadowed video")
	}
	staleRange := request(http.MethodGet, "video", map[string]string{"Range": "bytes=0-63", "If-Range": a.Header().Get("ETag")})
	if staleRange.Code != 200 {
		t.Fatalf("cross-mode If-Range: %d", staleRange.Code)
	}
	// Exercise the actual audio-to-video playback transition with the same source
	// ID, not only the serialization and HTTP helpers in isolation.
	cache.ChatCache.RemoveCurrentSong(room)
	current := cache.ChatCache.GetPlayingTrack(room)
	if err := PlayTrackWithMessage(nil, nil, room, current); err != nil {
		t.Fatal(err)
	}
	state := Manager.GetRoomStateData(nil, room)
	if state.Track == nil || !state.Track.IsVideo || !state.Track.Ready || state.Track.VideoURL == "" || state.Track.AudioURL != state.Track.VideoURL {
		t.Fatalf("real media playback lost video: %+v", state.Track)
	}
	served := httptest.NewRecorder()
	streamHandler(served, httptest.NewRequest(http.MethodGet, state.Track.VideoURL, nil))
	if served.Code != 200 || !bytes.Equal(served.Body.Bytes(), videoData) {
		t.Fatal("playback state stream URL did not serve actual video")
	}
	t.Cleanup(func() { StopPlayback(nil, room) })
	invalid := request(http.MethodGet, "unsupported", nil)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid media mode accepted: %d", invalid.Code)
	}
}
