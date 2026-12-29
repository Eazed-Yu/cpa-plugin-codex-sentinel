package fingerprint

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
)

// Store holds the active reference bank for a data directory and serializes
// bank updates. Open always leaves an offline embedded bank available unless
// the data directory path itself is invalid.
type Store struct {
	dir      string
	current  atomic.Pointer[Bank]
	updateMu sync.Mutex
	sources  []string
	client   *http.Client
}

// DefaultDataURLs are the upstream reference-bank sources tried in order,
// matching lmfpd-sdk: the project site and the npm data mirror.
var DefaultDataURLs = []string{
	"https://lm.ikale.io/data/",
	"https://cdn.jsdmirror.com/npm/lmfpd-data@latest/",
}

// Open opens the store for dir. A valid runtime cache (fingerprint.bin), then
// an offline unified_bank.json + shared_detector.bin pair in dir, is loaded if
// present; otherwise the embedded reference bank is used. A damaged cache or
// offline pair falls back to the embedded bank instead of making the store
// unavailable. An empty dir uses the embedded bank and disables Update.
func Open(dir string) (*Store, error) {
	if dir != "" {
		if info, err := os.Stat(dir); err == nil && !info.IsDir() {
			return nil, fmt.Errorf("fingerprint: %s is not a directory", dir)
		}
	}
	store := &Store{dir: dir, sources: DefaultDataURLs, client: http.DefaultClient}
	if dir != "" {
		if bank, err := loadCacheFile(filepath.Join(dir, CacheFileName)); err == nil {
			store.current.Store(bank)
		} else if bank, err := loadOfflineDir(dir); err == nil {
			store.current.Store(bank)
		}
	}
	if store.current.Load() == nil {
		bank, err := embeddedBank()
		if err != nil {
			return nil, err
		}
		store.current.Store(bank)
	}
	return store, nil
}

// Current returns the active reference bank. It returns nil for a nil or
// unopened Store.
func (s *Store) Current() *Bank {
	if s == nil {
		return nil
	}
	return s.current.Load()
}
