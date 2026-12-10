package postgres

import "context"

func (r *Repository) UploadLimit(ctx context.Context, fallback int64) (int64, error) {
	var limit int64
	err := r.db.QueryRow(ctx, "SELECT COALESCE(max_upload_bytes,$1) FROM lumio_settings WHERE id=true", fallback).Scan(&limit)
	return limit, err
}

func (r *Repository) SaveUploadLimit(ctx context.Context, limit int64) error {
	_, err := r.db.Exec(ctx, "UPDATE lumio_settings SET max_upload_bytes=$1 WHERE id=true", limit)
	return err
}
