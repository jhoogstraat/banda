package api

import (
	"slices"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// alerts is alerts() in web/src/lib/inbox.ts, for push: what deserves a
// notification in what WatchThreads sent (next), after prev and whether a login
// was needed. Both run the cases in web/src/lib/alerts.cases.json; change them
// together.
func alerts(prev map[string]*bandav1.Thread, login bool, next *bandav1.WatchThreadsResponse, name func(string) string, now time.Time) []pushMessage {
	var out []pushMessage
	add := func(t *bandav1.Thread, title, kind string) {
		out = append(out, pushMessage{Href: "/t/" + t.Id, Title: title, Body: t.Title, Kind: kind})
	}
	for _, t := range next.Threads {
		p := prev[t.Id]
		if t.Mentioned {
			if !p.GetMentioned() && t.HandoffTo != "" {
				add(t, name(t.OwnerId)+" hands you a thread", "mention")
			} else if !p.GetMentioned() {
				add(t, "You were mentioned in "+name(t.OwnerId)+"'s thread", "mention")
			}
			continue
		}
		if t.Settled || t.SnoozedUntil != nil && t.SnoozedUntil.AsTime().After(now) {
			continue
		}
		if t.TurnRequests > p.GetTurnRequests() {
			add(t, "A teammate asks to run your agent", "asks")
		}
		var fresh []string
		for i, id := range t.PermissionIds {
			if !slices.Contains(p.GetPermissionIds(), id) {
				fresh = append(fresh, t.PermissionTools[i])
			}
		}
		switch {
		case slices.Contains(fresh, "ExitPlanMode"):
			add(t, "Your agent has a plan for you to approve", "asks")
		case slices.Contains(fresh, "AskUserQuestion"):
			add(t, "Your agent has a question", "asks")
		case len(fresh) > 0:
			add(t, "Your agent asks to use "+fresh[0], "asks")
		}
		if p != nil && p.Status == t.Status {
			continue
		}
		if t.Status == bandav1.Status_STATUS_AWAITING_INPUT && t.TurnRequests == 0 {
			add(t, "Your agent finished", "done")
		}
		if t.Status == bandav1.Status_STATUS_ERRORED {
			add(t, "Your thread failed", "asks")
		}
	}
	if next.GetLoginNeeded() && !login {
		out = append(out, pushMessage{Href: "/settings", Title: "Log in to Claude", Body: "Your agents can’t run until you log in again.", Kind: "login"})
	}
	return out
}
