package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// ForgeAppChange is someone setting up, replacing or removing the team's app
// on a forge from Settings (see migration 0014).
type ForgeAppChange struct {
	Forge, Host, Action, By string
	At                      time.Time
	AppID, Name, Owner      string
	Personal                bool // a user account owns it
	WasName, WasOwner       string
}

// ForgeConnection is a user's OAuth connection to a forge host; its tokens
// are in a Kubernetes Secret.
type ForgeConnection struct {
	UserID, Host, Forge, Login string
	ForgeID                    int64
	AvatarURL                  string
	ConnectedAt                time.Time
	Broken                     bool
}

// ForgeAppChanges are the latest changes to the team's GitHub App (there is
// one) and to each host's GitLab application.
func (s *Store) ForgeAppChanges(ctx context.Context) ([]ForgeAppChange, error) {
	rows, _ := s.db.Query(ctx, `SELECT DISTINCT ON (forge, CASE forge WHEN 'gitlab' THEN host END)
			forge, host, action, by_user, at, app_id, name, owner, personal, was_name, was_owner
		FROM forge_app_changes ORDER BY forge, CASE forge WHEN 'gitlab' THEN host END, id DESC`) // CollectRows returns its error
	return pgx.CollectRows(rows, pgx.RowToStructByPos[ForgeAppChange])
}

func (s *Store) AddForgeAppChange(ctx context.Context, c ForgeAppChange) error {
	_, err := s.db.Exec(ctx, `INSERT INTO forge_app_changes (forge, host, action, by_user, app_id, name, owner, personal, was_name, was_owner)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, c.Forge, c.Host, c.Action, c.By, c.AppID, c.Name, c.Owner, c.Personal, c.WasName, c.WasOwner)
	return err
}

// GitHubAppOwner records who owns the GitHub App now: it can be transferred.
func (s *Store) GitHubAppOwner(ctx context.Context, appID, owner string, personal bool) error {
	_, err := s.db.Exec(ctx, `UPDATE forge_app_changes SET owner = $2, personal = $3
		WHERE id = (SELECT max(id) FROM forge_app_changes WHERE forge = 'github') AND app_id = $1`, appID, owner, personal)
	return err
}

// ForgeConnections are the user's.
func (s *Store) ForgeConnections(ctx context.Context, userID string) ([]ForgeConnection, error) {
	rows, _ := s.db.Query(ctx, `SELECT user_id, host, forge, login, forge_id, avatar_url, connected_at, broken
		FROM forge_connections WHERE user_id = $1`, userID)
	return pgx.CollectRows(rows, pgx.RowToStructByPos[ForgeConnection])
}

// ForgeConnection returns the user's connection to host, nil if none.
func (s *Store) ForgeConnection(ctx context.Context, userID, host string) (*ForgeConnection, error) {
	all, err := s.ForgeConnections(ctx, userID)
	for _, c := range all {
		if c.Host == host {
			return &c, err
		}
	}
	return nil, err
}

func (s *Store) PutForgeConnection(ctx context.Context, c ForgeConnection) error {
	_, err := s.db.Exec(ctx, `INSERT INTO forge_connections (user_id, host, forge, login, forge_id, avatar_url) VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (user_id, host) DO UPDATE SET forge = excluded.forge, login = excluded.login, forge_id = excluded.forge_id,
		avatar_url = excluded.avatar_url, connected_at = now(), broken = false`, c.UserID, c.Host, c.Forge, c.Login, c.ForgeID, c.AvatarURL)
	return err
}

func (s *Store) BreakForgeConnection(ctx context.Context, userID, host string) error {
	_, err := s.db.Exec(ctx, `UPDATE forge_connections SET broken = true WHERE user_id = $1 AND host = $2`, userID, host)
	return err
}

func (s *Store) DeleteForgeConnection(ctx context.Context, userID, host string) error {
	_, err := s.db.Exec(ctx, `DELETE FROM forge_connections WHERE user_id = $1 AND host = $2`, userID, host)
	return err
}

// ForgeConnectionUsers are the users connected to host.
func (s *Store) ForgeConnectionUsers(ctx context.Context, host string) ([]string, error) {
	rows, err := s.db.Query(ctx, `SELECT user_id FROM forge_connections WHERE host = $1`, host)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}
