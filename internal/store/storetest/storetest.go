// Package storetest gives tests an empty database of their own.
package storetest

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// URL makes an empty database on TEST_DATABASE_URL and drops it after the test. Without that variable it
// uses the dev Postgres, and skips the test when that isn't running.
func URL(t *testing.T) string {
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
	name := fmt.Sprintf("banda_test_%d_%d", os.Getpid(), time.Now().UnixNano())
	if _, err := admin.Exec(context.Background(), "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { admin.Exec(context.Background(), "DROP DATABASE "+name+" WITH (FORCE)") })
	u, err := url.Parse(server)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	return u.String()
}
