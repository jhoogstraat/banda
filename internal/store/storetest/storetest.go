// Package storetest gives tests a database of their own.
package storetest

import (
	"context"
	"crypto/rand"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	adminOnce      sync.Once
	adminPool      *pgxpool.Pool
	adminThrowaway bool
	adminErr       error
)

// Empty makes an empty database on TEST_DATABASE_URL and drops it after the test. Without that variable it
// uses the dev Postgres, and skips the test when that isn't running.
func Empty(t *testing.T) string { return database(t, false) }

// URL is a database that store.Open brings up to date: a copy of the server's banda_schema, which `mise run test`
// makes with all migrations applied (schema in deploy/dev.sh), or an empty one on a server without.
func URL(t *testing.T) string { return database(t, true) }

func database(t *testing.T, schema bool) string {
	t.Helper()
	server, missing := os.Getenv("TEST_DATABASE_URL"), t.Fatalf
	if server == "" {
		server, missing = "postgres://banda:banda@localhost:5432/banda", t.Skipf
	}
	adminOnce.Do(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		cfg, err := pgxpool.ParseConfig(server)
		if err != nil {
			adminErr = err
			return
		}
		cfg.MaxConns = 8
		pool, err := pgxpool.NewWithConfig(ctx, cfg)
		if err != nil {
			adminErr = err
			return
		}
		if err := pool.QueryRow(ctx, "SELECT EXISTS (SELECT FROM pg_database WHERE datname = 'banda_schema')").Scan(&adminThrowaway); err != nil {
			pool.Close()
			adminErr = err
			return
		}
		adminPool = pool
	})
	if adminErr != nil {
		missing("no Postgres at %s: %v", server, adminErr)
	}
	name := "banda_test_" + strings.ToLower(rand.Text())
	create := "CREATE DATABASE " + name
	if adminThrowaway && schema {
		create += " TEMPLATE banda_schema"
	}
	if _, err := adminPool.Exec(context.Background(), create); err != nil {
		t.Fatal(err)
	}
	if !adminThrowaway {
		t.Cleanup(func() { adminPool.Exec(context.Background(), "DROP DATABASE "+name+" WITH (FORCE)") })
	}
	u, err := url.Parse(server)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	return u.String()
}
