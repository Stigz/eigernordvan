package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTelegramMessages(t *testing.T) {
	odometer := 251234.0
	tests := map[string]struct{ got, want string }{
		"overnight booking": {
			bookingMessage("erfasst", bookingRecord{Status: "booked", GuestName: "Anna\nMuster", StartDate: "2027-01-12", EndDate: "2027-01-15", Nights: 3, EstimateTotal: 325, PaymentStatus: "unpaid"}),
			"🚐 Buchung erfasst\nAnna Muster\n12.01.2027 – 15.01.2027 (3 Nächte)\nCHF 325.00 · offen",
		},
		"day booking with open kilometres": {
			bookingMessage("geändert", bookingRecord{Status: "booked", GuestName: "Anna", StartDate: "2027-01-12", EndDate: "2027-01-12", StartTime: "09:00", EndTime: "18:00", EstimateTotal: 10, KMPending: true, PaymentStatus: "paid"}),
			"🚐 Buchung geändert\nAnna\n12.01.2027, 09:00–18:00 Uhr (Tagesmiete)\nab CHF 10.00 · bezahlt",
		},
		"block": {
			bookingMessage("gelöscht", bookingRecord{Status: "blocked", StartDate: "2027-01-12", EndDate: "2027-01-13", Nights: 1, EstimateTotal: 175}),
			"⛔ Sperrung gelöscht\n12.01.2027 – 13.01.2027 (1 Nacht)",
		},
		"trip": {
			tripMessage("erfasst", tripRecord{Timestamp: "2027-01-12T23:30:00Z", UserName: "Nic", StartKM: 1000, EndKM: 1120.5}),
			"🛣️ Nutzung erfasst\nNic\n13.01.2027\n120.5 km (1000 km → 1120.5 km)",
		},
		"open trip": {
			tripMessage("gestartet", tripRecord{Timestamp: "2027-01-12T10:00:00Z", UserName: "Nic", StartKM: 1000}),
			"🛣️ Nutzung gestartet\nNic\n12.01.2027\nStart bei 1000 km",
		},
		"fuel": {
			fuelMessage("erfasst", "2027-01-12T10:00:00Z", fuelRequest{UserName: "Nic", Liters: 40.5, FuelCostCHF: 78.2, OdometerKM: &odometer, Partial: true}),
			"⛽ Tankung erfasst\nNic\n12.01.2027\n40.50 l · CHF 78.20 · nicht vollgetankt\nKilometerstand 251234 km",
		},
		"missed fuel": {
			fuelMessage("erfasst", "2027-01-12T10:00:00Z", fuelRequest{UserName: "Nic", Missed: true}),
			"⛽ Vergessene Tankung erfasst\nNic\n12.01.2027",
		},
		"cost": {
			costMessage("erfasst", costEntryPayload{Description: "Domain", Date: "2026-12-23", AmountCHF: 5, PaidBy: "Nic"}),
			"🧾 Abrechnungseintrag erfasst\nDomain\n23.12.2026\nCHF 5.00\nBezahlt von Nic",
		},
		"historical import": {costMessage("erfasst", costEntryPayload{Description: "Alt", HistoricalOnly: true}), ""},
	}
	for name, test := range tests {
		if test.got != test.want {
			t.Errorf("%s:\ngot  %q\nwant %q", name, test.got, test.want)
		}
	}
}

func TestTelegramSend(t *testing.T) {
	calls, status := 0, http.StatusOK
	var path string
	var body map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		path = r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(status)
		_, _ = w.Write([]byte(`{"ok":false,"description":"chat not found"}`))
	}))
	n := newTelegramNotifier(" test-token\n", "-100123")
	n.baseURL = server.URL

	if err := n.send(context.Background(), "Hallo"); err != nil {
		t.Fatalf("send: %v", err)
	}
	if path != "/bottest-token/sendMessage" || body["chat_id"] != "-100123" || body["text"] != "Hallo" {
		t.Fatalf("unexpected request %s %v", path, body)
	}
	if _, set := body["parse_mode"]; set {
		t.Fatal("user input must be sent as plain text")
	}

	status = http.StatusBadRequest
	if err := n.send(context.Background(), "Hallo"); err == nil || !strings.Contains(err.Error(), "chat not found") {
		t.Fatalf("expected Telegram's reason, got %v", err)
	}

	before := calls
	off := telegramNotifier{baseURL: server.URL, chatID: "-100123"}
	off.notify(context.Background(), "Hallo")
	n.notify(context.Background(), "")
	if calls != before {
		t.Fatal("unconfigured or empty notifications must not be sent")
	}

	server.Close()
	if err := n.send(context.Background(), "Hallo"); err == nil || strings.Contains(err.Error(), "test-token") {
		t.Fatalf("connection errors must be reported without the token, got %v", err)
	}
}
