package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
)

// Push to the phone app goes through Expo's push service
// (https://docs.expo.dev/push-notifications/sending-notifications/): in Expo
// Go only Expo's key reaches the app. Unlike web push it can read what it
// carries, so it is off unless EXPO_PUSH=1 (docs/mobile.md, "Notifications").

// expoHost is the only host Banda pushes to for the app, whatever the token.
const expoHost = "exp.host"

// expoToken is an Expo push token, which stands in for the endpoint of the
// app's subscription. It is sent to Expo as it is, so only its known alphabet.
var expoToken = regexp.MustCompile(`^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$`)

var errExpoOff = errors.New("push to the app is off on this Banda (EXPO_PUSH): alerts need the app open")

// sendExpo pushes m to one phone. Expo answers with a ticket: whether it took
// the message, or knows the phone to be gone.
// ponytail: receipts aren't fetched. A phone Apple reports gone shows in the ticket of a later push; one that
// never does goes with its session, or after 30 days without the app.
func sendExpo(ctx context.Context, token string, m pushMessage) error {
	origin := "https://" + expoHost
	if PushTestURL != "" {
		origin = PushTestURL
	}
	// collapseId: like web push's tag, a page's newer alert replaces its older one. An app that shows alerts
	// itself while open can use the same id and show each once.
	body, _ := json.Marshal(map[string]any{"to": token, "title": m.Title, "body": m.shortBody(),
		"data": map[string]string{"href": m.Href, "kind": m.Kind}, "sound": "default", "priority": m.urgency(),
		"ttl": pushTTL, "threadId": m.Href, "collapseId": m.Href})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, origin+"/--/api/v2/push/send", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	res, err := pushClient.Do(req)
	if err != nil {
		return fmt.Errorf("push to %s: %w (%w)", expoHost, errors.Unwrap(err), errRetry)
	}
	defer res.Body.Close()
	// Codes only: the messages next to them repeat the token.
	var out struct {
		Data struct {
			Status  string
			Details struct{ Error string }
		}
		Errors []struct{ Code string }
	}
	err = json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&out)
	code := out.Data.Details.Error
	if len(out.Errors) > 0 {
		code = out.Errors[0].Code
	}
	switch {
	case res.StatusCode == http.StatusTooManyRequests || res.StatusCode >= 500 || code == "TOO_MANY_REQUESTS" || code == "MessageRateExceeded":
		return fmt.Errorf("push to %s: %s %.40q (%w)", expoHost, res.Status, code, errRetry)
	case code == "DeviceNotRegistered":
		return errGone
	case err != nil || res.StatusCode/100 != 2 || out.Data.Status != "ok":
		return fmt.Errorf("push to %s: %s %.40q", expoHost, res.Status, code)
	}
	return nil
}
