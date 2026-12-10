package core

import "context"

// MaxUploadMiB keeps byte counts exact in browser clients and leaves room for multipart overhead.
const MaxUploadMiB int64 = 2147483647

type SettingsRepository interface {
	UploadLimit(context.Context, int64) (int64, error)
	SaveUploadLimit(context.Context, int64) error
}

type Settings struct {
	repo     SettingsRepository
	fallback int64
}

func NewSettings(repo SettingsRepository, fallback int64) *Settings {
	return &Settings{repo: repo, fallback: fallback}
}

// UploadLimit returns zero for unlimited uploads. An unset database value uses the environment default.
func (s *Settings) UploadLimit(ctx context.Context) (int64, error) {
	return s.repo.UploadLimit(ctx, s.fallback)
}

func (s *Settings) SaveUploadLimit(ctx context.Context, limit int64) error {
	if limit < 0 || limit > MaxUploadMiB<<20 || limit%(1<<20) != 0 {
		return invalid("upload limit must be a whole number of MiB between 0 and 2147483647 (0 means unlimited)")
	}
	return s.repo.SaveUploadLimit(ctx, limit)
}
