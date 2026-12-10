package bot

import (
	"ashokshau/tg-web/internal/cache"
	"errors"
	td "github.com/AshokShau/gotdbot"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"unsafe"
)

func TestVPlayCommandRegistrationAndHelp(t *testing.T) {
	tree, err := parser.ParseFile(token.NewFileSet(), "load.go", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	registered := false
	ast.Inspect(tree, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok || len(call.Args) != 2 {
			return true
		}
		name, ok := call.Fun.(*ast.Ident)
		if !ok || name.Name != "register" {
			return true
		}
		command, ok := call.Args[0].(*ast.BasicLit)
		if !ok {
			return true
		}
		value, _ := strconv.Unquote(command.Value)
		if value != "vplay" {
			return true
		}
		handler, ok := call.Args[1].(*ast.Ident)
		registered = ok && handler.Name == "vPlayHandler"
		return true
	})
	if !registered {
		t.Fatal("/vplay is not registered to real video handler")
	}
	for _, path := range []string{"help.go", "menu_widget.go"} {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(data), "vplay") {
			t.Errorf("/vplay missing from %s", path)
		}
	}
}

func TestVPlayUsesSamePermissionGateAsPlay(t *testing.T) {
	const room int64 = -90005
	// A cached bot admin without CanManageChat must be rejected by both real
	// command handlers before any search, download, or database mutation.
	cache.AdminCache.Set("admins:"+strconv.FormatInt(room, 10), []*td.ChatMember{{MemberId: &td.MessageSenderUser{UserId: 0}, Status: &td.ChatMemberStatusAdministrator{Rights: &td.ChatAdministratorRights{CanManageChat: false}}}})
	t.Cleanup(func() { cache.ClearAdminCache(room); cache.ChatCache.ClearChat(room) })
	client := &td.Client{}
	// Mark the transport closed so permission-error replies return ErrClientClosed
	// without initializing TDLib or sending any external request. The dependency
	// has no exported constructor for a disconnected test client.
	closing := reflect.ValueOf(client).Elem().FieldByName("closing")
	(*atomic.Bool)(unsafe.Pointer(closing.UnsafeAddr())).Store(true)
	msg := &td.Message{ChatId: room, SenderId: &td.MessageSenderUser{UserId: 42}}
	for _, handler := range []struct {
		name string
		run  func(*td.Client, *td.Message) error
	}{{"play", playHandler}, {"vplay", vPlayHandler}} {
		t.Run(handler.name, func(t *testing.T) {
			if err := handler.run(client, msg); !errors.Is(err, td.EndGroups) {
				t.Fatalf("permission denial = %v", err)
			}
			if cache.ChatCache.GetQueueLength(room) != 0 {
				t.Fatal("denied command mutated queue")
			}
		})
	}
}

func TestVPlayNativeMediaSelection(t *testing.T) {
	for _, tc := range []struct {
		name    string
		content td.MessageContent
		want    bool
	}{
		{"video", &td.MessageVideo{Video: &td.Video{}}, true},
		{"video note", &td.MessageVideoNote{VideoNote: &td.VideoNote{}}, true},
		{"audio", &td.MessageAudio{Audio: &td.Audio{}}, false},
		{"voice", &td.MessageVoiceNote{VoiceNote: &td.VoiceNote{}}, false},
		{"text", &td.MessageText{}, false},
		{"empty video", &td.MessageVideo{}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := isVideoMedia(&td.Message{Content: tc.content}); got != tc.want {
				t.Fatalf("isVideoMedia=%v want %v", got, tc.want)
			}
		})
	}
}
