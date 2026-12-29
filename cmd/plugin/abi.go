//go:build cgo

// C ABI bridge between CLIProxyAPI and the Codex Sentinel app. Build with
// -buildmode=c-shared and cgo enabled.
package main

/*
#include <stdint.h>
#include <stdlib.h>

typedef struct {
	void* ptr;
	size_t len;
} cliproxy_buffer;

typedef int (*cliproxy_host_call_fn)(void*, const char*, const uint8_t*, size_t, cliproxy_buffer*);
typedef void (*cliproxy_host_free_fn)(void*, size_t);

typedef struct {
	uint32_t abi_version;
	void* host_ctx;
	cliproxy_host_call_fn call;
	cliproxy_host_free_fn free_buffer;
} cliproxy_host_api;

typedef int (*cliproxy_plugin_call_fn)(char*, uint8_t*, size_t, cliproxy_buffer*);
typedef void (*cliproxy_plugin_free_fn)(void*, size_t);
typedef void (*cliproxy_plugin_shutdown_fn)(void);

typedef struct {
	uint32_t abi_version;
	cliproxy_plugin_call_fn call;
	cliproxy_plugin_free_fn free_buffer;
	cliproxy_plugin_shutdown_fn shutdown;
} cliproxy_plugin_api;

extern int cliproxyPluginCall(char*, uint8_t*, size_t, cliproxy_buffer*);
extern void cliproxyPluginFree(void*, size_t);
extern void cliproxyPluginShutdown(void);

static const cliproxy_host_api* stored_host;

static void store_host_api(const cliproxy_host_api* host) {
	stored_host = host;
}

static void clear_host_api(void) {
	stored_host = NULL;
}

static int call_host_api(const char* method, const uint8_t* request, size_t request_len, cliproxy_buffer* response) {
	if (stored_host == NULL || stored_host->call == NULL) {
		return 1;
	}
	return stored_host->call(stored_host->host_ctx, method, request, request_len, response);
}

static void free_host_buffer(void* ptr, size_t len) {
	if (stored_host != NULL && stored_host->free_buffer != NULL && ptr != NULL) {
		stored_host->free_buffer(ptr, len);
	}
}
*/
import "C"

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"unsafe"

	"cpa-plugin-codex-sentinel/internal/sentinel"
)

var (
	// appMu guards the single App instance. Handlers hold RLock while calling
	// the app; open/close hold Lock so no handler runs during close and a
	// reconfigure cannot create a second set of workers.
	appMu      sync.RWMutex
	currentApp *sentinel.App
	currentDir string
)

//export cliproxy_plugin_init
func cliproxy_plugin_init(host *C.cliproxy_host_api, plugin *C.cliproxy_plugin_api) (rc C.int) {
	defer func() {
		if recover() != nil {
			logPanic("cliproxy_plugin_init")
			rc = 1
		}
	}()
	if host == nil || plugin == nil {
		return 1
	}
	if uint32(host.abi_version) != abiVersion || host.call == nil || host.free_buffer == nil {
		return 1
	}
	C.store_host_api(host)
	plugin.abi_version = C.uint32_t(abiVersion)
	plugin.call = C.cliproxy_plugin_call_fn(C.cliproxyPluginCall)
	plugin.free_buffer = C.cliproxy_plugin_free_fn(C.cliproxyPluginFree)
	plugin.shutdown = C.cliproxy_plugin_shutdown_fn(C.cliproxyPluginShutdown)
	return 0
}

//export cliproxyPluginCall
func cliproxyPluginCall(method *C.char, request *C.uint8_t, requestLen C.size_t, response *C.cliproxy_buffer) (rc C.int) {
	if response == nil {
		return 1
	}
	response.ptr = nil
	response.len = 0
	defer func() {
		if recover() != nil {
			logPanic("cliproxyPluginCall")
			writeResponse(response, errorEnvelope("plugin_panic", "plugin panic", http.StatusInternalServerError))
			rc = 1
		}
	}()
	if method == nil {
		writeResponse(response, errorEnvelope("invalid_method", "method is required", http.StatusBadRequest))
		return 1
	}
	var body []byte
	if request != nil && requestLen > 0 {
		body = C.GoBytes(unsafe.Pointer(request), C.int(requestLen))
	}
	raw := handleMethod(C.GoString(method), body)
	if len(raw) == 0 {
		raw = errorEnvelope("encode_failed", "empty plugin response", http.StatusInternalServerError)
	}
	writeResponse(response, raw)
	return 0
}

//export cliproxyPluginFree
func cliproxyPluginFree(ptr unsafe.Pointer, _ C.size_t) {
	if ptr != nil {
		C.free(ptr)
	}
}

//export cliproxyPluginShutdown
func cliproxyPluginShutdown() {
	defer func() {
		if recover() != nil {
			logPanic("cliproxyPluginShutdown")
		}
	}()
	closeApp()
	C.clear_host_api()
}

func writeResponse(response *C.cliproxy_buffer, raw []byte) {
	if response == nil || len(raw) == 0 {
		return
	}
	ptr := C.CBytes(raw)
	if ptr == nil {
		return
	}
	response.ptr = ptr
	response.len = C.size_t(len(raw))
}

func logPanic(where string) {
	fmt.Fprintf(os.Stderr, "%s: panic in %s\n", pluginID, where)
}

// callHost performs one plugin-to-host ABI call. It never adds, caches, or
// reuses host_callback_id: background calls stay independent of the request
// that triggered them.
func callHost(method string, request any, result any) (err error) {
	defer func() {
		if recover() != nil {
			logPanic("callHost")
			err = fmt.Errorf("host call %s panicked", method)
		}
	}()
	rawRequest, errMarshal := marshalHostRequest(request)
	if errMarshal != nil {
		return fmt.Errorf("marshal host request %s: %w", method, errMarshal)
	}
	cMethod := C.CString(method)
	defer C.free(unsafe.Pointer(cMethod))

	var requestPtr *C.uint8_t
	if len(rawRequest) > 0 {
		payload := C.CBytes(rawRequest)
		if payload == nil {
			return fmt.Errorf("allocate host request %s", method)
		}
		defer C.free(payload)
		requestPtr = (*C.uint8_t)(payload)
	}

	var response C.cliproxy_buffer
	code := C.call_host_api(cMethod, requestPtr, C.size_t(len(rawRequest)), &response)
	var rawResponse []byte
	if response.ptr != nil && response.len > 0 {
		rawResponse = C.GoBytes(response.ptr, C.int(response.len))
	}
	if response.ptr != nil {
		C.free_host_buffer(response.ptr, response.len)
	}
	if len(rawResponse) == 0 {
		return fmt.Errorf("host call %s returned no response (code %d)", method, int(code))
	}

	var env envelope
	if errUnmarshal := json.Unmarshal(rawResponse, &env); errUnmarshal != nil {
		return fmt.Errorf("decode host call %s envelope: %w", method, errUnmarshal)
	}
	if !env.OK {
		if env.Error != nil {
			return &hostCallError{
				Code:       strings.TrimSpace(env.Error.Code),
				Message:    strings.TrimSpace(env.Error.Message),
				HTTPStatus: env.Error.HTTPStatus,
			}
		}
		return &hostCallError{Code: "host_call_failed", Message: "host call " + method + " failed"}
	}
	if code != 0 {
		return fmt.Errorf("host call %s returned code %d", method, int(code))
	}
	if result == nil || len(env.Result) == 0 {
		return nil
	}
	if errUnmarshal := json.Unmarshal(env.Result, result); errUnmarshal != nil {
		return fmt.Errorf("decode host call %s result: %w", method, errUnmarshal)
	}
	return nil
}

func openApp(dir string) (app *sentinel.App, err error) {
	defer func() {
		if recover() != nil {
			logPanic("sentinel.Open")
			app = nil
			err = fmt.Errorf("sentinel.Open panicked")
		}
	}()
	return sentinel.Open(dir, callHost)
}

func closeApp() {
	appMu.Lock()
	defer appMu.Unlock()
	if currentApp == nil {
		return
	}
	app := currentApp
	currentApp = nil
	currentDir = ""
	closeOnce(app)
}

func closeOnce(app *sentinel.App) {
	defer func() {
		if recover() != nil {
			logPanic("App.Close")
		}
	}()
	app.Close()
}

// ensureApp opens the single app instance for dir. Reconfigure and register
// share this path so repeated RPCs never create duplicate workers.
func ensureApp() (*sentinel.App, error) {
	dir := dataDir()
	appMu.RLock()
	if currentApp != nil && currentDir == dir {
		app := currentApp
		appMu.RUnlock()
		return app, nil
	}
	appMu.RUnlock()

	appMu.Lock()
	defer appMu.Unlock()
	if currentApp != nil && currentDir == dir {
		return currentApp, nil
	}
	if currentApp != nil {
		previous := currentApp
		currentApp = nil
		currentDir = ""
		closeOnce(previous)
	}
	app, errOpen := openApp(dir)
	if errOpen != nil {
		return nil, errOpen
	}
	currentApp = app
	currentDir = dir
	return app, nil
}

// callApp invokes the app while holding the handler lock. A panicking handler
// becomes a 500 JSON response instead of crossing the C ABI into the host.
func callApp(method string, body []byte) (status int, contentType string, responseBody []byte) {
	appMu.RLock()
	app := currentApp
	if app == nil {
		appMu.RUnlock()
		return http.StatusServiceUnavailable, defaultType, []byte(`{"error":"plugin not initialized"}`)
	}
	defer appMu.RUnlock()
	defer func() {
		if recover() != nil {
			logPanic("App.Handle(" + method + ")")
			status = http.StatusInternalServerError
			contentType = defaultType
			responseBody = []byte(`{"error":"internal error"}`)
		}
	}()
	var raw []byte
	status, contentType, raw = app.Handle(method, body)
	if raw != nil {
		responseBody = append([]byte(nil), raw...)
	}
	return status, contentType, responseBody
}

func handleMethod(method string, request []byte) []byte {
	switch strings.TrimSpace(method) {
	case "plugin.register", "plugin.reconfigure":
		if _, errOpen := ensureApp(); errOpen != nil {
			return errorEnvelope("plugin_init_failed", errOpen.Error(), http.StatusInternalServerError)
		}
		return okEnvelope(registrationPayload())
	case "plugin.quiesce":
		closeApp()
		return okEnvelope(struct{}{})
	case "plugin.shutdown":
		closeApp()
		C.clear_host_api()
		return okEnvelope(struct{}{})
	case "management.register":
		return okEnvelope(managementRegistrationPayload())
	case "management.handle":
		return handleManagement(request)
	default:
		return errorEnvelope("unknown_method", "unknown method: "+method, http.StatusNotFound)
	}
}

func handleManagement(request []byte) []byte {
	var req managementRequest
	if errUnmarshal := json.Unmarshal(request, &req); errUnmarshal != nil {
		return okEnvelope(jsonErrorResponse(http.StatusBadRequest, "invalid management request"))
	}
	switch {
	case isResourceRequest(req.Method, req.Path):
		status, contentType, body := callApp(http.MethodGet, nil)
		return okEnvelope(managementResponseFromApp(status, contentType, body, resourceType))
	case isAPIRequest(req.Method, req.Path):
		status, contentType, body := callApp(http.MethodPost, req.Body)
		return okEnvelope(managementResponseFromApp(status, contentType, body, defaultType))
	default:
		return okEnvelope(jsonErrorResponse(http.StatusNotFound, "route not found"))
	}
}
