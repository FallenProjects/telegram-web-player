package utils

import (
	"strings"
	"testing"
)

func TestPlayNowCallbackKeepsVideoModeAndTelegramLimit(t *testing.T) {
	for _, id := range []string{"dQw4w9WgXcQ", strings.Repeat("telegram-remote-file-id", 10)} {
		audio, video := PlayNowCallbackData(id, false), PlayNowCallbackData(id, true)
		if audio == video || len(audio) > 64 || len(video) > 64 || !strings.HasPrefix(video, "play_now_") {
			t.Fatalf("callback mode/size mismatch: %q %q", audio, video)
		}
		if PlayNowCallbackData(id) != audio {
			t.Fatal("legacy audio callback changed")
		}
		if PlayNowCallbackData(id, true) != video {
			t.Fatal("video callback unstable")
		}
	}
}
