package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"strings"
)

const (
	// The host derives the plugin ID from the shared library filename. The
	// library must be installed as cpa-codex-sentinel[-v<version>].<ext>.
	pluginID = "cpa-codex-sentinel"

	abiVersion       = 1
	rpcSchemaVersion = 6 // schema 6+ keeps raw management JSON without HTML escaping

	// Registered relative paths. The management route is exposed by the v8
	// host at /v8/management/plugin-routes/<pluginID>/sentinel/api (with the generation
	// header) and directly under /v0/management/sentinel/api. The resource route is
	// exposed at /v0/resource/plugins/<pluginID>/index.html.
	managementSubpath = "/sentinel/api"
	resourceSubpath   = "/index.html"

	apiPath      = "/v0/management" + managementSubpath
	v8APIPath    = "/v8/management/plugin-routes/" + pluginID + managementSubpath
	resourcePath = "/v0/resource/plugins/" + pluginID + resourceSubpath

	menuLabel       = "Codex 智能巡检"
	menuDescription = "Codex 智能巡检"

	dataDirEnv   = "CODEX_SENTINEL_DIR"
	defaultDir   = ".codex-sentinel"
	defaultType  = "application/json; charset=utf-8"
	resourceType = "text/html; charset=utf-8"
)

// Release builds supply the actual GitHub repository via -ldflags.
var pluginVersion = "0.5.1"
var pluginRepository = "cpa-plugin-codex-sentinel"
var pluginAuthor = "Codex Sentinel contributors"

const fallbackErrorEnvelope = `{"ok":false,"error":{"code":"encode_failed","message":"encode response"}}`

type envelope struct {
	OK     bool            `json:"ok"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  *envelopeError  `json:"error,omitempty"`
}

type envelopeError struct {
	Code       string `json:"code"`
	Message    string `json:"message"`
	HTTPStatus int    `json:"http_status,omitempty"`
}

// hostCallError preserves the host callback error contract. Callers can read
// the HTTP status through StatusCode() or the machine code through ErrorCode().
type hostCallError struct {
	Code       string
	Message    string
	HTTPStatus int
}

func (e *hostCallError) Error() string {
	if e == nil {
		return ""
	}
	switch {
	case e.Code != "" && e.Message != "":
		return e.Code + ": " + e.Message
	case e.Message != "":
		return e.Message
	case e.Code != "":
		return e.Code
	default:
		return "host call failed"
	}
}

func (e *hostCallError) ErrorCode() string {
	if e == nil {
		return ""
	}
	return e.Code
}

func (e *hostCallError) StatusCode() int {
	if e == nil {
		return 0
	}
	return e.HTTPStatus
}

type managementRequest struct {
	Method string
	Path   string
	Body   []byte
}

type managementResponse struct {
	StatusCode int         `json:"StatusCode"`
	Headers    http.Header `json:"Headers,omitempty"`
	Body       []byte      `json:"Body,omitempty"`
}

type managementRoute struct {
	Method      string `json:"Method"`
	Path        string `json:"Path"`
	Menu        string `json:"Menu,omitempty"`
	Description string `json:"Description"`
}

type managementResource struct {
	Path        string `json:"Path"`
	Menu        string `json:"Menu"`
	Description string `json:"Description"`
}

type managementRegistration struct {
	Routes    []managementRoute    `json:"routes,omitempty"`
	Resources []managementResource `json:"resources,omitempty"`
}

type pluginMetadata struct {
	Name             string `json:"Name"`
	Version          string `json:"Version"`
	Author           string `json:"Author"`
	GitHubRepository string `json:"GitHubRepository"`
	Logo             string `json:"Logo"`
	ConfigFields     []any  `json:"ConfigFields"`
}

type registrationCapabilities struct {
	ManagementAPI bool `json:"management_api"`
}

type registration struct {
	SchemaVersion uint32                   `json:"schema_version"`
	Metadata      pluginMetadata           `json:"metadata"`
	Capabilities  registrationCapabilities `json:"capabilities"`
}

// dataDir returns the only bridge-level setting: the plugin data directory.
// The app owns every other setting and stores them inside that directory.
func dataDir() string {
	if dir := strings.TrimSpace(os.Getenv(dataDirEnv)); dir != "" {
		return dir
	}
	return defaultDir
}

func isAPIRequest(method, path string) bool {
	if !strings.EqualFold(strings.TrimSpace(method), http.MethodPost) {
		return false
	}
	cleaned := strings.TrimRight(strings.TrimSpace(path), "/")
	return cleaned == apiPath || cleaned == v8APIPath
}

func isResourceRequest(method, path string) bool {
	if !strings.EqualFold(strings.TrimSpace(method), http.MethodGet) {
		return false
	}
	return strings.TrimRight(strings.TrimSpace(path), "/") == resourcePath
}

func jsonErrorResponse(status int, message string) managementResponse {
	body, err := json.Marshal(map[string]string{"error": message})
	if err != nil {
		body = []byte(`{"error":"internal error"}`)
	}
	return managementResponse{
		StatusCode: status,
		Headers:    http.Header{"Content-Type": {defaultType}},
		Body:       body,
	}
}

// managementResponseFromApp converts the app's HTTP-style result into a host
// ManagementResponse. Status 0 defaults to 200; invalid statuses become 500.
func managementResponseFromApp(status int, contentType string, body []byte, fallbackContentType string) managementResponse {
	switch {
	case status == 0:
		status = http.StatusOK
	case status < 100 || status > 599:
		status = http.StatusInternalServerError
	}
	contentType = strings.TrimSpace(contentType)
	if contentType == "" {
		contentType = fallbackContentType
	}
	headers := http.Header{}
	if contentType != "" {
		headers.Set("Content-Type", contentType)
	}
	return managementResponse{StatusCode: status, Headers: headers, Body: body}
}

func registrationPayload() registration {
	return registration{
		SchemaVersion: rpcSchemaVersion,
		Metadata: pluginMetadata{
			Name:             "Codex Sentinel",
			Version:          pluginVersion,
			Author:           pluginAuthor,
			GitHubRepository: pluginRepository,
			Logo:             "",
			ConfigFields:     []any{},
		},
		Capabilities: registrationCapabilities{ManagementAPI: true},
	}
}

func managementRegistrationPayload() managementRegistration {
	return managementRegistration{
		Routes: []managementRoute{{
			Method:      http.MethodPost,
			Path:        managementSubpath,
			Description: "Codex Sentinel JSON command endpoint.",
		}},
		Resources: []managementResource{{
			Path:        resourceSubpath,
			Menu:        menuLabel,
			Description: menuDescription,
		}},
	}
}

func marshalHostRequest(request any) ([]byte, error) {
	if request == nil {
		return []byte("{}"), nil
	}
	if raw, ok := request.(json.RawMessage); ok {
		if len(bytes.TrimSpace(raw)) == 0 {
			return []byte("{}"), nil
		}
		return raw, nil
	}
	return json.Marshal(request)
}

func okEnvelope(result any) []byte {
	raw, err := json.Marshal(result)
	if err != nil {
		return errorEnvelope("encode_failed", err.Error(), http.StatusInternalServerError)
	}
	data, err := json.Marshal(envelope{OK: true, Result: raw})
	if err != nil {
		return []byte(fallbackErrorEnvelope)
	}
	return data
}

func errorEnvelope(code, message string, status int) []byte {
	data, err := json.Marshal(envelope{Error: &envelopeError{Code: code, Message: message, HTTPStatus: status}})
	if err != nil {
		return []byte(fallbackErrorEnvelope)
	}
	return data
}
