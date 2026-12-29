package fingerprint

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/klauspost/compress/zstd"
)

const (
	bundleTimeout  = 10 * time.Second
	chunkTimeout   = 120 * time.Second
	maxBundleBytes = 16 << 20
	maxChunkBytes  = 128 << 20
	maxDetector    = 256 << 20
)

// Update downloads the newest reference bank from DefaultDataURLs and replaces
// the active bank and runtime cache atomically. If every source fails, or a
// downloaded bundle is invalid, Current keeps the previous bank and Update
// returns the failure. Update does not log; the caller reports attempts.
func (s *Store) Update(ctx context.Context) error {
	if s == nil {
		return errors.New("fingerprint: store unavailable")
	}
	if s.dir == "" {
		return errors.New("fingerprint: update requires a data directory")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	cachedVersion := ""
	if current := s.Current(); current != nil {
		cachedVersion = current.detectorSHA
	}
	sources := s.sources
	if len(sources) == 0 {
		sources = DefaultDataURLs
	}
	failures := make([]string, 0, len(sources))
	for _, source := range sources {
		if err := ctx.Err(); err != nil {
			return err
		}
		bank, unchanged, err := s.refreshSource(ctx, source, cachedVersion)
		if err != nil {
			failures = append(failures, fmt.Sprintf("%s (%v)", source, err))
			continue
		}
		if unchanged {
			return nil
		}
		s.current.Store(bank)
		return nil
	}
	return fmt.Errorf("fingerprint: cannot download reference data from %s", strings.Join(failures, ", "))
}

// refreshSource downloads bundle.json and, when its detector hash differs from
// cachedVersion, the zh/zstd chunk stream, validates the resulting bank, and
// writes the lmfpd-sdk cache format before returning it.
func (s *Store) refreshSource(ctx context.Context, source, cachedVersion string) (*Bank, bool, error) {
	if !strings.HasSuffix(source, "/") {
		source += "/"
	}
	bundleBytes, err := s.download(ctx, source+"bundle.json", bundleTimeout, maxBundleBytes)
	if err != nil {
		return nil, false, err
	}
	var bundle bundleInfo
	if err := json.Unmarshal(bundleBytes, &bundle); err != nil {
		return nil, false, err
	}
	if fmt.Sprint(bundle.Schema) != dataSchema || fmt.Sprint(bundle.DetectorSchema) != detectorSchema {
		return nil, false, fmt.Errorf("data schema %v/%v is not supported", bundle.Schema, bundle.DetectorSchema)
	}
	file, ok := bundle.Files[detectorFile]
	if !ok {
		return nil, false, errors.New("bundle.json does not list " + detectorFile)
	}
	if cachedVersion != "" && strings.EqualFold(file.SHA256, cachedVersion) {
		return nil, true, nil
	}
	if len(file.SHA256) != 64 || len(file.Parts) > 128 {
		return nil, false, errors.New("invalid detector manifest")
	}
	if len(file.Parts) == 0 {
		return nil, false, errors.New("bundle.json lists no detector chunks")
	}
	var compressed []byte
	for _, part := range file.Parts {
		chunk, err := s.download(ctx, source+"chunks/"+part, chunkTimeout, maxChunkBytes)
		if err != nil {
			return nil, false, err
		}
		if len(compressed)+len(chunk) > maxChunkBytes {
			return nil, false, errors.New("compressed reference exceeds limit")
		}
		compressed = append(compressed, chunk...)
	}
	decoder, err := zstd.NewReader(nil, zstd.WithDecoderConcurrency(1), zstd.WithDecoderMaxMemory(maxDetector))
	if err != nil {
		return nil, false, err
	}
	detectorBytes, decodeErr := decoder.DecodeAll(compressed, nil)
	decoder.Close()
	if decodeErr != nil {
		return nil, false, decodeErr
	}
	if file.SHA256 != "" {
		sum := sha256.Sum256(detectorBytes)
		if !strings.EqualFold(hex.EncodeToString(sum[:]), file.SHA256) {
			return nil, false, errors.New("detector checksum mismatch")
		}
	}
	bank, err := newBank(&bundle.bankInfo, detectorBytes)
	if err != nil {
		return nil, false, err
	}
	if uint64(len(bundleBytes)) > math.MaxUint32 {
		return nil, false, errors.New("bundle.json is too large")
	}
	cache := make([]byte, 4, 4+len(bundleBytes)+len(detectorBytes))
	binary.LittleEndian.PutUint32(cache, uint32(len(bundleBytes)))
	cache = append(append(cache, bundleBytes...), detectorBytes...)
	if err := writeFileAtomic(filepath.Join(s.dir, CacheFileName), cache); err != nil {
		return nil, false, err
	}
	return bank, false, nil
}

func (s *Store) download(ctx context.Context, url string, timeout time.Duration, limit int64) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	client := s.client
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("response too large")
	}
	return data, nil
}

// writeFileAtomic writes data to a temporary file in the destination directory
// and renames it into place, so a failed or interrupted update never leaves a
// partial cache file.
func writeFileAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".fingerprint-*.tmp")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(name, path); err != nil {
		return err
	}
	return nil
}
