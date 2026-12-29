package fingerprint

import (
	"crypto/sha256"
	_ "embed"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

// The offline fallback is the fixed Dubias reference bank revision
// a948d008d14359abe101cb0945b7f27c524a62ba (built_at 2026-12-18). The same
// MIT-licensed scoring core and data format are used by lmfpd-sdk.
//
//go:embed data/shared_detector.bin
var embeddedDetector []byte

//go:embed data/models.json
var embeddedModelsJSON []byte

// License is the MIT license text shipped with the Dubias reference data. It is
// embedded so offline builds can display the attribution without a network
// request.
//
//go:embed data/LICENSE
var License string

// CompressLicense is the BSD-3-Clause license of the zstd decoder dependency.
//
//go:embed data/LICENSE.klauspost
var CompressLicense string

const (
	dataSchema     = "lmfpd-data-v1"
	detectorSchema = "shared-detector-v2"
	detectorFile   = "shared_detector.bin"
	// CacheFileName is the runtime bank cache inside the directory passed to Open.
	CacheFileName = "fingerprint.bin"
	// OfflineBankFile and OfflineDetectorFile form the optional offline bank
	// directory pair accepted by Open.
	OfflineBankFile     = "unified_bank.json"
	OfflineDetectorFile = "shared_detector.bin"
)

type modelEntry struct {
	ID            string  `json:"id"`
	DisplayName   string  `json:"display_name"`
	Family        string  `json:"family"`
	FamilyName    string  `json:"family_name"`
	ResponseCount float64 `json:"response_count"`
}

type bankInfo struct {
	BuiltAt string       `json:"built_at"`
	Models  []modelEntry `json:"models"`
}

type bundleFile struct {
	Parts  []string `json:"parts"`
	SHA256 string   `json:"sha256"`
	Bytes  int64    `json:"bytes"`
}

type bundleInfo struct {
	bankInfo
	Schema         any                   `json:"schema"`
	DetectorSchema any                   `json:"detector_schema"`
	Files          map[string]bundleFile `json:"files"`
}

// Bank is an immutable, loaded Dubias reference bank. It is safe for concurrent
// ranking. Rank results are relative to this bank only; they do not prove model
// identity.
type Bank struct {
	detector    *detector
	models      []modelEntry
	builtAt     string
	detectorSHA string
}

// Version identifies the reference data build. It is the upstream built_at
// timestamp, matching lmfpd-sdk's Detector.builtAt.
func (b *Bank) Digest() string {
	if b == nil {
		return ""
	}
	return b.detectorSHA
}
func (b *Bank) Version() string {
	if b == nil {
		return ""
	}
	return b.builtAt
}

// Models returns the model IDs in reference bank order.
func (b *Bank) Models() []string {
	if b == nil {
		return nil
	}
	models := make([]string, len(b.models))
	for i, m := range b.models {
		models[i] = m.ID
	}
	return models
}

func decodeModels(data []byte) (*bankInfo, error) {
	var info bankInfo
	if err := json.Unmarshal(data, &info); err != nil {
		return nil, err
	}
	return &info, nil
}

// newBank validates a detector against the bank metadata the same way
// lmfpd-sdk does: schema, build time, model order, and response counts must
// all agree.
func newBank(info *bankInfo, detectorBytes []byte) (*Bank, error) {
	if info == nil || info.Models == nil {
		return nil, errors.New("fingerprint: reference bank has no models")
	}
	det, err := decodeDetector(detectorBytes)
	if err != nil {
		return nil, err
	}
	matches := det.schema == detectorSchema && info.BuiltAt == det.bankBuiltAt &&
		len(info.Models) == len(det.modelIDs) && len(det.responseCounts) == len(det.modelIDs)
	for i := 0; matches && i < len(info.Models); i++ {
		matches = info.Models[i].ID == det.modelIDs[i] &&
			info.Models[i].ResponseCount == det.responseCounts[i]
	}
	if !matches {
		return nil, errors.New("fingerprint: reference bank does not match its detector")
	}
	sum := sha256.Sum256(detectorBytes)
	return &Bank{
		detector:    det,
		models:      info.Models,
		builtAt:     info.BuiltAt,
		detectorSHA: hex.EncodeToString(sum[:]),
	}, nil
}

// decodeCache reads the lmfpd-sdk data.bin layout: a little-endian uint32
// bundle length, the bundle JSON, then shared_detector.bin bytes.
func decodeCache(data []byte) (*Bank, error) {
	if len(data) < 4 {
		return nil, errors.New("fingerprint: truncated bank cache")
	}
	length := uint64(binary.LittleEndian.Uint32(data))
	if 4+length > uint64(len(data)) {
		return nil, errors.New("fingerprint: truncated bank cache")
	}
	var bundle bundleInfo
	if err := json.Unmarshal(data[4:4+length], &bundle); err != nil {
		return nil, err
	}
	if fmt.Sprint(bundle.Schema) != dataSchema || fmt.Sprint(bundle.DetectorSchema) != detectorSchema {
		return nil, errors.New("fingerprint: unsupported bank cache schema")
	}
	detectorBytes := data[4+length:]
	if file, ok := bundle.Files[detectorFile]; ok && file.SHA256 != "" {
		sum := sha256.Sum256(detectorBytes)
		if hex.EncodeToString(sum[:]) != file.SHA256 {
			return nil, errors.New("fingerprint: bank cache checksum mismatch")
		}
	}
	return newBank(&bundle.bankInfo, detectorBytes)
}

func loadCacheFile(path string) (*Bank, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return decodeCache(data)
}

// loadOfflineDir reads unified_bank.json and shared_detector.bin, the offline
// layout used by lmfpd-sdk and the Dubias repository.
func loadOfflineDir(dir string) (*Bank, error) {
	bankPath := filepath.Join(dir, OfflineBankFile)
	detectorPath := filepath.Join(dir, OfflineDetectorFile)
	infoData, err := os.ReadFile(bankPath)
	if err != nil {
		return nil, err
	}
	info, err := decodeModels(infoData)
	if err != nil {
		return nil, fmt.Errorf("fingerprint: %s: %w", bankPath, err)
	}
	detectorBytes, err := os.ReadFile(detectorPath)
	if err != nil {
		return nil, err
	}
	return newBank(info, detectorBytes)
}

var embeddedBank = sync.OnceValues(func() (*Bank, error) {
	info, err := decodeModels(embeddedModelsJSON)
	if err != nil {
		return nil, fmt.Errorf("fingerprint: invalid embedded reference bank: %w", err)
	}
	bank, err := newBank(info, embeddedDetector)
	if err != nil {
		return nil, fmt.Errorf("fingerprint: invalid embedded reference bank: %w", err)
	}
	return bank, nil
})
