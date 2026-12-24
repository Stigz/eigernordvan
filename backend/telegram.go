package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	telegramAPI     = "https://api.telegram.org"
	telegramTimeout = 3 * time.Second
)

// telegramNotifier posts short messages to the van team's chat. It stays off
// until both the bot token and the chat id are configured.
type telegramNotifier struct {
	token   string
	chatID  string
	baseURL string
}

func newTelegramNotifier(token, chatID string) telegramNotifier {
	return telegramNotifier{token: strings.TrimSpace(token), chatID: strings.TrimSpace(chatID), baseURL: telegramAPI}
}

// notify runs after a change is stored. A Telegram outage must never turn a
// saved change into an error, so failures are only logged.
func (n telegramNotifier) notify(ctx context.Context, text string) {
	if n.token == "" || n.chatID == "" || text == "" {
		return
	}
	if err := n.send(ctx, text); err != nil {
		log.Printf("telegram notification failed: %v", err)
	}
}

func (n telegramNotifier) send(ctx context.Context, text string) error {
	ctx, cancel := context.WithTimeout(ctx, telegramTimeout)
	defer cancel()
	// No parse_mode: names and notes are user input and must stay plain text.
	body, err := json.Marshal(map[string]any{
		"chat_id":              n.chatID,
		"text":                 text,
		"link_preview_options": map[string]bool{"is_disabled": true},
	})
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, n.baseURL+"/bot"+n.token+"/sendMessage", bytes.NewReader(body))
	if err != nil {
		return errors.New("invalid telegram request") // The original error contains the token.
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			return urlErr.Err // Drop the URL because it contains the token.
		}
		return errors.New("telegram request failed")
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusOK {
		return nil
	}
	var result struct {
		Description string `json:"description"`
	}
	_ = json.NewDecoder(io.LimitReader(response.Body, 4096)).Decode(&result)
	return fmt.Errorf("status %d: %s", response.StatusCode, result.Description)
}

func bookingMessage(action string, booking bookingRecord) string {
	title := "🚐 Buchung " + action
	if booking.Status == "blocked" {
		title = "⛔ Sperrung " + action
	}
	dates := messageDate(booking.StartDate)
	if booking.StartTime != "" {
		dates += fmt.Sprintf(", %s–%s Uhr (Tagesmiete)", booking.StartTime, booking.EndTime)
	} else {
		unit := "Nächte"
		if booking.Nights == 1 {
			unit = "Nacht"
		}
		dates += fmt.Sprintf(" – %s (%d %s)", messageDate(booking.EndDate), booking.Nights, unit)
	}
	price := ""
	if booking.Status != "blocked" && booking.EstimateTotal > 0 {
		price = messageCHF(booking.EstimateTotal)
		if booking.KMPending {
			price = "ab " + price
		}
		price += map[string]string{"unpaid": " · offen", "partial": " · teilweise bezahlt", "paid": " · bezahlt"}[booking.PaymentStatus]
	}
	return messageLines(title, booking.GuestName, dates, price)
}

func tripMessage(action string, trip tripRecord) string {
	distance := "Start bei " + messageKM(trip.StartKM)
	if trip.EndKM > trip.StartKM {
		distance = fmt.Sprintf("%s (%s → %s)", messageKM(trip.EndKM-trip.StartKM), messageKM(trip.StartKM), messageKM(trip.EndKM))
	}
	return messageLines("🛣️ Nutzung "+action, trip.UserName, messageDate(trip.Timestamp), distance, trip.RentalNote)
}

func fuelMessage(action, timestamp string, fuel fuelRequest) string {
	title, amount := "⛽ Tankung "+action, ""
	switch {
	case fuel.Missed:
		title = "⛽ Vergessene Tankung " + action
	case fuel.Estimated:
		title = "⛽ Dieselschätzung " + action
	}
	if !fuel.Missed {
		amount = fmt.Sprintf("%.2f l · %s", fuel.Liters, messageCHF(fuel.FuelCostCHF))
		if fuel.Partial {
			amount += " · nicht vollgetankt"
		}
	}
	odometer := ""
	if fuel.OdometerKM != nil {
		odometer = "Kilometerstand " + messageKM(*fuel.OdometerKM)
	}
	return messageLines(title, fuel.UserName, messageDate(timestamp), amount, odometer)
}

// costMessage is empty for historical entries: those arrive as bulk imports.
func costMessage(action string, entry costEntryPayload) string {
	if entry.HistoricalOnly || entry.Historical {
		return ""
	}
	paidBy := ""
	if entry.PaidBy != "" {
		paidBy = "Bezahlt von " + entry.PaidBy
	}
	return messageLines("🧾 Abrechnungseintrag "+action, entry.Description, messageDate(entry.Date), messageCHF(entry.AmountCHF), paidBy)
}

// messageLines keeps each value on one short line and skips empty ones.
func messageLines(lines ...string) string {
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.Join(strings.Fields(line), " ")
		if runes := []rune(line); len(runes) > 200 {
			line = string(runes[:199]) + "…"
		}
		if line != "" {
			kept = append(kept, line)
		}
	}
	return strings.Join(kept, "\n")
}

func messageDate(value string) string {
	if day, err := time.Parse("2006-01-02", value); err == nil {
		return day.Format("02.01.2006")
	}
	stamp, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return ""
	}
	if zurich, err := time.LoadLocation("Europe/Zurich"); err == nil {
		stamp = stamp.In(zurich)
	}
	return stamp.Format("02.01.2006")
}

func messageCHF(amount float64) string { return fmt.Sprintf("CHF %.2f", amount) }

func messageKM(km float64) string {
	return strconv.FormatFloat(math.Round(km*10)/10, 'f', -1, 64) + " km"
}
