package api

import (
	"slices"
	"time"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// alerts is alerts() in web/src/lib/inbox.ts, for push: what deserves a
// notification between two inbox snapshots. Both run the cases in
// web/src/lib/alerts.cases.json; change them together.
func alerts(prev, next *bandav1.InboxWatchResponse, name func(string) string, now time.Time) []pushMessage {
	was := map[string]*bandav1.Thread{}
	for _, t := range prev.Threads {
		was[t.Id] = t
	}
	var out []pushMessage
	add := func(t *bandav1.Thread, title, kind string) {
		out = append(out, pushMessage{Href: "/t/" + t.Id, Title: title, Body: t.Title, Kind: kind})
	}
	for _, t := range next.Threads {
		if t.Settled || t.SnoozedUntil != nil && t.SnoozedUntil.AsTime().After(now) {
			continue
		}
		p := was[t.Id]
		if t.TurnRequests > p.GetTurnRequests() {
			add(t, "A teammate asks to run your agent", "asks")
		}
		var fresh []string
		for _, n := range t.PermissionTools {
			if !slices.Contains(p.GetPermissionTools(), n) {
				fresh = append(fresh, n)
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
	mentioned := map[string]bool{}
	for _, t := range prev.Mentioned {
		mentioned[t.Id] = true
	}
	for _, t := range next.Mentioned {
		if mentioned[t.Id] {
			continue
		}
		if t.HandoffTo != "" {
			add(t, name(t.OwnerId)+" hands you a thread", "mention")
		} else {
			add(t, "You were mentioned in "+name(t.OwnerId)+"'s thread", "mention")
		}
	}
	if next.GetLoginNeeded() && !prev.GetLoginNeeded() {
		out = append(out, pushMessage{Href: "/settings", Title: "Log in to Claude", Body: "Your agents can’t run until you log in again.", Kind: "login"})
	}
	return out
}
