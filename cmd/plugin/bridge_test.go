package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
)

func TestDataDirEnvOverrideAndFallback(t *testing.T) {
	t.Setenv(dataDirEnv, "  /tmp/sentinel-data  ")
	if got := dataDir(); got != "/tmp/sentinel-data" {
		t.Fatalf("dataDir() = %q, want trimmed env value", got)
	}
	t.Setenv(dataDirEnv, "")
	if got := dataDir(); got != defaultDir {
		t.Fatalf("dataDir() fallback = %q, want %q", got, defaultDir)
	}
}

func TestRoutePaths(t *testing.T) {
	if apiPath != "/v0/management/sentinel/api" {
		t.Fatalf("apiPath = %q", apiPath)
	}
	if v8APIPath != "/v8/management/plugin-routes/cpa-codex-sentinel/sentinel/api" {
		t.Fatalf("v8APIPath = %q", v8APIPath)
	}
	if resourcePath != "/v0/resource/plugins/cpa-codex-sentinel/index.html" {
		t.Fatalf("resourcePath = %q", resourcePath)
	}

	for _, path := range []string{apiPath, v8APIPath} {
		if !isAPIRequest(http.MethodPost, path) {
			t.Fatalf("POST %s should match API route", path)
		}
		if isAPIRequest(http.MethodGet, path) {
			t.Fatalf("GET %s must not match API route", path)
		}
	}
	if isAPIRequest(http.MethodPost, "/v0/management/plugins/cpa-codex-sentinel/api") {
		t.Fatal("unregistered v0 plugin route must not match")
	}

	if !isResourceRequest(http.MethodGet, resourcePath) {
		t.Fatal("GET resource path should match resource route")
	}
	if isResourceRequest(http.MethodGet, "/v0/resource/plugins/other/index.html") {
		t.Fatal("resource path of another plugin must not match")
	}
	if isResourceRequest(http.MethodPost, resourcePath) {
		t.Fatal("POST resource path must not match resource route")
	}
}

func TestManagementRegistrationUsesExactMenuAndV8Route(t *testing.T) {
	payload := managementRegistrationPayload()
	if len(payload.Routes) != 1 {
		t.Fatalf("routes = %#v", payload.Routes)
	}
	route := payload.Routes[0]
	if route.Method != http.MethodPost || route.Path != "/sentinel/api" {
		t.Fatalf("route = %#v, want POST /sentinel/api", route)
	}
	if len(payload.Resources) != 1 {
		t.Fatalf("resources = %#v", payload.Resources)
	}
	resource := payload.Resources[0]
	if resource.Path != "/index.html" {
		t.Fatalf("resource path = %q, want /index.html", resource.Path)
	}
	if resource.Menu != "Codex 智能巡检" {
		t.Fatalf("menu = %q, want Codex 智能巡检", resource.Menu)
	}
}

func TestRegistrationPayload(t *testing.T) {
	payload := registrationPayload()
	if payload.SchemaVersion != 6 {
		t.Fatalf("schema_version = %d, want 6", payload.SchemaVersion)
	}
	if !payload.Capabilities.ManagementAPI {
		t.Fatal("management_api capability must be true")
	}
	if payload.Metadata.Name == "" || payload.Metadata.Version == "" ||
		payload.Metadata.Author == "" || payload.Metadata.GitHubRepository == "" {
		t.Fatalf("host validPlugin requires non-empty metadata: %#v", payload.Metadata)
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{`"schema_version":6`, `"management_api":true`, `"ConfigFields":[]`} {
		if !strings.Contains(string(raw), token) {
			t.Fatalf("registration JSON %s missing %s", raw, token)
		}
	}
}

func TestManagementResponseFromApp(t *testing.T) {
	resp := managementResponseFromApp(0, " text/html ", []byte("<html>"), defaultType)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status 0 -> %d, want 200", resp.StatusCode)
	}
	if got := resp.Headers.Get("Content-Type"); got != "text/html" {
		t.Fatalf("content-type = %q, want trimmed app value", got)
	}
	if string(resp.Body) != "<html>" {
		t.Fatalf("body = %q", resp.Body)
	}

	resp = managementResponseFromApp(418, "", []byte("teapot"), defaultType)
	if resp.StatusCode != http.StatusTeapot {
		t.Fatalf("status = %d, want 418", resp.StatusCode)
	}
	if got := resp.Headers.Get("Content-Type"); got != defaultType {
		t.Fatalf("default content-type = %q, want %q", got, defaultType)
	}

	resp = managementResponseFromApp(999, "x", nil, defaultType)
	if resp.StatusCode != http.StatusInternalServerError {
		t.Fatalf("invalid status -> %d, want 500", resp.StatusCode)
	}
}

func TestHostCallErrorStatus(t *testing.T) {
	err := error(&hostCallError{Code: "rate_limited", Message: "slow down", HTTPStatus: http.StatusTooManyRequests})
	if err.Error() != "rate_limited: slow down" {
		t.Fatalf("Error() = %q", err.Error())
	}
	var statusCoder interface{ StatusCode() int }
	if !errors.As(err, &statusCoder) || statusCoder.StatusCode() != http.StatusTooManyRequests {
		t.Fatalf("status = %v, want 429", statusCoder)
	}
	var codeCoder interface{ ErrorCode() string }
	if !errors.As(err, &codeCoder) || codeCoder.ErrorCode() != "rate_limited" {
		t.Fatalf("code = %v, want rate_limited", codeCoder)
	}
}

func TestEnvelopeEncoding(t *testing.T) {
	raw := okEnvelope(map[string]string{"ok": "yes"})
	var env envelope
	if err := json.Unmarshal(raw, &env); err != nil {
		t.Fatal(err)
	}
	if !env.OK || env.Error != nil {
		t.Fatalf("ok envelope = %s", raw)
	}
	var result map[string]string
	if err := json.Unmarshal(env.Result, &result); err != nil || result["ok"] != "yes" {
		t.Fatalf("result = %s err = %v", env.Result, err)
	}

	raw = errorEnvelope("bad_request", "missing op", http.StatusBadRequest)
	env = envelope{}
	if err := json.Unmarshal(raw, &env); err != nil {
		t.Fatal(err)
	}
	if env.OK || env.Error == nil || env.Error.HTTPStatus != http.StatusBadRequest {
		t.Fatalf("error envelope = %s", raw)
	}
}

func TestMarshalHostRequest(t *testing.T) {
	raw, err := marshalHostRequest(nil)
	if err != nil || string(raw) != "{}" {
		t.Fatalf("nil request = %s err = %v, want {}", raw, err)
	}
	raw, err = marshalHostRequest(json.RawMessage(" "))
	if err != nil || string(raw) != "{}" {
		t.Fatalf("empty raw request = %s err = %v, want {}", raw, err)
	}
	raw, err = marshalHostRequest(map[string]string{"auth_id": "a"})
	if err != nil || string(raw) != `{"auth_id":"a"}` {
		t.Fatalf("map request = %s err = %v", raw, err)
	}
}
