package api

import (
	"cmp"
	"context"
	"slices"
	"strings"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

// AddRepository gives a thread without a repository one. The environment
// restarts, and its runner turns the agent's folder into a checkout of the
// thread branch, keeping the files already there as uncommitted changes.
// From then on it is a thread like any other.
//
// Until a checkout of it succeeded (a wrong URL or base branch), the
// repository can be changed the same way, or removed with an empty URL: the
// failed checkout left the folder as it was.
func (s *Service) AddRepository(ctx context.Context, req *bandav1.AddRepositoryRequest) (*emptypb.Empty, error) {
	repo, base := strings.TrimSpace(req.RepoUrl), cmp.Or(strings.TrimSpace(req.BaseBranch), "main")
	if repo != "" {
		if err := checkRepoURL(repo); err != nil {
			return nil, err
		}
	}
	by := user(ctx)
	_, err := s.change(ctx, req.ThreadId, func(c *change) error {
		if c.RepoURL != "" {
			steps, err := c.tx.EventsOf(ctx, c.ID, 0, "setupStep")
			if err != nil {
				return err
			}
			if slices.ContainsFunc(steps, func(e *bandav1.Event) bool {
				st := e.GetSetupStep()
				return st.Id == "checkout" && st.State == bandav1.SetupState_SETUP_STATE_DONE
			}) && c.CheckOwner(by) == nil {
				return errRepoKept // work may be on its branch
			}
		} else if repo == "" {
			return connect.NewError(connect.CodeInvalidArgument, "a repository URL is required")
		}
		if err := c.Restart(by); err != nil {
			return err
		}
		c.restart()
		c.RepoURL, c.BaseBranch, c.Branch = repo, base, "banda/"+c.ID
		if repo == "" {
			c.BaseBranch, c.Branch = "", ""
		}
		c.emit(by, &bandav1.RepoAdded{RepoUrl: c.RepoURL, BaseBranch: c.BaseBranch})
		return nil
	})
	return &emptypb.Empty{}, err
}

var errRepoKept = connect.NewError(connect.CodeFailedPrecondition, "the thread's repository was checked out: it can't be changed")
