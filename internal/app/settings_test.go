package app

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestUploadSettingsIntegration(t *testing.T) {
	databaseURL := env("LUMIO_TEST_DATABASE_URL", "")
	if databaseURL == "" {
		t.Skip("set LUMIO_TEST_DATABASE_URL for integration tests")
	}
	cfg := featureConfig(t, databaseURL, (&url.URL{Scheme: "file", Path: t.TempDir()}).String())
	a, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	var cookie *http.Cookie
	request := func(app *App, method, path string, body io.Reader, typ string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "http://photos.test"+path, body)
		r.Header.Set("X-Lumio-Request", "1")
		r.Header.Set("Content-Type", typ)
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		app.Handler().ServeHTTP(w, r)
		return w
	}
	check := func(w *httptest.ResponseRecorder, code int) {
		t.Helper()
		if w.Code != code {
			t.Fatalf("got %d want %d: %s", w.Code, code, w.Body.String())
		}
	}
	check(request(a, "GET", "/api/v1/settings", nil, ""), 401)
	check(request(a, "PUT", "/api/v1/settings", strings.NewReader(`{"maxUploadBytes":0}`), "application/json"), 401)
	login := request(a, "POST", "/api/v1/sessions", strings.NewReader(`{"password":"feature-test-password"}`), "application/json")
	check(login, 201)
	cookie = login.Result().Cookies()[0]
	limit := func(app *App, path string, want int64) {
		t.Helper()
		w := request(app, "GET", path, nil, "")
		check(w, 200)
		var value struct {
			MaxUploadBytes int64 `json:"maxUploadBytes"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &value); err != nil {
			t.Fatal(err)
		}
		if value.MaxUploadBytes != want {
			t.Fatalf("limit = %d want %d", value.MaxUploadBytes, want)
		}
	}
	limit(a, "/api/v1/settings", cfg.MaxUploadBytes)
	for _, input := range []string{`{}`, `{"maxUploadBytes":null}`, `{"maxUploadBytes":-1}`, `{"maxUploadBytes":1}`, `{"maxUploadBytes":1.5}`, `{"maxUploadBytes":9223372036854775807}`, `{"maxUploadBytes":0,"unexpected":true}`} {
		check(request(a, "PUT", "/api/v1/settings", strings.NewReader(input), "application/json"), 400)
	}
	check(request(a, "PUT", "/api/v1/settings", strings.NewReader(`{"maxUploadBytes":1073741824}`), "application/json"), 200)
	limit(a, "/api/v1/settings", 1<<30)
	check(request(a, "PUT", "/api/v1/settings", strings.NewReader(`{"maxUploadBytes":0}`), "application/json"), 200)
	// A fresh process with a different environment fallback must retain the saved setting.
	cfg.MaxUploadBytes = 1 << 20
	b, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	limit(b, "/api/v1/settings", 0)
	limit(b, "/api/v1/sessions/current", 0)
	// A valid MP4 free box grows the fixture beyond the old 32 MiB ceiling.
	data := videoFixture(t, "mp4")
	padding := make([]byte, 33<<20)
	binary.BigEndian.PutUint32(padding, uint32(len(padding)))
	copy(padding[4:], "free")
	data = append(data, padding...)
	upload := func(app *App) *httptest.ResponseRecorder {
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		part, err := writer.CreateFormFile("photo", "large.mp4")
		if err != nil {
			t.Fatal(err)
		}
		part.Write(data)
		writer.Close()
		return request(app, "POST", "/api/v1/photos", &body, writer.FormDataContentType())
	}
	check(upload(b), 201)
	check(request(a, "PUT", "/api/v1/settings", strings.NewReader(`{"maxUploadBytes":1048576}`), "application/json"), 200)
	limit(b, "/api/v1/sessions/current", 1<<20)
	check(upload(b), 413)
	check(request(b, "PUT", "/api/v1/settings", strings.NewReader(`{"maxUploadBytes":67108864}`), "application/json"), 200)
	check(upload(a), 200)
}
