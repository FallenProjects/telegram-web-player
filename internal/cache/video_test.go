package cache

import (
	"ashokshau/tg-web/internal/utils"
	"testing"
)

func TestVideoModeCacheIsolation(t *testing.T) {
	c := newChatCacher()
	const room int64 = -481
	c.AddSong(room, &utils.PlayerCache{TrackID: "same", FilePath: "audio.m4a"})
	c.AddSong(room, &utils.PlayerCache{TrackID: "same", FilePath: "video.mp4", IsVideo: true})
	if got := c.GetTrackIfExists(room, "same", true); got == nil || !got.IsVideo || got.FilePath != "video.mp4" {
		t.Fatalf("video lookup: %+v", got)
	}
	if got := c.GetTrackIfExists(room, "same", false); got == nil || got.IsVideo || got.FilePath != "audio.m4a" {
		t.Fatalf("audio lookup: %+v", got)
	}
	if c.UpdatePlayingMedia(room, "same", "stale-video.mp4", 25, true) {
		t.Fatal("video completion overwrote current audio")
	}
	if !c.UpdatePlayingMedia(room, "same", "new-audio.m4a", 25, false) {
		t.Fatal("audio completion rejected")
	}
	c.RemoveCurrentSong(room)
	if c.UpdatePlayingMedia(room, "same", "stale-audio.m4a", 25, false) {
		t.Fatal("audio completion overwrote current video")
	}
	if !c.UpdatePlayingMedia(room, "same", "new-video.mp4", 25, true) {
		t.Fatal("video completion rejected")
	}
	got := c.GetPlayingTrack(room)
	got.IsVideo = false
	if !c.GetPlayingTrack(room).IsVideo {
		t.Fatal("snapshot mutation changed cache")
	}
}

func TestMoveDuplicateSourceByQueueIndex(t *testing.T) {
	c := newChatCacher()
	const room int64 = -482
	c.AddSongs(room, []*utils.PlayerCache{{TrackID: "current"}, {TrackID: "same"}, {TrackID: "other"}, {TrackID: "same", IsVideo: true}})
	if !c.MoveTrackToFront(room, "same", 3) {
		t.Fatal("video selection failed")
	}
	q := c.GetQueue(room)
	if !q[1].IsVideo || q[2].IsVideo || q[2].TrackID != "same" {
		t.Fatalf("wrong variant moved: %+v", q)
	}
}
