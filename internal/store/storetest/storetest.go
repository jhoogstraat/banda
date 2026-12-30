// Package storetest gives tests a database of their own.
package storetest

import (
	"context"
	"crypto/rand"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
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
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	admin, err := pgx.Connect(ctx, server)
	if err != nil {
		missing("no Postgres at %s: %v", server, err)
	}
	t.Cleanup(func() { admin.Close(context.Background()) })
	name := "banda_test_" + strings.ToLower(rand.Text())
	var throwaway bool // `mise run test` made it, and drops all of it
	if err := admin.QueryRow(ctx, "SELECT EXISTS (SELECT FROM pg_database WHERE datname = 'banda_schema')").Scan(&throwaway); err != nil {
		t.Fatal(err)
	}
	create := "CREATE DATABASE " + name
	if throwaway && schema {
		create += " TEMPLATE banda_schema STRATEGY FILE_COPY"
	}
	if _, err := admin.Exec(context.Background(), create); err != nil {
		t.Fatal(err)
	}
	if !throwaway {
		t.Cleanup(func() { admin.Exec(context.Background(), "DROP DATABASE "+name+" WITH (FORCE)") })
	}
	u, err := url.Parse(server)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	return u.String()
}
