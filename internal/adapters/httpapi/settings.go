package httpapi

import "net/http"

func (a *API) getSettings(w http.ResponseWriter, r *http.Request) {
	limit, err := a.cfg.Settings.UploadLimit(r.Context())
	if err != nil {
		internal(w, err)
		return
	}
	jsonResponse(w, 200, map[string]int64{"maxUploadBytes": limit})
}

func (a *API) saveSettings(w http.ResponseWriter, r *http.Request) {
	var input struct {
		MaxUploadBytes *int64 `json:"maxUploadBytes"`
	}
	if !decodeJSON(w, r, &input) {
		return
	}
	if input.MaxUploadBytes == nil {
		problem(w, 400, "provide maxUploadBytes (0 means unlimited)")
		return
	}
	if err := a.cfg.Settings.SaveUploadLimit(r.Context(), *input.MaxUploadBytes); err != nil {
		coreProblem(w, err)
		return
	}
	jsonResponse(w, 200, map[string]int64{"maxUploadBytes": *input.MaxUploadBytes})
}
