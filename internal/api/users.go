package api

import (
	"context"
	"slices"

	"google.golang.org/protobuf/types/known/emptypb"

	bandav1 "github.com/jhoogstraat/banda/gen/banda/v1"
)

func (s *Service) Me(ctx context.Context, _ *emptypb.Empty) (*bandav1.MeResponse, error) {
	id := user(ctx)
	if err := s.store.SetUser(ctx, id, nil); err != nil {
		return nil, err
	}
	users, err := s.users(ctx)
	if err != nil {
		return nil, err
	}
	i := slices.IndexFunc(users, func(u *bandav1.User) bool { return u.Id == id })
	return &bandav1.MeResponse{User: users[i], TeamIdentity: s.TeamIdentity, PushKey: s.pushKey(), ExpoPush: s.ExpoPush}, nil
}

func (s *Service) pushKey() []byte {
	if s.WebPush == nil {
		return nil
	}
	return s.WebPush.Public
}

// users is everyone, as clients see them.
func (s *Service) users(ctx context.Context) ([]*bandav1.User, error) {
	users, err := s.store.Users(ctx)
	out := make([]*bandav1.User, len(users))
	for i, u := range users {
		out[i] = &bandav1.User{Id: u.ID, Name: u.Name, Email: u.Email}
	}
	return out, err
}

func (s *Service) names(ctx context.Context) map[string]string { return names(ctx, s.store) }
