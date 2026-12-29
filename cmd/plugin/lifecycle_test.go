//go:build cgo

package main

import (
	"encoding/json"
	"testing"
)

func TestReconfigureQuiesceRollback(t *testing.T) {
	t.Setenv(dataDirEnv, t.TempDir())
	defer closeApp()
	call := func(name string) {
		t.Helper()
		var env envelope
		if json.Unmarshal(handleMethod(name, nil), &env) != nil || !env.OK {
			t.Fatalf("%s: %+v", name, env.Error)
		}
	}
	call("plugin.register")
	initial := currentApp
	if initial == nil {
		t.Fatal("not started")
	}
	for range 4 {
		call("plugin.reconfigure")
		if currentApp != initial {
			t.Fatal("reconfigure started another worker")
		}
	}
	call("plugin.quiesce")
	if currentApp != nil {
		t.Fatal("old worker still live")
	}
	call("plugin.reconfigure")
	if currentApp == nil || currentApp == initial {
		t.Fatal("rollback did not reopen")
	}
	// The unauthenticated route ignores command bytes, even if supplied by an incorrect caller.
	req, _ := json.Marshal(managementRequest{Method: "GET", Path: resourcePath, Body: []byte(`{"op":"restore"}`)})
	var env envelope
	var resp managementResponse
	if json.Unmarshal(handleManagement(req), &env) != nil || json.Unmarshal(env.Result, &resp) != nil || resp.StatusCode != 200 || resp.Headers.Get("Content-Type") != "text/html; charset=utf-8" {
		t.Fatal("unexpected public route response")
	}
}
