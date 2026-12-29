package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
	"github.com/jhoogstraat/banda/gen/banda/v1/bandav1connect"
)

// newAPI is a client for the API's RunnerService, over h2c.
func newAPI() bandav1connect.RunnerServiceClient {
	tr := &http.Transport{Protocols: new(http.Protocols)}
	tr.Protocols.SetUnencryptedHTTP2(true)
	return bandav1connect.NewRunnerServiceClient(connect.NewClient(connecthttp.NewTransport(&http.Client{Transport: tr}, os.Getenv("BANDA_API_URL"))))
}

// gitCredential is git's credential helper for the repository's host (the
// runner binary with "git-credential", see checkout). It answers get with a
// short-lived token from the API for the thread's repository (the GitHub App's,
// or GitLab's git-only OAuth token, see internal/api/forgeconnect.go), never
// written anywhere else; a refusal goes to stderr, which git shows (see pushFailed), and git asks the next helper:
// GIT_TOKEN's, if the owner has one.
func gitCredential(action string) {
	io.Copy(io.Discard, os.Stdin)
	if action != "get" {
		return // store, erase: nothing is kept
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	c, err := newAPI().GitCredential(ctx, &bandav1.RunnerAuth{ThreadId: threadID, Token: os.Getenv("BANDA_RUNNER_TOKEN")})
	if err != nil {
		why := "Banda couldn't give git a credential: " + err.Error()
		if ce := new(connect.Error); errors.As(err, &ce) && ce.Code() == connect.CodeFailedPrecondition {
			why = ce.Message() // for a person to act on
		}
		fmt.Fprintln(os.Stderr, "Banda: "+why)
		return
	}
	fmt.Printf("username=%s\npassword=%s\n", c.Username, c.Password)
	if c.ExpiresAt != nil {
		fmt.Printf("password_expiry_utc=%d\n", c.ExpiresAt.AsTime().Unix())
	}
}
