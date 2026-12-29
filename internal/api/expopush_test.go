package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestExpoToken(t *testing.T) {
	for token, want := range map[string]bool{
		"ExponentPushToken[AbCdEfGhIjKlMnOpQrStUv]":                      true,
		"ExpoPushToken[AbCd-fGhIj_lMnOpQrStUv]":                          true,
		"ExponentPushToken[]":                                            false,
		"ExponentPushToken[short]":                                       false,
		"ExponentPushToken[AbCdEfGhIjKlMnOpQrStUv":                       false,
		"xExponentPushToken[AbCdEfGhIjKlMnOpQrStUv]":                     false,
		"ExponentPushToken[AbCdEfGhIjKlMnOpQrStUv]\n":                    false,
		"ExponentPushToken[AbCdEfGh IjKlMnOpQrStUv]":                     false,
		"ExponentPushToken[AbCdEfGh]IjKlMnOpQrStUv]":                     false,
		"ExponentPushToken[" + strings.Repeat("a", 101) + "]":            false,
		"https://exp.host/ExponentPushToken[AbCdEfGhIjKlMnOpQrStUv]":     false,
		"exponentpushtoken[AbCdEfGhIjKlMnOpQrStUv]":                      false,
		"ExponentPushToken[AbCdEfGhIjKlMnOpQrStUv],ExponentPushToken[b]": false,
	} {
		if expoToken.MatchString(token) != want {
			t.Errorf("%q: %v", token, !want)
		}
	}
}

func TestSendExpo(t *testing.T) {
	const token = "ExponentPushToken[AbCdEfGhIjKlMnOpQrStUv]"
	var status int
	var answer, path string
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path, got = r.Method+" "+r.URL.Path, nil
		b, _ := io.ReadAll(r.Body)
		json.Unmarshal(b, &got)
		w.WriteHeader(status)
		io.WriteString(w, answer)
	}))
	defer srv.Close()
	PushTestURL = srv.URL
	defer func() { PushTestURL = "" }()

	m := pushMessage{Title: "Your agent finished", Body: strings.Repeat("x", 200), Href: "/t/abc", Kind: "done"}
	for _, c := range []struct {
		status int
		answer string
		want   error // nil: taken; errGone, errRetry, or any other
	}{
		{200, `{"data":{"status":"ok","id":"x"}}`, nil},
		{200, `{"data":{"status":"error","message":"\"` + token + `\" is gone","details":{"error":"DeviceNotRegistered"}}}`, errGone},
		{200, `{"data":{"status":"error","message":"m","details":{"error":"MessageRateExceeded"}}}`, errRetry},
		{200, `{"data":{"status":"error","message":"` + token + `","details":{"error":"MessageTooBig"}}}`, io.EOF},
		{200, `{"data":{"status":"error","message":"` + token + `"}}`, io.EOF},
		{400, `{"errors":[{"code":"VALIDATION_ERROR","message":"` + token + `"}]}`, io.EOF},
		{429, `{"errors":[{"code":"TOO_MANY_REQUESTS","message":"m"}]}`, errRetry},
		{502, `<html>`, errRetry},
		{302, ``, io.EOF},
		{200, `<html>`, io.EOF},
		{200, `{}`, io.EOF},
	} {
		status, answer = c.status, c.answer
		err := sendExpo(t.Context(), token, m)
		if c.want == io.EOF {
			if err == nil || errors.Is(err, errGone) || errors.Is(err, errRetry) {
				t.Errorf("%d %s: %v, want an error that is neither gone nor to retry", c.status, c.answer, err)
			}
		} else if !errors.Is(err, c.want) {
			t.Errorf("%d %s: %v, want %v", c.status, c.answer, err, c.want)
		}
		if err != nil && strings.Contains(err.Error(), token) {
			t.Errorf("the error names the token: %v", err)
		}
	}
	if path != "POST /--/api/v2/push/send" {
		t.Errorf("request %s", path)
	}
	data, _ := got["data"].(map[string]any)
	if got["to"] != token || got["title"] != m.Title || len([]rune(got["body"].(string))) != 120 || got["priority"] != "normal" ||
		got["sound"] != "default" || got["threadId"] != "/t/abc" || got["collapseId"] != "/t/abc" || data["href"] != "/t/abc" || data["kind"] != "done" {
		t.Errorf("message %v", got)
	}

	srv.Close()
	if err := sendExpo(t.Context(), token, m); !errors.Is(err, errRetry) {
		t.Errorf("unreachable: %v", err)
	}
	if h := hostOf(token); h != "exp.host" {
		t.Errorf("hostOf = %q", h)
	}
}
