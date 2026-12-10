package downloader

import (
	"ashokshau/tg-web/internal/utils"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

const UnsupportedVideoSource = "Video playback supports YouTube links/searches and Telegram video or video-note replies only. Audio-only platforms are not supported for video."

var videoIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)

// IsYouTubeURL checks the parsed authority, not a substring or a client-supplied platform.
func IsYouTubeURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil || u.Port() != "" {
		return false
	}
	switch strings.ToLower(u.Hostname()) {
	case "youtube.com", "www.youtube.com", "music.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be":
		return true
	}
	return false
}

// ValidateVideoSource is used before queueing and again at the download boundary.
// Telegram files are accepted only by the trusted native-message command path.
func ValidateVideoSource(platform, rawURL, id string) error {
	if platform != utils.YouTube || !videoIDPattern.MatchString(id) || !IsYouTubeURL(rawURL) {
		return errors.New(UnsupportedVideoSource)
	}
	u, _ := url.Parse(rawURL)
	var sourceID string
	if strings.EqualFold(u.Hostname(), "youtu.be") || strings.EqualFold(u.Hostname(), "www.youtu.be") {
		sourceID = strings.TrimPrefix(u.Path, "/")
	} else if u.Path == "/watch" {
		sourceID = u.Query().Get("v")
	} else {
		parts := strings.Split(strings.Trim(u.Path, "/"), "/")
		if len(parts) == 2 && (parts[0] == "shorts" || parts[0] == "embed" || parts[0] == "live") {
			sourceID = parts[1]
		}
	}
	if sourceID != id {
		return errors.New("Video source URL does not match the requested YouTube video ID.")
	}
	return nil
}

// ValidateVideoFile rejects audio-only/empty downloader results instead of advertising
// them as playable video. Probe only local files; never let ffprobe fetch URLs.
func ValidateVideoFile(path string) error {
	if path == "" || strings.Contains(path, "://") {
		return errors.New("video download did not produce a local media file")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "v:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", path).Output()
	if err != nil {
		return fmt.Errorf("verify downloaded video: %w", err)
	}
	if strings.TrimSpace(string(out)) != "video" {
		return errors.New("downloaded media has no video stream")
	}
	return nil
}
