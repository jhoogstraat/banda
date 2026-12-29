package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// PullRequest is the thread's linked pull request as last fetched, or nil.
func (s *Store) PullRequest(ctx context.Context, threadID string) (*bandav1.PullRequest, error) {
	var data []byte
	err := s.db.QueryRow(ctx, `SELECT data FROM pull_requests WHERE thread_id = $1`, threadID).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	pr := new(bandav1.PullRequest)
	return pr, protojson.UnmarshalOptions{DiscardUnknown: true}.Unmarshal(data, pr) // an older snapshot may have fields since dropped
}

// PutPullRequest stores the thread's pull request and records the poll.
func (s *Store) PutPullRequest(ctx context.Context, threadID string, pr *bandav1.PullRequest) error {
	data, err := protojson.Marshal(pr)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(ctx, `INSERT INTO pull_requests (thread_id, data) VALUES ($1, $2)
		ON CONFLICT (thread_id) DO UPDATE SET data = $2, polled_at = now()`, threadID, data)
	return err
}

// Polled is a linked pull request that may be due for a poll.
type Polled struct {
	ThreadID, OwnerID string
	State             string // bandav1.PullState name
	PolledAt          time.Time
}

// PullRequestsToPoll lists the linked pull requests that aren't merged, least recently polled first.
func (s *Store) PullRequestsToPoll(ctx context.Context) ([]Polled, error) {
	rows, _ := s.db.Query(ctx, `SELECT p.thread_id, t.owner_id, coalesce(p.data->'summary'->>'state', '') AS state, p.polled_at
		FROM pull_requests p JOIN threads t ON t.id = p.thread_id
		WHERE coalesce(p.data->'summary'->>'state', '') <> 'PULL_STATE_MERGED' ORDER BY p.polled_at`) // CollectRows returns its error
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Polled])
}
