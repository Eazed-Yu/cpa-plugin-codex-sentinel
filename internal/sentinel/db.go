package sentinel

import (
	"context"
	"crypto/rand"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"time"
	_ "time/tzdata"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
	_ "github.com/mattn/go-sqlite3"
)

//go:embed migrations/001.sql
var schema string

//go:embed migrations/002.sql
var migration002 string

type App struct {
	progress      progressBook
	isolated      map[string]context.CancelFunc // cancel only the account being rested
	budgetChanged chan struct{}
	db            *sql.DB
	lock          *os.File
	bank          *fingerprint.Store
	call          func(string, any, any) error
	ctx           context.Context
	stop          context.CancelFunc
	once          sync.Once
	wg            sync.WaitGroup
	mu            sync.Mutex // serializes admissions, policy decisions and configuration changes
	cfg           Config
	epoch         uint64
	guard         string
	busy          map[string]string
	active        map[string]context.CancelFunc
	plans         map[string]bool
	opening       map[string]bool // outstanding bootstrap or aborted stream callbacks
	slots         int
	holds         map[string]int // remaining calls per admitted account, protected by mu
	updating      bool
}

func uid() string { var b [12]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }
func now() int64  { return time.Now().Unix() }
func encode(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}

type database interface {
	Exec(string, ...any) (sql.Result, error)
	Query(string, ...any) (*sql.Rows, error)
	QueryRow(string, ...any) *sql.Row
}

func transaction(db *sql.DB, f func(*sql.Tx) error) error {
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if e = f(tx); e != nil {
		return e
	}
	return tx.Commit()
}

// SQL identifiers below are internal constants only. All filter values are bound.
func save(db database, table, key string, v any) error {
	col := "id"
	if table == "settings" {
		col = "key"
	}
	if table == "snapshots" {
		col = "job"
	}
	_, err := db.Exec("INSERT INTO "+table+"("+col+",data) VALUES(?,?) ON CONFLICT("+col+") DO UPDATE SET data=excluded.data", key, encode(v))
	return err
}
func one(db database, query string, dst any, args ...any) error {
	var data []byte
	if e := db.QueryRow(query, args...).Scan(&data); e != nil {
		return e
	}
	return json.Unmarshal(data, dst)
}
func optional(db database, query string, dst any, args ...any) error {
	e := one(db, query, dst, args...)
	if errors.Is(e, sql.ErrNoRows) {
		return nil
	}
	return e
}
func many[T any](db database, q string, args ...any) ([]T, error) {
	rows, e := db.Query(q, args...)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []T{}
	for rows.Next() {
		var x T
		var data []byte
		if e = rows.Scan(&data); e != nil {
			return nil, e
		}
		if e = json.Unmarshal(data, &x); e != nil {
			return nil, e
		}
		out = append(out, x)
	}
	return out, rows.Err()
}
func logEvent(db database, table, id, event, detail string) error {
	_, e := db.Exec("INSERT INTO "+table+" VALUES(?,?,?,?)", now(), id, event, detail)
	return e
}
func migrate(db *sql.DB) error {
	return transaction(db, func(tx *sql.Tx) error {
		var v int
		if err := tx.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
			return err
		}
		if v > 2 {
			return errors.New("database requires newer plugin")
		}
		if v == 0 {
			if _, err := tx.Exec(schema); err != nil {
				return err
			}
			v = 1
		}
		if v < 2 {
			if _, err := tx.Exec(migration002); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(`UPDATE results SET data=json_set(data,'$.reason','interrupted','$.error','interrupted') WHERE json_extract(data,'$.reason')='collecting' AND job IN (SELECT id FROM jobs WHERE json_extract(data,'$.status')='running')`); err != nil {
			return err
		}
		_, e := tx.Exec(`UPDATE jobs SET data=json_set(data,'$.status','interrupted','$.finished',?) WHERE json_extract(data,'$.status')='running'`, now())
		return e
	})
}
func Open(dir string, call func(string, any, any) error) (*App, error) {
	dir, e := filepath.Abs(dir)
	if e != nil {
		return nil, e
	}
	if e = os.MkdirAll(dir, 0700); e != nil {
		return nil, e
	}
	f, e := os.OpenFile(filepath.Join(dir, "instance.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if e != nil {
		return nil, e
	}
	if syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		f.Close()
		return nil, errors.New("data directory already in use")
	}
	u := url.URL{Scheme: "file", Path: filepath.Join(dir, "sentinel.db")}
	dbFile, e := os.OpenFile(u.Path, os.O_RDWR|os.O_CREATE, 0600)
	if e != nil {
		f.Close()
		return nil, e
	}
	e = dbFile.Chmod(0600)
	dbFile.Close()
	if e != nil {
		f.Close()
		return nil, e
	}
	db, e := sql.Open("sqlite3", u.String()+"?_journal_mode=WAL&_busy_timeout=5000&_foreign_keys=on&_synchronous=FULL&_txlock=immediate")
	if e != nil {
		f.Close()
		return nil, e
	}
	db.SetMaxOpenConns(1)
	a := &App{isolated: make(map[string]context.CancelFunc), db: db, lock: f, call: call, cfg: defaults(), opening: map[string]bool{}, busy: map[string]string{}, active: map[string]context.CancelFunc{}, plans: map[string]bool{}}
	a.ctx, a.stop = context.WithCancel(context.Background())
	ok := false
	defer func() {
		if !ok {
			a.Close()
		}
	}()
	if e = migrate(db); e != nil {
		return nil, e
	}
	if e = optional(db, "SELECT data FROM settings WHERE key='config'", &a.cfg); e != nil {
		return nil, e
	}
	if !a.cfg.valid() {
		return nil, errors.New("invalid saved configuration")
	}
	if e = optional(db, "SELECT data FROM settings WHERE key='guard'", &a.guard); e != nil {
		return nil, e
	}
	a.bank, e = fingerprint.Open(dir)
	if e != nil {
		_ = logEvent(db, "updates", "", "load_failed", "reference_unavailable")
	}
	if e = a.observeBank(); e != nil {
		return nil, e
	}
	if err := a.restoreProgress(); err != nil {
		// A damaged historical result must not block new inspections.
		_ = logEvent(a.db, "audit", "", "progress_unavailable", "history")
	}
	// A maintenance restart may suppress the extra startup run once,
	// without touching the saved preference or the next scheduled time.
	marker := filepath.Join(dir, "skip-start-once")
	first := errors.Is(os.Remove(marker), os.ErrNotExist)
	a.spawn(func() { a.worker(first) })
	a.spawn(a.notifier)
	ok = true
	return a, nil
}
func (a *App) spawn(fn func()) {
	a.wg.Add(1)
	go func() {
		defer a.wg.Done()
		defer func() {
			if recover() != nil {
				_ = logEvent(a.db, "audit", "", "worker_error", "panic")
			}
		}()
		fn()
	}()
}
func (a *App) Close() { a.once.Do(func() { a.stop(); a.wg.Wait(); a.db.Close(); a.lock.Close() }) }
func (a *App) current() *fingerprint.Bank {
	if a.bank == nil {
		return nil
	}
	return a.bank.Current()
}
func bankVersion(b *fingerprint.Bank) string {
	if b == nil {
		return ""
	}
	return b.Version()
}
func (a *App) reserve(budget int) bool {
	var used int
	return a.db.QueryRow(`INSERT INTO budget VALUES(?,1) ON CONFLICT(day) DO UPDATE SET used=used+1 WHERE ?=0 OR used<? RETURNING used`, now()/86400, budget, budget).Scan(&used) == nil
}
