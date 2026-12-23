package main

import (
	"context"
	"html"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-lambda-go/events"
)

const tcsPriceURL = "https://www.tcs.ch/de/camping-reisen/reiseinformationen/wissenswertes/fahrkosten-gebuehren/benzinpreise-schweiz.php"

type dieselPrice struct {
	Date        string  `json:"date"`
	CHFPerLiter float64 `json:"chf_per_liter"`
}

type dieselPriceCache struct {
	sync.Mutex
	price        dieselPrice
	refreshAfter time.Time
}

var priceTags = regexp.MustCompile(`<[^>]*>`)

// TCS publishes Swiss averages in columns: date, unleaded 95, unleaded 98, diesel.
var priceRow = regexp.MustCompile(`\b(\d{2}\.\d{2}\.\d{4}) \d[.,]\d{2} \d[.,]\d{2} (\d[.,]\d{2})\b`)

func latestDieselPrice(page string, today string) dieselPrice {
	text := strings.Join(strings.Fields(html.UnescapeString(priceTags.ReplaceAllString(page, " "))), " ")
	var newest dieselPrice
	for _, row := range priceRow.FindAllStringSubmatch(text, -1) {
		date, err := time.Parse("02.01.2006", row[1])
		if err != nil {
			continue
		}
		iso := date.Format("2006-01-02")
		price, err := strconv.ParseFloat(strings.ReplaceAll(row[2], ",", "."), 64)
		if err == nil && price > 0 && iso > newest.Date && iso <= today {
			newest = dieselPrice{Date: iso, CHFPerLiter: price}
		}
	}
	return newest
}

func fetchDieselPrice(ctx context.Context, today string) dieselPrice {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, tcsPriceURL, nil)
	if err != nil {
		return dieselPrice{}
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return dieselPrice{}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return dieselPrice{}
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return dieselPrice{}
	}
	return latestDieselPrice(string(body), today)
}

// Keep the external lookup independent of availability and booking writes.
func (h *handler) handleDieselPrice(ctx context.Context) (events.APIGatewayV2HTTPResponse, error) {
	cache := &h.diesel
	cache.Lock()
	defer cache.Unlock()
	now := time.Now()
	if now.After(cache.refreshAfter) {
		price := fetchDieselPrice(ctx, now.Format("2006-01-02"))
		if price.Date != "" && price.Date >= cache.price.Date {
			cache.price = price
			cache.refreshAfter = now.Add(6 * time.Hour)
		} else {
			cache.refreshAfter = now.Add(15 * time.Minute)
		}
	}
	if cache.price.Date == "" {
		return h.respond(http.StatusNoContent, nil), nil
	}
	response := h.respond(http.StatusOK, cache.price)
	response.Headers["Cache-Control"] = "public, max-age=21600"
	return response, nil
}
