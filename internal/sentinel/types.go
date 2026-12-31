package sentinel

type Test struct {
	question   *questionProbe
	Mode       string `json:"mode"`
	AudioModel string `json:"audio_model"`
	Model      string `json:"model"`
	AudioCount int    `json:"audio_count"`
	Rounds     int    `json:"rounds"`
}

type Config struct {
	Isolation    string            `json:"isolation"`
	Test         Test              `json:"test"`
	Concurrency  int               `json:"concurrency"`
	Budget       int               `json:"budget"`
	Timeout      int               `json:"timeout"`
	Period       int               `json:"period"`
	SkipDisabled bool              `json:"skip_disabled"`
	SkipCooling  bool              `json:"skip_cooling"`
	OnStart      bool              `json:"on_start"`
	Retention    int               `json:"retention"`
	Action       string            `json:"action"`
	Paused       bool              `json:"paused"`
	Priority     int               `json:"priority"`
	Threshold    float64           `json:"threshold"`
	MinSamples   int               `json:"min_samples"`
	BadCount     int               `json:"bad_count"`
	GoodCount    int               `json:"good_count"`
	Gap          int               `json:"gap"`
	AllowAudio   bool              `json:"allow_audio"`
	AllowVersion bool              `json:"allow_version"`
	AllowManual  bool              `json:"allow_manual"`
	MaxPercent   int               `json:"max_percent"`
	Exclude      []string          `json:"exclude"`
	AudioModels  []string          `json:"audio_models"`
	Aliases      map[string]string `json:"aliases"`
	PolicyModel  string            `json:"policy_model"`
	Webhook      bool              `json:"webhook"`
	Bark         bool              `json:"bark"`
	Telegram     bool              `json:"telegram"`
	Cooldown     int               `json:"cooldown"`
	Online       bool              `json:"online"`
}

type Plan struct {
	Scope            string   `json:"scope"`
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	Enabled          bool     `json:"enabled"`
	CheckNewAccounts bool     `json:"check_new_accounts"`
	Test             Test     `json:"test"`
	Include          []string `json:"include"`
	Exclude          []string `json:"exclude"`
	Subscription     string   `json:"subscription"`
	Interval         int      `json:"interval"`
	Retest           int      `json:"retest"`
	Daily            string   `json:"daily"`
	Zone             string   `json:"zone"`
	Jitter           int      `json:"jitter"`
	Missed           string   `json:"missed"`
	Next             int64    `json:"next"`
	LastSuccess      int64    `json:"last_success"`
}

type Health struct {
	Health      string `json:"health"`
	LastResult  string `json:"last_result"`
	LastValid   string `json:"last_valid"`
	FirstBad    int64  `json:"first_bad"`
	Recovered   int64  `json:"recovered"`
	Changed     int64  `json:"changed"`
	Bad         int    `json:"bad"`
	Good        int    `json:"good"`
	LastVote    int64  `json:"last_vote"`
	LastJob     string `json:"last_job"`
	Streak      int    `json:"streak"`
	ScreenModel string `json:"screen_model"`
	Reference   string `json:"reference"`
	Failures    int    `json:"failures"`
	Policy      string `json:"policy"`
}

type Ownership struct {
	Route    string `json:"route"`
	Original *int   `json:"original"`
	Present  bool   `json:"present"`
	Applied  int    `json:"applied"`
	Intent   string `json:"intent"`
	Model    string `json:"policy_model"`
	FileKey  string `json:"file_key"`
}

type Job struct {
	Mode     string            `json:"mode,omitempty"`
	Progress []accountProgress `json:"progress,omitempty"`
	Skipped  int               `json:"skipped"`
	ID       string            `json:"id"`
	Source   string            `json:"source"`
	Status   string            `json:"status"`
	Total    int               `json:"total"`
	Done     int               `json:"done"`
	Started  int64             `json:"started"`
	Finished int64             `json:"finished"`
	PlanID   string            `json:"plan_id"`
	Failed   int               `json:"failed"`
}

type Snapshot struct {
	Question         *questionSpec     `json:"question,omitempty"`
	Sessions         map[string]string `json:"sessions,omitempty"`
	RetryFingerprint map[string]bool   `json:"retry_fingerprint,omitempty"`
	Config           Config            `json:"config"`
	Test             Test              `json:"test"`
	Apply            bool              `json:"apply"`
	IDs              []string          `json:"ids"`
	Version          string            `json:"version"`
}

// Round records only a calibrated three-sample group. Never combine
// incomplete groups or interpret a reported model as a prediction.
type Round struct {
	Round       int     `json:"round"`
	Valid       int     `json:"valid"`
	Top         string  `json:"top,omitempty"`
	Probability float64 `json:"probability,omitempty"`
	Error       string  `json:"error,omitempty"`
}

type Result struct {
	Preset         string  `json:"preset,omitempty"`
	Isolated       bool    `json:"isolated,omitempty"`
	PlannedRounds  int     `json:"planned_rounds,omitempty"`
	Rounds         []Round `json:"rounds,omitempty"`
	Partial        bool    `json:"partial,omitempty"`
	Screened       bool    `json:"screened,omitempty"`
	ID             string  `json:"id"`
	Job            string  `json:"job"`
	Source         string  `json:"source"`
	Account        string  `json:"account"`
	Name           string  `json:"name"`
	Time           int64   `json:"time"`
	Mode           string  `json:"mode"`
	Model          string  `json:"model"`
	Actual         string  `json:"actual"`
	Audio          string  `json:"audio"`
	Verdict        string  `json:"verdict"`
	Reason         string  `json:"reason"`
	Error          string  `json:"error"`
	Health         string  `json:"health"`
	Version        string  `json:"version"`
	Valid          int     `json:"valid"`
	Top            string  `json:"top"`
	Probability    float64 `json:"probability"`
	Tokens         int     `json:"tokens"`
	Requests       int     `json:"requests"`
	TTFB           int64   `json:"ttfb"`
	Elapsed        int64   `json:"elapsed"`
	Threshold      float64 `json:"threshold"`
	PriorityBefore int     `json:"priority_before"`
	PriorityAfter  int     `json:"priority_after"`
}

type Sample struct {
	MatchRange    *[2]int `json:"match_range,omitempty"`
	Round         int     `json:"round,omitempty"`
	Slot          int     `json:"slot,omitempty"`
	Attempt       int     `json:"attempt,omitempty"`
	ExpectedCount int     `json:"expected_count,omitempty"`
	Numbers       int     `json:"numbers,omitempty"`
	ReceivedBytes int     `json:"received_bytes,omitempty"`
	LastEvent     string  `json:"last_event,omitempty"`
	ProgressMS    int64   `json:"progress_ms,omitempty"`
	StreamError   string  `json:"stream_error,omitempty"`
	Kind          string  `json:"kind"`
	Model         string  `json:"model"`
	Actual        string  `json:"actual"`
	Language      string  `json:"language"`
	Challenge     string  `json:"challenge"`
	Answer        string  `json:"answer"`
	Outcome       string  `json:"outcome"`
	TTFB          int64   `json:"ttfb"`
	Elapsed       int64   `json:"elapsed"`
	Tokens        int     `json:"tokens"`
	Error         string  `json:"error"`
}

type Audit struct {
	Time    int64  `json:"time"`
	Account string `json:"account"`
	Event   string `json:"event"`
	Detail  string `json:"detail"`
}

type Account struct {
	IsolatedResult string `json:"isolated_result,omitempty"`
	Observing      bool   `json:"observing"`
	IsolationKey   string `json:"isolation_key"`
	Health
	Ownership
	ID              string `json:"id"`
	Name            string `json:"name"`
	Subscription    string `json:"subscription"`
	Priority        int    `json:"priority"`
	PriorityPresent bool   `json:"priority_present"`
	Disabled        bool   `json:"disabled"`
	Cooling         bool   `json:"cooling"`
}
