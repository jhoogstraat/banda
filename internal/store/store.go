// Package store persists threads and their events in Postgres.
package store

import (
	"cmp"
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"reflect"
	"strings"
	"time"
	"unicode"

	"connectrpc.com/connect/v2"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/internal/thread"
)

// The schema: see migrations/0001_baseline.sql for the rules.
//
//go:embed migrations/*.sql
var migrations embed.FS

var ErrNotFound = connect.NewError(connect.CodeNotFound, "thread not found")

// Thread is a row of threads: a field is the column of its name, or of its db
// tag (see columns). Fields tagged store:"read" aren't written through it.
type Thread struct {
	thread.State
	ID         string
	Title      string
	RepoURL    string
	BaseBranch string
	Branch     string
	Model      string
	Effort     string
	// RanModel and RanEffort are what the next ModelSwitch is measured from: what
	// the last message that started a turn, or the last prompt that waited for the
	// environment, ran on; before that, in a fork, what its source's did.
	RanModel, RanEffort string
	Profile             string // "engineer", "spec", "devops" or "business"
	PendingPrompt       string
	// TeamIdentity: the thread runs on the team's Console identity, not its
	// owner's login; State.APIKey is true then too.
	TeamIdentity  bool
	PendingImages []string // attachment ids of pending_prompt's images
	// PendingTeammate: the pending prompt holds a teammate's turn, which runs
	// only in an environment started with the API key (see ready).
	PendingTeammate bool
	RunnerHash      string // see TokenHash
	// Additions and Deletions count the lines of the thread's diff, which is
	// read by Diff and written by SetDiff.
	Additions, Deletions int
	DeliveredSeq         int64
	LastSeq              int64      `store:"read"` // Update maintains it
	AutoPush             string     // bandav1.AutoPushState name
	EnvDeleteAt          *time.Time // when the environment is deleted, if it is
	EnvDeleted           bool       // the chat was told that it was
	EnvPushed            bool       // all work was on origin when the environment was suspended
	// SessionMoved: the environment starts without the thread's Claude session,
	// or its latest turns, so the next prompt brings the conversation.
	SessionMoved bool
	// Session is the Claude Code session /clear started last, "" before one. The
	// conversation up to event ClearedSeq is never the agent's again.
	Session    string
	ClearedSeq int64
	// PermissionMode is "bypass", "ask", "accept_edits" or "plan".
	PermissionMode string
	Permissions    map[string]string // pending requests: id -> tool name
	AllowedTools   []string
	ForkedFrom     string     // the source thread of a fork
	ForkTurn       int        // turns the source had finished then
	RaceID         string     // shared by threads started together
	ParentID       string     // the thread this one was spawned from
	WakeParent     bool       // its reports start a turn of the parent's agent
	WokeParent     *time.Time `db:"woke_parent_at"` // when it last did
	Handoffs       int        // accepted handoffs; each starts a new Claude Code session
	CostUSD        float64    // what its turns cost
	CreatedAt      time.Time  `store:"read"`
	UpdatedAt      time.Time  `store:"read"` // when an event was last stored
	EnvStartedAt   time.Time  // when the environment was last started
	Activity       *bandav1.TeamActivity

	// Not of threads: set only by the lists and GetFor. The first three are the
	// viewer's own state.
	SnoozedUntil *time.Time                  `store:"view"`
	Settled      bool                        `store:"view"`
	Unread       bool                        `store:"view"`
	ParentTitle  string                      `store:"view"`
	ForkTitle    string                      `store:"view"` // of ForkedFrom
	Mentioned    bool                        `store:"view"` // see Inbox
	PullRequest  *bandav1.PullRequestSummary `store:"view"`
}

// Store is the pool, or inside Update the transaction (see Update).
type Store struct{ db querier }

type querier interface {
	Begin(ctx context.Context) (pgx.Tx, error)
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// pool connects, reads and writes jsonb with marshal and unmarshal.
func pool(ctx context.Context, url string) (*pgxpool.Pool, error) {
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	config.AfterConnect = func(_ context.Context, c *pgx.Conn) error {
		c.TypeMap().RegisterType(&pgtype.Type{Name: "jsonb", OID: pgtype.JSONBOID, Codec: &pgtype.JSONBCodec{Marshal: marshal, Unmarshal: unmarshal}})
		return nil
	}
	return pgxpool.NewWithConfig(ctx, config)
}

// Open connects and applies the migrations the database doesn't have yet.
func Open(ctx context.Context, url string) (*Store, error) {
	db, err := pool(ctx, url)
	if err != nil {
		return nil, err
	}
	sub, _ := fs.Sub(migrations, "migrations")
	if err := migrate(ctx, db, sub); err != nil {
		db.Close()
		return nil, err
	}
	return New(db), nil
}

// New is a Store on a database that Open has migrated.
func New(db *pgxpool.Pool) *Store { return &Store{db} }

// marshal and unmarshal are how jsonb is written and read: messages as
// protojson, anything else as plain JSON. What an earlier version stored may
// have fields and enum values since dropped: they are left out. pgx passes
// messages as structs, not pointers, and asks for a pointer to a pointer.
func marshal(v any) ([]byte, error) {
	if rv := reflect.ValueOf(v); rv.Kind() == reflect.Struct && reflect.PointerTo(rv.Type()).Implements(reflect.TypeFor[proto.Message]()) {
		p := reflect.New(rv.Type())
		p.Elem().Set(rv)
		v = p.Interface()
	}
	if m, ok := v.(proto.Message); ok {
		return protojson.Marshal(m)
	}
	return json.Marshal(v)
}

func unmarshal(data []byte, v any) error {
	if rv := reflect.ValueOf(v).Elem(); rv.Kind() == reflect.Pointer && rv.Type().Implements(reflect.TypeFor[proto.Message]()) {
		rv.Set(reflect.New(rv.Type().Elem()))
		v = rv.Interface()
	}
	if m, ok := v.(proto.Message); ok {
		return protojson.UnmarshalOptions{DiscardUnknown: true}.Unmarshal(data, m)
	}
	return json.Unmarshal(data, v)
}

// migrate applies the *.sql files of fsys in name order, each once, recorded in schema_migrations.
// Skipping the recorded ones without a lock matters: the baseline's ALTERs lock tables even when there
// is nothing to change, which can deadlock with the traffic of another API on a live database.
func migrate(ctx context.Context, db *pgxpool.Pool, fsys fs.FS) error {
	names, err := fs.Glob(fsys, "*.sql")
	if err != nil {
		return err
	}
	done := map[string]bool{}
	if rows, err := db.Query(ctx, `SELECT name FROM schema_migrations`); err == nil { // missing on a fresh database
		applied, _ := pgx.CollectRows(rows, pgx.RowTo[string])
		for _, n := range applied {
			done[n] = true
		}
	}
	for _, name := range names {
		if done[name] {
			continue
		}
		body, err := fs.ReadFile(fsys, name)
		if err == nil {
			err = applyMigration(ctx, db, name, string(body))
		}
		if err != nil {
			return fmt.Errorf("schema migration %s: %w", name, err)
		}
	}
	return nil
}

// applyMigration applies one migration in a transaction unless it is recorded. The lock keeps APIs
// starting together from applying it twice or deadlocking on it. It can still deadlock with another API's
// traffic, and Postgres may pick it as the victim: try again.
func applyMigration(ctx context.Context, db *pgxpool.Pool, name, body string) error {
	for try := 1; ; try++ {
		err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(4242);
				CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`); err != nil {
				return err
			}
			var done bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM schema_migrations WHERE name = $1)`, name).Scan(&done); err != nil || done {
				return err
			}
			if _, err := tx.Exec(ctx, body); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, `INSERT INTO schema_migrations (name) VALUES ($1)`, name)
			return err
		})
		var pe *pgconn.PgError
		if err == nil || try == 5 || !errors.As(err, &pe) || pe.Code != "40P01" {
			return err
		}
	}
}

type column struct {
	name  string
	index []int // of the field in Thread
	write bool
}

// columns are the columns of threads a Thread holds. api_key isn't one: the
// thread runs on an API key, its owner's or the team's identity (see
// Settings), not on a subscription.
var columns = func() (out []column) {
	for _, f := range reflect.VisibleFields(reflect.TypeFor[Thread]()) {
		kind := f.Tag.Get("store")
		if f.Anonymous || kind == "view" {
			continue
		}
		name := f.Tag.Get("db")
		if name == "" {
			name = snake(f.Name)
		}
		out = append(out, column{name, f.Index, kind != "read" && name != "api_key"})
	}
	return out
}()

// cols are columns as selected from "threads t".
var cols = func() string {
	var out []string
	for _, c := range columns {
		if c.name == "api_key" {
			out = append(out, `(t.owner_id IN (SELECT user_id FROM harness_settings WHERE harness = 'claude' AND auth_method = 'api_key') OR t.team_identity) AS api_key`)
		} else {
			out = append(out, "t."+c.name)
		}
	}
	return strings.Join(out, ", ")
}()

// snake is a Go name as a column: RepoURL is repo_url, EnvAPIKey env_api_key.
func snake(name string) string {
	var b strings.Builder
	for i, r := range name {
		if unicode.IsUpper(r) && i > 0 && (unicode.IsLower(rune(name[i-1])) || i+1 < len(name) && unicode.IsLower(rune(name[i+1]))) {
			b.WriteByte('_')
		}
		b.WriteRune(unicode.ToLower(r))
	}
	return b.String()
}

// value is t's value for a column. The columns are NOT NULL: a nil map or
// slice is an empty one.
func (c column) value(t *Thread) any {
	v := reflect.ValueOf(t).Elem().FieldByIndex(c.index)
	if v.Kind() == reflect.Map && v.IsNil() {
		return reflect.MakeMap(v.Type()).Interface()
	}
	if v.Kind() == reflect.Slice && v.IsNil() {
		return reflect.MakeSlice(v.Type(), 0, 0).Interface()
	}
	return v.Interface()
}

// Create stores a new thread: what t sets, else the columns' defaults. A fork
// starts with a copy of its source's diff.
func (s *Store) Create(ctx context.Context, t Thread) error {
	// Not now(), which all threads of one transaction share: a race's tries are listed in this order.
	names, params := []string{"created_at"}, []string{"clock_timestamp()"}
	var args []any
	for _, c := range columns {
		if c.write && !reflect.ValueOf(t).FieldByIndex(c.index).IsZero() {
			args = append(args, c.value(&t))
			names, params = append(names, c.name), append(params, fmt.Sprintf("$%d", len(args)))
		}
	}
	_, err := s.db.Exec(ctx, `INSERT INTO threads (`+strings.Join(names, ", ")+`) VALUES (`+strings.Join(params, ", ")+`)`, args...)
	if err == nil && t.ForkedFrom != "" {
		_, err = s.db.Exec(ctx, `UPDATE threads SET (diff, additions, deletions) =
			(SELECT diff, additions, deletions FROM threads WHERE id = $2) WHERE id = $1`, t.ID, t.ForkedFrom)
	}
	return err
}

func (s *Store) Get(ctx context.Context, id string) (Thread, error) {
	rows, _ := s.db.Query(ctx, `SELECT `+cols+` FROM threads t WHERE t.id = $1`, id)
	return one(pgx.CollectExactlyOneRow(rows, pgx.RowToStructByNameLax[Thread]))
}

// one is a row of a thread, which may not exist.
func one[T any](v T, err error) (T, error) {
	if errors.Is(err, pgx.ErrNoRows) {
		return v, ErrNotFound
	}
	return v, err
}

// all are the query's rows, each a T by the order of its fields.
func all[T any](ctx context.Context, s *Store, query string, args ...any) ([]T, error) {
	rows, _ := s.db.Query(ctx, query, args...)
	return pgx.CollectRows(rows, pgx.RowToStructByPos[T])
}

// scalar is the query's only value, or its zero value without a row.
func scalar[T any](ctx context.Context, s *Store, query string, args ...any) (T, error) {
	rows, _ := s.db.Query(ctx, query, args...)
	v, err := pgx.CollectOneRow(rows, pgx.RowTo[T])
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return v, err
}

// List returns ownerID's threads with viewerID's snooze/settle state.
func (s *Store) List(ctx context.Context, ownerID, viewerID string) ([]Thread, error) {
	return s.listWithView(ctx, `t.owner_id = $2`, viewerID, ownerID)
}

// Recent returns the n (0: all) most recently updated threads of ownerID (of all
// owners if empty) with viewerID's snooze/settle state.
func (s *Store) Recent(ctx context.Context, ownerID, viewerID string, n int) ([]Thread, error) {
	return s.listWithView(ctx, `t.id IN (SELECT id FROM threads WHERE $2 = '' OR owner_id = $2
		ORDER BY updated_at DESC LIMIT nullif($3, 0))`, viewerID, ownerID, n)
}

// GetFor returns a thread with viewerID's snooze/settle state.
func (s *Store) GetFor(ctx context.Context, id, viewerID string) (Thread, error) {
	threads, err := s.listWithView(ctx, `t.id = $2`, viewerID, id)
	if err != nil {
		return Thread{}, err
	}
	if len(threads) == 0 {
		return Thread{}, ErrNotFound
	}
	return threads[0], nil
}

// Diff is the unified diff of the thread's branch against its base.
func (s *Store) Diff(ctx context.Context, id string) (string, error) {
	rows, _ := s.db.Query(ctx, `SELECT diff FROM threads WHERE id = $1`, id)
	return one(pgx.CollectExactlyOneRow(rows, pgx.RowTo[string]))
}

// Team returns everyone's threads updated after since that their owners
// haven't settled, with viewerID's view; with ids, only those of them.
func (s *Store) Team(ctx context.Context, viewerID string, since time.Time, ids []string) ([]Thread, error) {
	return s.listWithView(ctx, `t.updated_at > $2 AND ($3::text[] IS NULL OR t.id = ANY($3)) AND NOT EXISTS (SELECT 1 FROM thread_views o
		WHERE o.thread_id = t.id AND o.user_id = t.owner_id AND o.settled_at IS NOT NULL)`, viewerID, since, ids)
}

// Compared returns the threads of a race and the given threads, with
// viewerID's snooze/settle state, in order of creation.
func (s *Store) Compared(ctx context.Context, raceID string, ids []string, viewerID string) ([]Thread, error) {
	return s.listOrdered(ctx, `t.created_at, t.id`, `(t.race_id = $2 AND $2 <> '') OR t.id = ANY($3)`, viewerID, raceID, ids)
}

// Races returns the threads of the latest n races, everyone's, newest race
// first and in order of creation within one.
func (s *Store) Races(ctx context.Context, viewerID string, n int) ([]Thread, error) {
	return s.listOrdered(ctx, `min(t.created_at) OVER (PARTITION BY t.race_id) DESC, t.race_id, t.created_at`, `t.race_id IN (SELECT race_id
		FROM threads WHERE race_id <> '' GROUP BY race_id ORDER BY max(created_at) DESC LIMIT $2)`, viewerID, n)
}

// Work is what a thread did: its finished turns' count, cost and duration,
// its agent's latest text and its diff.
type Work struct {
	ID         string
	Turns      int
	CostUSD    float64
	DurationMS int64
	Reply      string
	Diff       string
}

// Works returns the Work of each of the threads, by id.
func (s *Store) Works(ctx context.Context, ids []string) (map[string]Work, error) {
	works, err := all[Work](ctx, s, `SELECT t.id, count(e.seq), t.cost_usd,
		coalesce(sum((e.body->'turnEnded'->>'durationMs')::bigint), 0)::bigint,
		coalesce((SELECT a.body->'agentText'->>'text' FROM events a WHERE a.thread_id = t.id AND a.kind = 'agentText' ORDER BY a.seq DESC LIMIT 1), ''), t.diff
		FROM threads t LEFT JOIN events e ON e.thread_id = t.id AND e.kind = 'turnEnded' WHERE t.id = ANY($1) GROUP BY t.id`, ids)
	out := map[string]Work{}
	for _, w := range works {
		out[w.ID] = w
	}
	return out, err
}

// Children returns the threads spawned from parentID with viewerID's view.
func (s *Store) Children(ctx context.Context, parentID, viewerID string) ([]Thread, error) {
	return s.listWithView(ctx, `t.parent_id = $2`, viewerID, parentID)
}

// Depth is how many ancestors the thread has (parent_id links).
func (s *Store) Depth(ctx context.Context, id string) (int, error) {
	return scalar[int](ctx, s, `WITH RECURSIVE up(id, parent_id) AS (
		SELECT id, parent_id FROM threads WHERE id = $1
		UNION ALL SELECT t.id, t.parent_id FROM threads t JOIN up ON t.id = up.parent_id)
		SELECT count(*) - 1 FROM up`, id)
}

// AgentSpawned counts the owner's threads that an agent started (their first
// message is by "agent:<thread>") and that are not suspended.
func (s *Store) AgentSpawned(ctx context.Context, owner string) (int, error) {
	return scalar[int](ctx, s, `SELECT count(*) FROM threads t JOIN events e ON e.thread_id = t.id AND e.seq = 1
		WHERE t.owner_id = $1 AND t.status <> 'suspended' AND e.body->>'actor' LIKE 'agent:%'`, owner)
}

// LastAgentText is the thread's latest agent text, or "".
func (s *Store) LastAgentText(ctx context.Context, id string) (string, error) {
	return scalar[string](ctx, s, `SELECT coalesce(body->'agentText'->>'text', '') FROM events
		WHERE thread_id = $1 AND kind = 'agentText' ORDER BY seq DESC LIMIT 1`, id)
}

// LastPost is when a person (not an agent) last posted a message or a turn
// request in any of the threads, or nil.
func (s *Store) LastPost(ctx context.Context, ids ...string) (*time.Time, error) {
	return scalar[*time.Time](ctx, s, `SELECT max((body->>'time')::timestamptz) FROM events WHERE thread_id = ANY($1)
		AND kind IN ('message', 'turnRequest') AND body->>'actor' NOT LIKE 'agent:%'`, ids)
}

// AgentTurns counts the turns that the agent of thread from asked for in thread
// id since a person last posted in either (LastPost).
func (s *Store) AgentTurns(ctx context.Context, from, id string) (int, error) {
	since, err := s.LastPost(ctx, from, id)
	if err != nil {
		return 0, err
	}
	return scalar[int](ctx, s, `SELECT count(*) FROM events WHERE thread_id = $1 AND kind = 'message' AND body->>'actor' = 'agent:' || $2
		AND body @> '{"message": {"mentionsAgent": true}}' AND (body->>'time')::timestamptz > coalesce($3, '-infinity'::timestamptz)`, id, from, since)
}

// StatusCounts is how many threads have each status.
func (s *Store) StatusCounts(ctx context.Context) (map[string]int, error) {
	return scalar[map[string]int](ctx, s, `SELECT coalesce(jsonb_object_agg(status, n), '{}') FROM (SELECT status, count(*) AS n FROM threads GROUP BY status) c`)
}

// Pushed reports whether the thread's branch was ever pushed to origin.
func (s *Store) Pushed(ctx context.Context, id string) (bool, error) {
	return scalar[bool](ctx, s, `SELECT EXISTS (SELECT 1 FROM events WHERE thread_id = $1 AND kind = 'autoPush'
		AND body @> '{"autoPush": {"branchPushed": true}}')`, id)
}

// Inbox returns the viewer's threads, and others' in which they have an
// unanswered mention or that are offered to them (Mentioned); with ids, only
// those of them.
func (s *Store) Inbox(ctx context.Context, viewerID string, ids []string) ([]Thread, error) {
	return s.listWithView(ctx, `($2::text[] IS NULL OR t.id = ANY($2)) AND (t.owner_id = $1 OR t.handoff_to = $1
		OR t.id IN (SELECT m.thread_id FROM mentions m WHERE m.user_id = $1 AND m.answered_at IS NULL))`, viewerID, ids)
}

// Threads returns the given threads with viewerID's view.
func (s *Store) Threads(ctx context.Context, ids []string, viewerID string) ([]Thread, error) {
	return s.listWithView(ctx, `t.id = ANY($2)`, viewerID, ids)
}

// Decisions returns the pending requests viewerID can answer, oldest first:
// permission requests in their threads or in threads that trust teammates
// (plans only in their own), and turn requests in their threads.
func (s *Store) Decisions(ctx context.Context, viewerID string) ([]*bandav1.Event, error) {
	return s.events(ctx, `SELECT e.body FROM threads t JOIN events e ON e.thread_id = t.id
		WHERE ((t.permissions <> '{}' AND (t.owner_id = $1 OR t.trusted)) OR (t.requests > 0 AND t.owner_id = $1))
		AND e.kind IN ('permissionRequested', 'turnRequest') AND CASE e.kind
		WHEN 'permissionRequested' THEN t.permissions ? (e.body->'permissionRequested'->>'id')
			AND (t.owner_id = $1 OR e.body->'permissionRequested'->>'toolName' <> 'ExitPlanMode')
		ELSE t.owner_id = $1 AND NOT EXISTS (SELECT 1 FROM events r WHERE r.thread_id = t.id AND r.kind = 'turnRequestResolved'
			AND r.body->'turnRequestResolved'->>'requestSeq' = e.seq::text) END
		ORDER BY (e.body->>'time')::timestamptz, e.seq`, viewerID)
}

// listWithView lists threads matching where, latest first; $1 is always the viewer.
func (s *Store) listWithView(ctx context.Context, where, viewerID string, args ...any) ([]Thread, error) {
	return s.listOrdered(ctx, "t.updated_at DESC", where, viewerID, args...)
}

func (s *Store) listOrdered(ctx context.Context, order, where, viewerID string, args ...any) ([]Thread, error) {
	rows, _ := s.db.Query(ctx, `SELECT `+cols+`,
		v.snoozed_until, v.settled_at IS NOT NULL AS settled, t.last_seq > coalesce(v.seen_seq, 0) AS unread,
		coalesce((SELECT p.title FROM threads p WHERE p.id = t.parent_id), '') AS parent_title,
		coalesce((SELECT f.title FROM threads f WHERE f.id = t.forked_from), '') AS fork_title,
		t.owner_id <> $1 AND (t.handoff_to = $1 OR t.id IN (SELECT m.thread_id FROM mentions m WHERE m.user_id = $1 AND m.answered_at IS NULL)) AS mentioned,
		(SELECT pr.data->'summary' FROM pull_requests pr WHERE pr.thread_id = t.id) AS pull_request
		FROM threads t LEFT JOIN thread_views v ON v.thread_id = t.id AND v.user_id = $1
		WHERE `+where+` ORDER BY `+order, append([]any{viewerID}, args...)...)
	return pgx.CollectRows(rows, pgx.RowToStructByName[Thread])
}

// Tx runs fn in a transaction: all it does through tx is saved, or with an error none of it.
func (s *Store) Tx(ctx context.Context, fn func(tx *Store) error) error {
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error { return fn(&Store{tx}) })
}

// Update locks the thread, lets fn change it and return events to append,
// then saves both atomically: the columns that changed, so what fn writes
// through tx stays. It returns the stored events with seq and time
// set. If fn returns an error nothing is saved. fn reads through tx, the
// transaction: a query on the pool would wait for a connection while this
// one holds the thread's lock, and with the pool busy with others waiting
// for that lock, nothing moves.
func (s *Store) Update(ctx context.Context, id string, fn func(tx *Store, t *Thread) ([]*bandav1.Event, error)) (t Thread, events []*bandav1.Event, err error) {
	err = s.Tx(ctx, func(tx *Store) error {
		var old Thread
		rows, _ := tx.db.Query(ctx, `SELECT `+cols+` FROM threads t WHERE t.id = $1 FOR UPDATE OF t`, id)
		var err error
		if t, err = one(pgx.CollectExactlyOneRow(rows, func(row pgx.CollectableRow) (Thread, error) {
			if old, err = pgx.RowToStructByNameLax[Thread](row); err != nil {
				return old, err
			}
			return pgx.RowToStructByNameLax[Thread](row) // a copy that shares no map or slice with old
		})); err != nil {
			return err
		}
		if events, err = fn(tx, &t); err != nil {
			return err
		}
		return tx.save(ctx, &old, &t, events)
	})
	if err != nil {
		events = nil
	}
	return t, events, err
}

// save writes what differs between old and t, and appends events.
func (s *Store) save(ctx context.Context, old, t *Thread, events []*bandav1.Event) error {
	var sets []string
	args := []any{t.ID}
	set := func(expr string, v any) {
		args = append(args, v)
		sets = append(sets, fmt.Sprintf(expr, len(args)))
	}
	summary, finished := "", false
	for _, e := range events {
		if a := Activity(e); a != nil {
			a.Time, t.Activity = timestamppb.Now(), a
		}
		summary = cmp.Or(snippet(e.GetAgentText().GetText()), summary)
		if end := e.GetTurnEnded(); end != nil {
			finished = !end.IsError
		}
	}
	if summary != "" {
		set("summary = $%d", summary)
	}
	if finished {
		sets = append(sets, "finished_at = now()")
	}
	for _, c := range columns {
		if now := c.value(t); c.write && !reflect.DeepEqual(now, c.value(old)) {
			set(c.name+" = $%d", now)
		}
	}
	if len(events) > 0 {
		set("last_seq = last_seq + $%d, updated_at = now()", len(events))
	}
	if len(sets) == 0 {
		return nil
	}
	if err := s.db.QueryRow(ctx, `UPDATE threads SET `+strings.Join(sets, ", ")+` WHERE id = $1 RETURNING last_seq, updated_at`, args...).
		Scan(&t.LastSeq, &t.UpdatedAt); err != nil || len(events) == 0 {
		return err
	}
	first := t.LastSeq - int64(len(events))
	bodies := make([]string, len(events))
	for i, e := range events {
		e.ThreadId, e.Seq, e.Time = t.ID, first+int64(i)+1, timestamppb.New(t.UpdatedAt)
		body, err := protojson.Marshal(e)
		if err != nil {
			return err
		}
		bodies[i] = strings.ReplaceAll(string(body), `\u0000`, `\ufffd`) // jsonb rejects NUL
	}
	_, err := s.db.Exec(ctx, `INSERT INTO events (thread_id, seq, body)
		SELECT $1, $2 + n, body FROM unnest($3::jsonb[]) WITH ORDINALITY e (body, n)`, t.ID, first, bodies)
	return err
}

func (s *Store) Events(ctx context.Context, id string, afterSeq int64) ([]*bandav1.Event, error) {
	return s.events(ctx, `SELECT body FROM events WHERE thread_id = $1 AND seq > $2 ORDER BY seq`, id, afterSeq)
}

// EventsOf is Events of the given kinds only (Event.kind oneof JSON names, e.g. "message").
func (s *Store) EventsOf(ctx context.Context, id string, afterSeq int64, kinds ...string) ([]*bandav1.Event, error) {
	return s.events(ctx, `SELECT body FROM events WHERE thread_id = $1 AND seq > $2 AND kind = ANY($3) ORDER BY seq`, id, afterSeq, kinds)
}

// Before returns the newest limit events with seq < beforeSeq, in seq order.
func (s *Store) Before(ctx context.Context, id string, beforeSeq int64, limit int) ([]*bandav1.Event, error) {
	return s.events(ctx, `SELECT body FROM (SELECT seq, body FROM events WHERE thread_id = $1 AND seq < $2
		ORDER BY seq DESC LIMIT $3) e ORDER BY seq`, id, beforeSeq, limit)
}

// LatestOf is Before of the given kinds only.
func (s *Store) LatestOf(ctx context.Context, id string, beforeSeq int64, limit int, kinds ...string) ([]*bandav1.Event, error) {
	return s.events(ctx, `SELECT body FROM (SELECT seq, body FROM events WHERE thread_id = $1 AND seq < $2 AND kind = ANY($4)
		ORDER BY seq DESC LIMIT $3) e ORDER BY seq`, id, beforeSeq, limit, kinds)
}

// Count is the number of the thread's events of a kind.
func (s *Store) Count(ctx context.Context, id, kind string) (int, error) {
	return scalar[int](ctx, s, `SELECT count(*) FROM events WHERE thread_id = $1 AND kind = $2`, id, kind)
}

func (s *Store) events(ctx context.Context, query string, args ...any) ([]*bandav1.Event, error) {
	rows, _ := s.db.Query(ctx, query, args...)
	return pgx.CollectRows(rows, pgx.RowTo[*bandav1.Event])
}

// Due returns the threads the sweep looks at: starting ones, those idle since
// before idle, those whose environment was deleted but not said so, and those
// suspended with their work on origin whose deletion isn't scheduled, though
// their owner settled them or they had no activity since before pushed.
func (s *Store) Due(ctx context.Context, idle, pushed time.Time) ([]Thread, error) {
	rows, _ := s.db.Query(ctx, `SELECT `+cols+` FROM threads t WHERE t.status = 'starting'
		OR t.status IN ('awaiting_input', 'errored') AND t.updated_at < $1
		OR t.env_delete_at <= now() AND NOT t.env_deleted
		OR t.status = 'suspended' AND t.env_pushed AND t.env_delete_at IS NULL AND (t.updated_at < $2
			OR EXISTS (SELECT 1 FROM thread_views v WHERE v.user_id = t.owner_id AND v.thread_id = t.id AND v.settled_at IS NOT NULL))`, idle, pushed)
	return pgx.CollectRows(rows, pgx.RowToStructByNameLax[Thread])
}
