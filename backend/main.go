package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/google/uuid"
)

type tripRequest struct {
	RentalNote       string   `json:"rental_note,omitempty"`
	RentalAmountCHF  *float64 `json:"rental_amount_chf,omitempty"`
	RentalReceivedBy string   `json:"rental_received_by,omitempty"`
	UserName         string   `json:"user_name"`
	StartKM          *float64 `json:"start_km,omitempty"`
	EndKM            *float64 `json:"end_km,omitempty"`
	Date             string   `json:"date,omitempty"`
}

type tripResponse struct {
	ID           string  `json:"id"`
	DeltaKM      float64 `json:"delta_km"`
	TripCostCHF  float64 `json:"trip_cost_chf"`
	EventType    string  `json:"event_type"`
	LoggedAtUTC  string  `json:"timestamp"`
	Confirmation string  `json:"confirmation"`
}

type openTripResponse struct {
	ID        string  `json:"id"`
	Timestamp string  `json:"timestamp"`
	UserName  string  `json:"user_name"`
	StartKM   float64 `json:"start_km"`
}

type personContext struct {
	Name              string   `json:"name"`
	LastTripStartKM   *float64 `json:"last_trip_start_km,omitempty"`
	LastTripEndKM     *float64 `json:"last_trip_end_km,omitempty"`
	HasOpenTrip       bool     `json:"has_open_trip"`
	OpenTripStartKM   *float64 `json:"open_trip_start_km,omitempty"`
	LastFuelOdometer  *float64 `json:"last_fuel_odometer_km,omitempty"`
	LastActivityAtUTC string   `json:"last_activity_at_utc,omitempty"`
}

type tripRecord struct {
	RentalNote       string   `json:"rental_note,omitempty"`
	RentalAmountCHF  *float64 `json:"rental_amount_chf,omitempty"`
	RentalReceivedBy string   `json:"rental_received_by,omitempty"`
	ID               string   `json:"id"`
	Timestamp        string   `json:"timestamp"`
	UserName         string   `json:"user_name"`
	StartKM          float64  `json:"start_km"`
	EndKM            float64  `json:"end_km"`
	DeltaKM          float64  `json:"delta_km"`
	TripCostCHF      float64  `json:"trip_cost_chf"`
	EventType        string   `json:"event_type"`
}

type fuelRequest struct {
	UserName         string   `json:"user_name"`
	OdometerKM       *float64 `json:"odometer_km,omitempty"`
	Liters           float64  `json:"liters"`
	FuelCostCHF      float64  `json:"fuel_cost_chf"`
	Missed           bool     `json:"missed"`
	Partial          bool     `json:"partial"`
	Estimated        bool     `json:"estimated"`
	PeriodStart      string   `json:"period_start,omitempty"`
	PeriodEnd        string   `json:"period_end,omitempty"`
	DistanceKM       float64  `json:"distance_km,omitempty"`
	PriceCHFPerLiter float64  `json:"price_chf_per_liter,omitempty"`
	LitersPer100KM   float64  `json:"liters_per_100km,omitempty"`
	Date             string   `json:"date,omitempty"`
	Note             string   `json:"note"`
}

type fuelRecord struct {
	ID               string  `json:"id"`
	Timestamp        string  `json:"timestamp"`
	UserName         string  `json:"user_name"`
	OdometerKM       float64 `json:"odometer_km,omitempty"`
	Liters           float64 `json:"liters"`
	FuelCostCHF      float64 `json:"fuel_cost_chf"`
	Missed           bool    `json:"missed"`
	Partial          bool    `json:"partial"`
	Estimated        bool    `json:"estimated"`
	PeriodStart      string  `json:"period_start,omitempty"`
	PeriodEnd        string  `json:"period_end,omitempty"`
	DistanceKM       float64 `json:"distance_km,omitempty"`
	PriceCHFPerLiter float64 `json:"price_chf_per_liter,omitempty"`
	LitersPer100KM   float64 `json:"liters_per_100km,omitempty"`
	Note             string  `json:"note,omitempty"`
	EventType        string  `json:"event_type"`
}

type eventRecord struct {
	RentalNote       string   `json:"rental_note,omitempty"`
	RentalAmountCHF  *float64 `json:"rental_amount_chf,omitempty"`
	RentalReceivedBy string   `json:"rental_received_by,omitempty"`
	ID               string   `json:"id"`
	Timestamp        string   `json:"timestamp"`
	UserName         string   `json:"user_name"`
	EventType        string   `json:"event_type"`
	StartKM          *float64 `json:"start_km,omitempty"`
	EndKM            *float64 `json:"end_km,omitempty"`
	DeltaKM          *float64 `json:"delta_km,omitempty"`
	TripCostCHF      *float64 `json:"trip_cost_chf,omitempty"`
	OdometerKM       *float64 `json:"odometer_km,omitempty"`
	Liters           *float64 `json:"liters,omitempty"`
	FuelCostCHF      *float64 `json:"fuel_cost_chf,omitempty"`
	PeriodStart      string   `json:"period_start,omitempty"`
	PeriodEnd        string   `json:"period_end,omitempty"`
	DistanceKM       *float64 `json:"distance_km,omitempty"`
	PriceCHFPerLiter *float64 `json:"price_chf_per_liter,omitempty"`
	LitersPer100KM   *float64 `json:"liters_per_100km,omitempty"`
	Note             string   `json:"note,omitempty"`
}

type bookingRequest struct {
	StartDate           string   `json:"start_date"`
	EndDate             string   `json:"end_date"`
	StartTime           string   `json:"start_time,omitempty"`
	EndTime             string   `json:"end_time,omitempty"`
	Status              string   `json:"status"`
	GuestName           *string  `json:"guest_name,omitempty"`
	Notes               *string  `json:"notes,omitempty"`
	DayKM               *float64 `json:"day_km,omitempty"`
	IncludedKMPerDay    *float64 `json:"included_km_per_day,omitempty"`
	NightlyRate         *float64 `json:"nightly_rate,omitempty"`
	PricingPolicy       string   `json:"pricing_policy,omitempty"`
	CleaningFee         *float64 `json:"cleaning_fee,omitempty"`
	CleaningFeeIncluded *bool    `json:"cleaning_fee_included,omitempty"`
	KMRate              *float64 `json:"km_rate,omitempty"`
	PaymentStatus       string   `json:"payment_status,omitempty"`
	PaidBy              *string  `json:"paid_by,omitempty"`
	PaidTo              *string  `json:"paid_to,omitempty"`
}

type bookingRecord struct {
	ID                  string  `json:"id"`
	StartDate           string  `json:"start_date"`
	EndDate             string  `json:"end_date"`
	StartTime           string  `json:"start_time,omitempty"`
	EndTime             string  `json:"end_time,omitempty"`
	Status              string  `json:"status"`
	GuestName           string  `json:"guest_name,omitempty"`
	Notes               string  `json:"notes,omitempty"`
	DayKM               float64 `json:"day_km"`
	KMPending           bool    `json:"km_pending,omitempty"`
	IncludedKMPerDay    float64 `json:"included_km_per_day"`
	NightlyRate         float64 `json:"nightly_rate"`
	PricingPolicy       string  `json:"pricing_policy"`
	CleaningFee         float64 `json:"cleaning_fee"`
	CleaningFeeIncluded bool    `json:"cleaning_fee_included"`
	KMRate              float64 `json:"km_rate"`
	EstimateTotal       float64 `json:"estimate_total"`
	Nights              int     `json:"nights"`
	PaymentStatus       string  `json:"payment_status"`
	PaidBy              string  `json:"paid_by,omitempty"`
	PaidTo              string  `json:"paid_to,omitempty"`
	CreatedAt           string  `json:"created_at"`
	UpdatedAt           string  `json:"updated_at"`
}

type bookingAvailabilityRecord struct {
	ID        string `json:"id"`
	StartDate string `json:"start_date"`
	EndDate   string `json:"end_date"`
	StartTime string `json:"start_time,omitempty"`
	EndTime   string `json:"end_time,omitempty"`
	Status    string `json:"status"`
}

type workEntryPayload struct {
	ID        string  `json:"id"`
	Person    string  `json:"person"`
	Month     string  `json:"month"`
	Days      float64 `json:"days"`
	WorkNotes string  `json:"work_notes"`
	CreatedAt string  `json:"created_at,omitempty"`
	UpdatedAt string  `json:"updated_at,omitempty"`
}

type workStatePayload struct {
	Entries []workEntryPayload `json:"entries"`
}

type costEntryPayload struct {
	ID                 string   `json:"id"`
	Date               string   `json:"date"`
	Type               string   `json:"type"`
	AmountCHF          float64  `json:"amount_chf"`
	Description        string   `json:"description"`
	Category           string   `json:"category"`
	PaidBy             string   `json:"paid_by,omitempty"`
	Participants       []string `json:"participants,omitempty"`
	FromPerson         string   `json:"from_person,omitempty"`
	ToPerson           string   `json:"to_person,omitempty"`
	HistoricalOnly     bool     `json:"historical_only"`
	SchemaVersion      string   `json:"schema_version,omitempty"`
	Period             string   `json:"period,omitempty"`
	Bucket             string   `json:"bucket,omitempty"`
	FundingAccount     string   `json:"funding_account,omitempty"`
	AllocationBasis    string   `json:"allocation_basis,omitempty"`
	SourceType         string   `json:"source_type,omitempty"`
	SourceID           string   `json:"source_id,omitempty"`
	SourceRef          string   `json:"source_ref,omitempty"`
	DebitAccount       string   `json:"debit_account,omitempty"`
	DebitName          string   `json:"debit_name,omitempty"`
	CreditAccount      string   `json:"credit_account,omitempty"`
	CreditName         string   `json:"credit_name,omitempty"`
	SourceAmountCHF    float64  `json:"source_amount_chf,omitempty"`
	Historical         bool     `json:"historical"`
	ImportBatchID      string   `json:"import_batch_id,omitempty"`
	AffectsLiveBalance bool     `json:"affects_live_balance"`
	Notes              string   `json:"notes,omitempty"`
	CreatedAt          string   `json:"created_at,omitempty"`
	UpdatedAt          string   `json:"updated_at,omitempty"`
}

type costStatePayload struct {
	Entries []costEntryPayload `json:"entries"`
}

type backupTableExport struct {
	TableName string           `json:"table_name"`
	Items     []map[string]any `json:"items"`
}

type backupExportPayload struct {
	Maintenance             maintenanceState               `json:"maintenance"`
	SchemaVersion           string                         `json:"schema_version"`
	GeneratedAt             string                         `json:"generated_at"`
	Tables                  map[string]backupTableExport   `json:"tables"`
	Trips                   []tripRecord                   `json:"trips"`
	Fuel                    []fuelRecord                   `json:"fuel"`
	Bookings                []bookingRecord                `json:"bookings"`
	Work                    workStatePayload               `json:"work"`
	Costs                   costStatePayload               `json:"costs"`
	AccountingEntries       []costEntryPayload             `json:"accounting_entries"`
	AccountingSettings      accountingSettingsPayload      `json:"accounting_settings"`
	AccountingMonthlyCloses []monthlyClosePayload          `json:"accounting_monthly_closes"`
	HistoricalImportBatches []historicalImportBatchPayload `json:"historical_import_batches"`
}

type handler struct {
	diesel           dieselPriceCache
	tableName        string
	bookingTableName string
	workTableName    string
	costTableName    string
	corsOrigin       string
	db               *dynamodb.Client
	telegram         telegramNotifier
}

func main() {
	ctx := context.Background()
	cfg, err := config.LoadDefaultConfig(ctx)
	if err != nil {
		panic(fmt.Errorf("load aws config: %w", err))
	}

	tableName := os.Getenv("TABLE_NAME")
	if tableName == "" {
		panic("TABLE_NAME is required")
	}
	bookingTableName := os.Getenv("BOOKING_TABLE_NAME")
	if bookingTableName == "" {
		panic("BOOKING_TABLE_NAME is required")
	}
	workTableName := os.Getenv("WORK_TABLE_NAME")
	if workTableName == "" {
		panic("WORK_TABLE_NAME is required")
	}
	costTableName := os.Getenv("COST_TABLE_NAME")
	if costTableName == "" {
		panic("COST_TABLE_NAME is required")
	}

	corsOrigin := os.Getenv("CORS_ALLOW_ORIGIN")
	if corsOrigin == "" {
		corsOrigin = "*"
	}

	h := &handler{
		tableName:        tableName,
		bookingTableName: bookingTableName,
		workTableName:    workTableName,
		costTableName:    costTableName,
		corsOrigin:       corsOrigin,
		db:               dynamodb.NewFromConfig(cfg),
		telegram:         newTelegramNotifier(os.Getenv("TELEGRAM_BOT_TOKEN"), os.Getenv("TELEGRAM_CHAT_ID")),
	}

	lambda.Start(h.handle)
}

func normalizeRoutePath(request events.APIGatewayV2HTTPRequest) string {
	path := strings.TrimSpace(request.RawPath)
	if path == "" {
		path = strings.TrimSpace(request.RequestContext.HTTP.Path)
	}
	if path == "" {
		return "/"
	}

	if len(path) > 1 {
		path = strings.TrimRight(path, "/")
		if path == "" {
			path = "/"
		}
	}

	stage := strings.Trim(strings.TrimSpace(request.RequestContext.Stage), "/")
	if stage != "" {
		prefix := "/" + stage
		if path == prefix {
			return "/"
		}
		if strings.HasPrefix(path, prefix+"/") {
			path = strings.TrimPrefix(path, prefix)
		}
	}

	return path
}

func (h *handler) handle(ctx context.Context, request events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	method := request.RequestContext.HTTP.Method
	path := normalizeRoutePath(request)

	if method == http.MethodOptions {
		return h.respond(http.StatusNoContent, nil), nil
	}

	switch method {
	case http.MethodPost:
		if path == "/trip" {
			return h.handleCreateTrip(ctx, request)
		}
		if path == "/fuel" {
			return h.handleCreateFuel(ctx, request)
		}
		if path == "/bookings" {
			return h.handleCreateBooking(ctx, request)
		}
		if path == "/costs" {
			return h.handleCreateCost(ctx, request)
		}
		if path == "/accounting/import/historical" {
			return h.handleImportHistoricalAccounting(ctx, request)
		}
		if path == "/accounting/monthly-closes" {
			return h.handleCreateMonthlyClose(ctx, request)
		}
	case http.MethodGet:
		if path == "/maintenance" {
			return h.handleGetMaintenance(ctx)
		}
		if path == "/trips" {
			return h.handleListTrips(ctx)
		}
		if path == "/intake/context" {
			return h.handleGetIntakeContext(ctx)
		}
		if path == "/trip/open" {
			return h.handleGetOpenTrip(ctx)
		}
		if path == "/fuel" {
			return h.handleListFuel(ctx)
		}
		if path == "/bookings" {
			return h.handleListBookings(ctx, request)
		}
		if path == "/bookings/diesel-price" {
			return h.handleDieselPrice(ctx)
		}
		if path == "/work" {
			return h.handleGetWork(ctx)
		}
		if path == "/costs" {
			return h.handleGetCosts(ctx)
		}
		if path == "/accounting/settings" {
			return h.handleGetAccountingSettings(ctx)
		}
		if path == "/accounting/preview" {
			return h.handleGetAccountingPreview(ctx, request)
		}
		if path == "/accounting/monthly-closes" {
			return h.handleListMonthlyCloses(ctx)
		}
		if path == "/backup/export" {
			return h.handleExportBackup(ctx)
		}
		if strings.HasPrefix(path, "/bookings/") {
			return h.handleGetBooking(ctx, strings.TrimPrefix(path, "/bookings/"))
		}
	case http.MethodPut:
		if path == "/maintenance" {
			return h.handlePutMaintenance(ctx, request)
		}
		if strings.HasPrefix(path, "/trip/") {
			return h.handleUpdateTrip(ctx, request, strings.TrimPrefix(path, "/trip/"))
		}
		if strings.HasPrefix(path, "/fuel/") {
			return h.handleUpdateFuel(ctx, request, strings.TrimPrefix(path, "/fuel/"))
		}
		if strings.HasPrefix(path, "/bookings/") {
			return h.handleUpdateBooking(ctx, request, strings.TrimPrefix(path, "/bookings/"))
		}
		if path == "/work" {
			return h.handlePutWork(ctx, request)
		}
		if path == "/costs" {
			return h.handlePutCosts(ctx, request)
		}
		if path == "/accounting/settings" {
			return h.handlePutAccountingSettings(ctx, request)
		}
		if strings.HasPrefix(path, "/costs/") {
			return h.handleUpdateCost(ctx, request, strings.TrimPrefix(path, "/costs/"))
		}
	case http.MethodDelete:
		if strings.HasPrefix(path, "/trip/") {
			return h.handleDeleteTrip(ctx, strings.TrimPrefix(path, "/trip/"))
		}
		if strings.HasPrefix(path, "/bookings/") {
			return h.handleDeleteBooking(ctx, strings.TrimPrefix(path, "/bookings/"))
		}
		if strings.HasPrefix(path, "/costs/") {
			return h.handleDeleteCost(ctx, strings.TrimPrefix(path, "/costs/"))
		}
	default:
		return h.respondError(http.StatusMethodNotAllowed, "method not allowed"), nil
	}

	return h.respondError(http.StatusNotFound, "route not found"), nil
}

func (h *handler) listTrips(ctx context.Context) ([]tripRecord, error) {
	events, err := h.listEvents(ctx)
	if err != nil {
		return nil, err
	}

	trips := make([]tripRecord, 0, len(events))
	for _, event := range events {
		trip, ok := event.asTrip()
		if !ok {
			continue
		}
		trips = append(trips, trip)
	}

	return trips, nil
}

func (h *handler) listFuel(ctx context.Context) ([]fuelRecord, error) {
	events, err := h.listEvents(ctx)
	if err != nil {
		return nil, err
	}

	fuel := make([]fuelRecord, 0, len(events))
	for _, event := range events {
		record, ok := event.asFuel()
		if !ok {
			continue
		}
		fuel = append(fuel, record)
	}

	return fuel, nil
}

func (h *handler) listEvents(ctx context.Context) ([]eventRecord, error) {
	items, err := h.scanAllItems(ctx, h.tableName)
	if err != nil {
		return nil, err
	}

	records := make([]eventRecord, 0, len(items))
	for _, item := range items {
		record, parseErr := parseEventRecord(item)
		if parseErr != nil {
			log.Printf("skipping malformed item: %v", parseErr)
			continue
		}
		records = append(records, record)
	}

	return records, nil
}

func (h *handler) handleCreateTrip(ctx context.Context, request events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	var payload tripRequest
	if err := json.Unmarshal([]byte(request.Body), &payload); err != nil {
		return h.respondError(http.StatusBadRequest, "invalid json payload"), nil
	}

	if err := validateTripCreatePayload(payload); err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}

	now, err := resolveEventTimestamp(payload.Date, time.Now())
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}
	openTrip, err := h.getLatestOpenTrip(ctx)
	if err != nil {
		log.Printf("fetch open trip failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate trip"), nil
	}
	if err := h.ensureTripRecordsOpen(ctx, tripRecord{Timestamp: now.Format(time.RFC3339)}); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("create trip closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate trip"), nil
	}

	if payload.StartKM != nil && payload.EndKM == nil {
		if openTrip != nil {
			return h.respondError(http.StatusBadRequest, "an open trip already exists; submit an end_km to close it first"), nil
		}
		itemID := uuid.NewString()
		item := map[string]types.AttributeValue{
			"id":             &types.AttributeValueMemberS{Value: itemID},
			"timestamp":      &types.AttributeValueMemberS{Value: now.Format(time.RFC3339)},
			"user_name":      &types.AttributeValueMemberS{Value: payload.UserName},
			"start_km":       &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", *payload.StartKM)},
			"event_type":     &types.AttributeValueMemberS{Value: "trip_manual_open"},
			"ledger_comment": &types.AttributeValueMemberS{Value: "Trip start logged. Add end odometer later to close."},
		}
		putRentalPayment(item, payload)
		if _, err := h.db.PutItem(ctx, &dynamodb.PutItemInput{TableName: &h.tableName, Item: item}); err != nil {
			log.Printf("put open trip failed: %v", err)
			return h.respondError(http.StatusInternalServerError, "failed to store trip"), nil
		}
		h.telegram.notify(ctx, tripMessage("gestartet", tripRecord{Timestamp: now.Format(time.RFC3339), UserName: payload.UserName, StartKM: *payload.StartKM, RentalNote: payload.RentalNote}))
		return h.respond(http.StatusOK, map[string]any{
			"id":            itemID,
			"event_type":    "trip_manual_open",
			"timestamp":     now.Format(time.RFC3339),
			"confirmation":  "Trip start logged. Add end odometer when you finish driving.",
			"is_open":       true,
			"start_km":      *payload.StartKM,
			"user_name":     payload.UserName,
			"trip_cost_chf": 0.0,
			"delta_km":      0.0,
		}), nil
	}

	startKM := 0.0
	userName := payload.UserName
	if payload.StartKM != nil {
		startKM = *payload.StartKM
	}
	if payload.StartKM == nil && payload.EndKM != nil {
		if openTrip == nil {
			return h.respondError(http.StatusBadRequest, "no open trip found; submit start_km first"), nil
		}
		if payload.RentalNote == "" && isRental(openTrip.UserName) && isRental(userName) {
			payload.RentalNote = openTrip.RentalNote
		}
		startKM = openTrip.StartKM
		if strings.TrimSpace(userName) == "" {
			userName = openTrip.UserName
		}
		if err := h.ensureTripRecordsOpen(ctx, *openTrip); err != nil {
			if errors.Is(err, errAccountingPeriodClosed) {
				return h.respondError(http.StatusConflict, err.Error()), nil
			}
			log.Printf("close trip closed-period check failed: %v", err)
			return h.respondError(http.StatusInternalServerError, "failed to validate trip"), nil
		}
		if _, err := h.db.DeleteItem(ctx, &dynamodb.DeleteItemInput{
			TableName: &h.tableName,
			Key: map[string]types.AttributeValue{
				"id": &types.AttributeValueMemberS{Value: openTrip.ID},
			},
		}); err != nil {
			log.Printf("delete open trip failed: %v", err)
			return h.respondError(http.StatusInternalServerError, "failed to store trip"), nil
		}
	}

	endKM := *payload.EndKM
	if endKM <= startKM {
		return h.respondError(http.StatusBadRequest, "end_km must be greater than start_km"), nil
	}

	deltaKM := endKM - startKM
	tripCost := deltaKM * 0.50
	itemID := uuid.NewString()
	item := map[string]types.AttributeValue{
		"id":             &types.AttributeValueMemberS{Value: itemID},
		"timestamp":      &types.AttributeValueMemberS{Value: now.Format(time.RFC3339)},
		"user_name":      &types.AttributeValueMemberS{Value: userName},
		"start_km":       &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", startKM)},
		"end_km":         &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", endKM)},
		"delta_km":       &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", deltaKM)},
		"trip_cost_chf":  &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", tripCost)},
		"event_type":     &types.AttributeValueMemberS{Value: "trip_manual"},
		"ledger_comment": &types.AttributeValueMemberS{Value: "Append-only MVP entry. Corrections are new events."},
	}
	putRentalPayment(item, payload)
	if _, err := h.db.PutItem(ctx, &dynamodb.PutItemInput{TableName: &h.tableName, Item: item}); err != nil {
		log.Printf("put item failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to store trip"), nil
	}

	response := tripResponse{
		ID:           itemID,
		DeltaKM:      deltaKM,
		TripCostCHF:  tripCost,
		EventType:    "trip_manual",
		LoggedAtUTC:  now.Format(time.RFC3339),
		Confirmation: "Trip logged. Thanks for keeping the habit simple.",
	}

	h.telegram.notify(ctx, tripMessage("erfasst", tripRecord{Timestamp: now.Format(time.RFC3339), UserName: userName, StartKM: startKM, EndKM: endKM, RentalNote: payload.RentalNote}))
	return h.respond(http.StatusOK, response), nil
}

func (h *handler) handleGetOpenTrip(ctx context.Context) (events.APIGatewayV2HTTPResponse, error) {
	openTrip, err := h.getLatestOpenTrip(ctx)
	if err != nil {
		log.Printf("scan failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to fetch open trip"), nil
	}
	if openTrip == nil {
		return h.respond(http.StatusOK, map[string]any{"item": nil}), nil
	}
	return h.respond(http.StatusOK, map[string]any{
		"item": openTripResponse{
			ID:        openTrip.ID,
			Timestamp: openTrip.Timestamp,
			UserName:  openTrip.UserName,
			StartKM:   openTrip.StartKM,
		},
	}), nil
}

func fuelEventType(payload fuelRequest) string {
	if payload.Estimated {
		return "fuel_estimated"
	}
	if payload.Missed {
		return "fuel_missed"
	}
	if payload.Partial {
		return "fuel_partial"
	}
	return "fuel_manual"
}

func fuelLedgerComment(payload fuelRequest) string {
	if payload.Estimated {
		return "Diesel spent over a period; liters estimated from entered CHF and CHF/L. Excluded from measured efficiency."
	}
	if payload.Missed {
		return "Missed diesel fill marker. Unknown liters/cost are omitted so efficiency reports can skip the affected interval."
	}
	if payload.Partial {
		return "Recorded partial diesel fill. Liters and cost are retained and carried into the next full-to-full efficiency interval."
	}
	return "Append-only MVP entry. Corrections are new events."
}

func addFuelNoteAttribute(item map[string]types.AttributeValue, note string) {
	trimmed := strings.TrimSpace(note)
	if trimmed != "" {
		item["note"] = &types.AttributeValueMemberS{Value: trimmed}
	}
}

func addFuelOdometerAttribute(item map[string]types.AttributeValue, odometerKM *float64) {
	if odometerKM != nil {
		item["odometer_km"] = &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", *odometerKM)}
	}
}

func addFuelEstimateAttributes(item map[string]types.AttributeValue, payload fuelRequest) {
	if !payload.Estimated {
		return
	}
	item["period_start"] = &types.AttributeValueMemberS{Value: payload.PeriodStart}
	item["period_end"] = &types.AttributeValueMemberS{Value: payload.PeriodEnd}
	item["distance_km"] = &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", payload.DistanceKM)}
	item["price_chf_per_liter"] = &types.AttributeValueMemberN{Value: fmt.Sprintf("%.4f", payload.PriceCHFPerLiter)}
	item["liters_per_100km"] = &types.AttributeValueMemberN{Value: fmt.Sprintf("%.4f", payload.LitersPer100KM)}
}

func (h *handler) handleCreateFuel(ctx context.Context, request events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	var payload fuelRequest
	if err := json.Unmarshal([]byte(request.Body), &payload); err != nil {
		return h.respondError(http.StatusBadRequest, "invalid json payload"), nil
	}

	if err := validateFuel(payload); err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}

	now, err := resolveEventTimestamp(payload.Date, time.Now())
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}
	itemID := uuid.NewString()
	eventType := fuelEventType(payload)
	item := map[string]types.AttributeValue{
		"id":             &types.AttributeValueMemberS{Value: itemID},
		"timestamp":      &types.AttributeValueMemberS{Value: now.Format(time.RFC3339)},
		"user_name":      &types.AttributeValueMemberS{Value: strings.TrimSpace(payload.UserName)},
		"event_type":     &types.AttributeValueMemberS{Value: eventType},
		"ledger_comment": &types.AttributeValueMemberS{Value: fuelLedgerComment(payload)},
	}
	if !payload.Missed {
		item["liters"] = &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", payload.Liters)}
		item["fuel_cost_chf"] = &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", payload.FuelCostCHF)}
	}
	addFuelOdometerAttribute(item, payload.OdometerKM)
	addFuelNoteAttribute(item, payload.Note)
	addFuelEstimateAttributes(item, payload)

	_, err = h.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: &h.tableName,
		Item:      item,
	})
	if err != nil {
		log.Printf("put fuel item failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to store fuel event"), nil
	}

	h.telegram.notify(ctx, fuelMessage("erfasst", now.Format(time.RFC3339), payload))
	return h.respond(http.StatusOK, map[string]any{
		"id":            itemID,
		"timestamp":     now.Format(time.RFC3339),
		"event_type":    eventType,
		"fuel_cost_chf": payload.FuelCostCHF,
		"confirmation":  "Fuel event logged.",
	}), nil
}

func (h *handler) handleGetIntakeContext(ctx context.Context) (events.APIGatewayV2HTTPResponse, error) {
	events, err := h.listEvents(ctx)
	if err != nil {
		log.Printf("scan failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to fetch intake context"), nil
	}

	openTrip, err := h.getLatestOpenTrip(ctx)
	if err != nil {
		log.Printf("scan open trip failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to fetch intake context"), nil
	}

	contextByPerson, suggestedStartKM := buildIntakeContext(events, openTrip)
	people := make([]personContext, 0, len(contextByPerson))
	for _, person := range contextByPerson {
		people = append(people, person)
	}
	sort.Slice(people, func(i, j int) bool {
		return strings.ToLower(people[i].Name) < strings.ToLower(people[j].Name)
	})

	return h.respond(http.StatusOK, map[string]any{
		"people":             people,
		"open_trip":          openTrip,
		"suggested_start_km": suggestedStartKM,
	}), nil
}

func (h *handler) handleListTrips(ctx context.Context) (events.APIGatewayV2HTTPResponse, error) {
	trips, err := h.listTrips(ctx)
	if err != nil {
		log.Printf("scan failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to fetch trips"), nil
	}

	sort.Slice(trips, func(i, j int) bool {
		if trips[i].EndKM == trips[j].EndKM {
			return trips[i].Timestamp > trips[j].Timestamp
		}
		return trips[i].EndKM > trips[j].EndKM
	})

	return h.respond(http.StatusOK, map[string]any{
		"items": trips,
	}), nil
}

func (h *handler) handleListFuel(ctx context.Context) (events.APIGatewayV2HTTPResponse, error) {
	records, err := h.listFuel(ctx)
	if err != nil {
		log.Printf("scan failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to fetch fuel events"), nil
	}

	sort.Slice(records, func(i, j int) bool { return records[i].Timestamp > records[j].Timestamp })

	return h.respond(http.StatusOK, map[string]any{
		"items": records,
	}), nil
}

func (h *handler) handleUpdateTrip(ctx context.Context, request events.APIGatewayV2HTTPRequest, id string) (events.APIGatewayV2HTTPResponse, error) {
	var payload tripRequest
	if err := json.Unmarshal([]byte(request.Body), &payload); err != nil {
		return h.respondError(http.StatusBadRequest, "invalid json payload"), nil
	}

	if err := validateTripUpdatePayload(payload); err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}

	trips, err := h.listTrips(ctx)
	if err != nil {
		log.Printf("scan failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate trip"), nil
	}
	existing, ok := findTripByID(trips, id)
	if !ok {
		return h.respondError(http.StatusNotFound, "trip not found"), nil
	}
	if err := validateTripUpdate(*payload.StartKM, *payload.EndKM, trips, id); err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}

	referenceTime := time.Now()
	if parsedExistingTime, parseErr := time.Parse(time.RFC3339, existing.Timestamp); parseErr == nil {
		referenceTime = parsedExistingTime
	}
	now, err := resolveEventTimestamp(payload.Date, referenceTime)
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}
	if err := h.ensureTripRecordsOpen(ctx, existing, tripRecord{Timestamp: now.Format(time.RFC3339)}); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("update trip closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate trip"), nil
	}
	deltaKM := *payload.EndKM - *payload.StartKM
	tripCost := deltaKM * 0.50

	item := map[string]types.AttributeValue{
		"id":             &types.AttributeValueMemberS{Value: id},
		"timestamp":      &types.AttributeValueMemberS{Value: now.Format(time.RFC3339)},
		"user_name":      &types.AttributeValueMemberS{Value: payload.UserName},
		"start_km":       &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", *payload.StartKM)},
		"end_km":         &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", *payload.EndKM)},
		"delta_km":       &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", deltaKM)},
		"trip_cost_chf":  &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", tripCost)},
		"event_type":     &types.AttributeValueMemberS{Value: "trip_manual_updated"},
		"ledger_comment": &types.AttributeValueMemberS{Value: "Entry updated to resolve odometer mistakes."},
	}

	putRentalPayment(item, payload)
	_, err = h.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: &h.tableName,
		Item:      item,
	})
	if err != nil {
		log.Printf("update item failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to update trip"), nil
	}

	h.telegram.notify(ctx, tripMessage("geändert", tripRecord{Timestamp: now.Format(time.RFC3339), UserName: payload.UserName, StartKM: *payload.StartKM, EndKM: *payload.EndKM, RentalNote: payload.RentalNote}))
	return h.respond(http.StatusOK, map[string]any{
		"id":            id,
		"delta_km":      deltaKM,
		"trip_cost_chf": tripCost,
		"timestamp":     now.Format(time.RFC3339),
	}), nil
}

func (h *handler) handleDeleteTrip(ctx context.Context, id string) (events.APIGatewayV2HTTPResponse, error) {
	trimmedID := strings.TrimSpace(id)
	if trimmedID == "" {
		return h.respondError(http.StatusBadRequest, "trip id is required"), nil
	}
	trips, err := h.listTrips(ctx)
	if err != nil {
		log.Printf("scan trips before delete failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to delete trip"), nil
	}
	existing, ok := findTripByID(trips, trimmedID)
	if !ok {
		return h.respondError(http.StatusNotFound, "trip not found"), nil
	}
	if err := h.ensureTripRecordsOpen(ctx, existing); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("delete trip closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate trip"), nil
	}
	_, err = h.db.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: &h.tableName,
		Key: map[string]types.AttributeValue{
			"id": &types.AttributeValueMemberS{Value: trimmedID},
		},
		ConditionExpression: awsString("attribute_exists(id)"),
	})
	if err != nil {
		log.Printf("delete item failed: %v", err)
		var conditionalErr *types.ConditionalCheckFailedException
		if errors.As(err, &conditionalErr) {
			return h.respondError(http.StatusNotFound, "trip not found"), nil
		}
		return h.respondError(http.StatusInternalServerError, "failed to delete trip"), nil
	}

	h.telegram.notify(ctx, tripMessage("gelöscht", existing))
	return h.respond(http.StatusOK, map[string]string{"status": "deleted"}), nil
}

func (h *handler) handleUpdateFuel(ctx context.Context, request events.APIGatewayV2HTTPRequest, id string) (events.APIGatewayV2HTTPResponse, error) {
	if strings.TrimSpace(id) == "" {
		return h.respondError(http.StatusBadRequest, "fuel id is required"), nil
	}

	var payload fuelRequest
	if err := json.Unmarshal([]byte(request.Body), &payload); err != nil {
		return h.respondError(http.StatusBadRequest, "invalid json payload"), nil
	}

	if err := validateFuel(payload); err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}

	fuelEntries, err := h.listFuel(ctx)
	if err != nil {
		log.Printf("scan fuel before update failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to update fuel event"), nil
	}
	existing, ok := findFuelByID(fuelEntries, id)
	if !ok {
		return h.respondError(http.StatusNotFound, "fuel entry not found"), nil
	}
	referenceTime := time.Now()
	if parsedExistingTime, parseErr := time.Parse(time.RFC3339, existing.Timestamp); parseErr == nil {
		referenceTime = parsedExistingTime
	}
	now, err := resolveEventTimestamp(payload.Date, referenceTime)
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}
	eventType := fuelEventType(payload)
	if payload.Partial {
		eventType = "fuel_partial_updated"
	} else if payload.Estimated {
		eventType = "fuel_estimated_updated"
	} else if !payload.Missed {
		eventType = "fuel_manual_updated"
	}
	item := map[string]types.AttributeValue{
		"id":             &types.AttributeValueMemberS{Value: id},
		"timestamp":      &types.AttributeValueMemberS{Value: now.Format(time.RFC3339)},
		"user_name":      &types.AttributeValueMemberS{Value: strings.TrimSpace(payload.UserName)},
		"event_type":     &types.AttributeValueMemberS{Value: eventType},
		"ledger_comment": &types.AttributeValueMemberS{Value: "Fuel entry updated to resolve data mistakes."},
	}
	if !payload.Missed {
		item["liters"] = &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", payload.Liters)}
		item["fuel_cost_chf"] = &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", payload.FuelCostCHF)}
	}
	addFuelOdometerAttribute(item, payload.OdometerKM)
	addFuelNoteAttribute(item, payload.Note)
	addFuelEstimateAttributes(item, payload)

	_, err = h.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: &h.tableName,
		Item:      item,
	})
	if err != nil {
		log.Printf("update fuel item failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to update fuel event"), nil
	}

	h.telegram.notify(ctx, fuelMessage("geändert", now.Format(time.RFC3339), payload))
	return h.respond(http.StatusOK, map[string]any{
		"id":            id,
		"timestamp":     now.Format(time.RFC3339),
		"event_type":    eventType,
		"fuel_cost_chf": payload.FuelCostCHF,
		"confirmation":  "Fuel event updated.",
	}), nil
}

func (h *handler) listBookings(ctx context.Context) ([]bookingRecord, error) {
	items, err := h.scanAllItems(ctx, h.bookingTableName)
	if err != nil {
		return nil, err
	}

	bookings := make([]bookingRecord, 0, len(items))
	for _, item := range items {
		booking, parseErr := parseBookingRecord(item)
		if parseErr != nil {
			log.Printf("skipping malformed booking item: %v", parseErr)
			continue
		}
		bookings = append(bookings, booking)
	}
	return bookings, nil
}

func (h *handler) handleCreateBooking(ctx context.Context, request events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	var payload bookingRequest
	if err := json.Unmarshal([]byte(request.Body), &payload); err != nil {
		return h.respondError(http.StatusBadRequest, "invalid json payload"), nil
	}

	normalized, err := normalizeAndValidateBooking(payload)
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}
	if err := h.ensureBookingRecordsOpen(ctx, normalized); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("create booking closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate booking"), nil
	}

	bookings, err := h.listBookings(ctx)
	if err != nil {
		log.Printf("scan bookings failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate booking overlap"), nil
	}
	if err := validateBookingOverlap(normalized, bookings, ""); err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}

	now := time.Now().UTC().Format(time.RFC3339)
	id := uuid.NewString()

	item := bookingItemFromRecord(id, normalized, now, "")
	_, err = h.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: &h.bookingTableName,
		Item:      item,
	})
	if err != nil {
		log.Printf("put booking item failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to store booking"), nil
	}

	created := normalized
	created.ID = id
	created.CreatedAt = now
	created.UpdatedAt = now
	h.telegram.notify(ctx, bookingMessage("erfasst", created))
	return h.respond(http.StatusOK, created), nil
}

func (h *handler) handleListBookings(ctx context.Context, request events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	bookings, err := h.listBookings(ctx)
	if err != nil {
		log.Printf("scan bookings failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to fetch bookings"), nil
	}

	fromDate, err := parseOptionalDate(request.QueryStringParameters["from"])
	if err != nil {
		return h.respondError(http.StatusBadRequest, "invalid from date; expected YYYY-MM-DD"), nil
	}
	toDate, err := parseOptionalDate(request.QueryStringParameters["to"])
	if err != nil {
		return h.respondError(http.StatusBadRequest, "invalid to date; expected YYYY-MM-DD"), nil
	}
	if fromDate != nil && toDate != nil && !fromDate.Before(*toDate) {
		return h.respondError(http.StatusBadRequest, "from must be before to"), nil
	}

	filtered := make([]bookingRecord, 0, len(bookings))
	for _, booking := range bookings {
		if bookingOverlapsRange(booking, fromDate, toDate) {
			filtered = append(filtered, booking)
		}
	}

	sort.Slice(filtered, func(i, j int) bool {
		if filtered[i].StartDate == filtered[j].StartDate {
			return filtered[i].ID < filtered[j].ID
		}
		return filtered[i].StartDate < filtered[j].StartDate
	})

	visibility := strings.TrimSpace(request.QueryStringParameters["visibility"])
	if visibility == "availability" || visibility == "public" {
		availability := make([]bookingAvailabilityRecord, 0, len(filtered))
		for _, booking := range filtered {
			availability = append(availability, bookingAvailabilityFromRecord(booking))
		}
		return h.respond(http.StatusOK, map[string]any{"items": availability, "visibility": "availability"}), nil
	}

	return h.respond(http.StatusOK, map[string]any{"items": filtered, "visibility": "owner"}), nil
}

func (h *handler) handleGetBooking(ctx context.Context, id string) (events.APIGatewayV2HTTPResponse, error) {
	booking, err := h.getBookingByID(ctx, id)
	if err != nil {
		if errors.Is(err, errBookingNotFound) {
			return h.respondError(http.StatusNotFound, "booking not found"), nil
		}
		log.Printf("get booking failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to fetch booking"), nil
	}
	return h.respond(http.StatusOK, booking), nil
}

func (h *handler) handleUpdateBooking(ctx context.Context, request events.APIGatewayV2HTTPRequest, id string) (events.APIGatewayV2HTTPResponse, error) {
	if strings.TrimSpace(id) == "" {
		return h.respondError(http.StatusBadRequest, "booking id is required"), nil
	}

	existing, err := h.getBookingByID(ctx, id)
	if err != nil {
		if errors.Is(err, errBookingNotFound) {
			return h.respondError(http.StatusNotFound, "booking not found"), nil
		}
		log.Printf("get booking failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to update booking"), nil
	}

	var payload bookingRequest
	if err := json.Unmarshal([]byte(request.Body), &payload); err != nil {
		return h.respondError(http.StatusBadRequest, "invalid json payload"), nil
	}
	if payload.PricingPolicy == "" && payload.NightlyRate == nil {
		payload.PricingPolicy = existing.PricingPolicy
		if existing.PricingPolicy != "seasonal_v1" {
			rate := existing.NightlyRate
			payload.NightlyRate = &rate
		}
	}

	normalized, err := normalizeAndValidateBooking(payload)
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}
	if err := h.ensureBookingRecordsOpen(ctx, existing, normalized); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("update booking closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate booking"), nil
	}

	bookings, err := h.listBookings(ctx)
	if err != nil {
		log.Printf("scan bookings failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate booking overlap"), nil
	}
	if err := validateBookingOverlap(normalized, bookings, id); err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}

	updatedAt := time.Now().UTC().Format(time.RFC3339)
	normalized.ID = id
	normalized.CreatedAt = existing.CreatedAt
	normalized.UpdatedAt = updatedAt

	item := bookingItemFromRecord(id, normalized, updatedAt, existing.CreatedAt)
	_, err = h.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: &h.bookingTableName,
		Item:      item,
	})
	if err != nil {
		log.Printf("update booking failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to update booking"), nil
	}

	h.telegram.notify(ctx, bookingMessage("geändert", normalized))
	return h.respond(http.StatusOK, normalized), nil
}

func (h *handler) handleDeleteBooking(ctx context.Context, id string) (events.APIGatewayV2HTTPResponse, error) {
	trimmedID := strings.TrimSpace(id)
	if trimmedID == "" {
		return h.respondError(http.StatusBadRequest, "booking id is required"), nil
	}
	existing, err := h.getBookingByID(ctx, trimmedID)
	if err != nil {
		if errors.Is(err, errBookingNotFound) {
			return h.respondError(http.StatusNotFound, "booking not found"), nil
		}
		log.Printf("get booking before delete failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to delete booking"), nil
	}
	if err := h.ensureBookingRecordsOpen(ctx, existing); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("delete booking closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate booking"), nil
	}
	_, err = h.db.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: &h.bookingTableName,
		Key: map[string]types.AttributeValue{
			"id": &types.AttributeValueMemberS{Value: trimmedID},
		},
		ConditionExpression: awsString("attribute_exists(id)"),
	})
	if err != nil {
		log.Printf("delete booking failed: %v", err)
		var conditionalErr *types.ConditionalCheckFailedException
		if errors.As(err, &conditionalErr) {
			return h.respondError(http.StatusNotFound, "booking not found"), nil
		}
		return h.respondError(http.StatusInternalServerError, "failed to delete booking"), nil
	}
	h.telegram.notify(ctx, bookingMessage("gelöscht", existing))
	return h.respond(http.StatusOK, map[string]string{"status": "deleted"}), nil
}

func (h *handler) handleGetWork(ctx context.Context) (events.APIGatewayV2HTTPResponse, error) {
	state, err := h.getWorkState(ctx)
	if err != nil {
		log.Printf("get work state failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to fetch work state"), nil
	}
	return h.respond(http.StatusOK, state), nil
}

func (h *handler) getWorkState(ctx context.Context) (workStatePayload, error) {
	result, err := h.db.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: &h.workTableName,
		Key: map[string]types.AttributeValue{
			"id": &types.AttributeValueMemberS{Value: "work-state"},
		},
	})
	if err != nil {
		return workStatePayload{}, err
	}
	if len(result.Item) == 0 {
		return workStatePayload{Entries: []workEntryPayload{}}, nil
	}

	payloadAttr, ok := result.Item["payload"].(*types.AttributeValueMemberS)
	if !ok {
		return workStatePayload{}, errors.New("stored work payload is invalid")
	}

	var state workStatePayload
	if err := json.Unmarshal([]byte(payloadAttr.Value), &state); err != nil {
		return workStatePayload{}, errors.New("stored work payload is invalid json")
	}
	if state.Entries == nil {
		state.Entries = []workEntryPayload{}
	}
	return state, nil
}

func (h *handler) handlePutWork(ctx context.Context, request events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	normalized, err := normalizeAndValidateWorkPayload([]byte(request.Body))
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}

	var state workStatePayload
	if err := json.Unmarshal(normalized, &state); err != nil {
		log.Printf("normalized work payload unmarshal failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to read normalized work state"), nil
	}
	if err := h.ensureBulkWorkReplacementOpen(ctx, state.Entries); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("work bulk closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate work state"), nil
	}

	item := map[string]types.AttributeValue{
		"id":         &types.AttributeValueMemberS{Value: "work-state"},
		"payload":    &types.AttributeValueMemberS{Value: string(normalized)},
		"updated_at": &types.AttributeValueMemberS{Value: time.Now().UTC().Format(time.RFC3339)},
	}
	_, err = h.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: &h.workTableName,
		Item:      item,
	})
	if err != nil {
		log.Printf("put work state failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to store work state"), nil
	}

	return h.respond(http.StatusOK, state), nil
}

func (h *handler) handleGetCosts(ctx context.Context) (events.APIGatewayV2HTTPResponse, error) {
	entries, err := h.listCostEntries(ctx)
	if err != nil {
		log.Printf("list cost entries failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to fetch cost state"), nil
	}
	return h.respond(http.StatusOK, costStatePayload{Entries: entries}), nil
}

func (h *handler) handleExportBackup(ctx context.Context) (events.APIGatewayV2HTTPResponse, error) {
	trips, err := h.listTrips(ctx)
	if err != nil {
		log.Printf("backup export list trips failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to export backup"), nil
	}
	fuel, err := h.listFuel(ctx)
	if err != nil {
		log.Printf("backup export list fuel failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to export backup"), nil
	}
	bookings, err := h.listAllBookings(ctx)
	if err != nil {
		log.Printf("backup export list bookings failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to export backup"), nil
	}
	workState, err := h.getWorkState(ctx)
	if err != nil {
		log.Printf("backup export get work failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to export backup"), nil
	}
	costEntries, err := h.listCostEntries(ctx)
	if err != nil {
		log.Printf("backup export list costs failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to export backup"), nil
	}
	accountingSettings, err := h.getAccountingSettings(ctx)
	if err != nil {
		log.Printf("backup export get accounting settings failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to export backup"), nil
	}
	monthlyCloses, err := h.listMonthlyCloses(ctx)
	if err != nil {
		log.Printf("backup export list monthly closes failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to export backup"), nil
	}
	importBatches, err := h.listHistoricalImportBatches(ctx)
	if err != nil {
		log.Printf("backup export list historical import batches failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to export backup"), nil
	}

	sort.Slice(bookings, func(i, j int) bool {
		if bookings[i].StartDate == bookings[j].StartDate {
			return bookings[i].ID < bookings[j].ID
		}
		return bookings[i].StartDate < bookings[j].StartDate
	})

	tables, err := h.exportAllTables(ctx)
	if err != nil {
		log.Printf("backup export all tables failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to export backup"), nil
	}

	maintenance, err := h.getMaintenanceState(ctx)
	if err != nil {
		return h.respondError(http.StatusInternalServerError, "failed to export maintenance"), nil
	}
	return h.respond(http.StatusOK, backupExportPayload{
		Maintenance:             maintenance,
		SchemaVersion:           "2026-06-05",
		GeneratedAt:             time.Now().UTC().Format(time.RFC3339),
		Tables:                  tables,
		Trips:                   trips,
		Fuel:                    fuel,
		Bookings:                bookings,
		Work:                    workState,
		Costs:                   costStatePayload{Entries: costEntries},
		AccountingEntries:       sortedAccountingEntries(costEntries),
		AccountingSettings:      accountingSettings,
		AccountingMonthlyCloses: monthlyCloses,
		HistoricalImportBatches: importBatches,
	}), nil
}

func sortedAccountingEntries(entries []costEntryPayload) []costEntryPayload {
	sorted := append([]costEntryPayload(nil), entries...)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].Period != sorted[j].Period {
			return sorted[i].Period < sorted[j].Period
		}
		if sorted[i].Date != sorted[j].Date {
			return sorted[i].Date < sorted[j].Date
		}
		return sorted[i].ID < sorted[j].ID
	})
	return sorted
}

func (h *handler) exportAllTables(ctx context.Context) (map[string]backupTableExport, error) {
	tableNames := map[string]string{
		"ledger_events": h.tableName,
		"bookings":      h.bookingTableName,
		"work":          h.workTableName,
	}
	if h.costTableName != "" && h.costTableName != h.workTableName {
		tableNames["costs"] = h.costTableName
	}

	exports := make(map[string]backupTableExport, len(tableNames))
	for label, tableName := range tableNames {
		items, err := h.scanAllItems(ctx, tableName)
		if err != nil {
			return nil, err
		}
		exports[label] = backupTableExport{
			TableName: tableName,
			Items:     dynamoItemsToMaps(items),
		}
	}

	return exports, nil
}

func (h *handler) scanAllItems(ctx context.Context, tableName string) ([]map[string]types.AttributeValue, error) {
	if strings.TrimSpace(tableName) == "" {
		return nil, errors.New("table name is required")
	}

	items := []map[string]types.AttributeValue{}
	input := &dynamodb.ScanInput{TableName: awsString(tableName)}

	for {
		result, err := h.db.Scan(ctx, input)
		if err != nil {
			return nil, err
		}
		items = append(items, result.Items...)
		if len(result.LastEvaluatedKey) == 0 {
			break
		}
		input.ExclusiveStartKey = result.LastEvaluatedKey
	}

	return items, nil
}

func dynamoItemsToMaps(items []map[string]types.AttributeValue) []map[string]any {
	exported := make([]map[string]any, 0, len(items))
	for _, item := range items {
		exportedItem := make(map[string]any, len(item))
		for key, value := range item {
			exportedItem[key] = dynamoValueToAny(value)
		}
		exported = append(exported, exportedItem)
	}
	return exported
}

func dynamoValueToAny(value types.AttributeValue) any {
	switch typed := value.(type) {
	case *types.AttributeValueMemberS:
		return typed.Value
	case *types.AttributeValueMemberN:
		parsed, err := strconv.ParseFloat(typed.Value, 64)
		if err != nil {
			return typed.Value
		}
		return parsed
	case *types.AttributeValueMemberBOOL:
		return typed.Value
	case *types.AttributeValueMemberNULL:
		return nil
	case *types.AttributeValueMemberSS:
		return typed.Value
	case *types.AttributeValueMemberNS:
		values := make([]any, 0, len(typed.Value))
		for _, raw := range typed.Value {
			parsed, err := strconv.ParseFloat(raw, 64)
			if err != nil {
				values = append(values, raw)
				continue
			}
			values = append(values, parsed)
		}
		return values
	case *types.AttributeValueMemberBS:
		values := make([]string, 0, len(typed.Value))
		for _, raw := range typed.Value {
			values = append(values, base64.StdEncoding.EncodeToString(raw))
		}
		return values
	case *types.AttributeValueMemberB:
		return base64.StdEncoding.EncodeToString(typed.Value)
	case *types.AttributeValueMemberL:
		values := make([]any, 0, len(typed.Value))
		for _, item := range typed.Value {
			values = append(values, dynamoValueToAny(item))
		}
		return values
	case *types.AttributeValueMemberM:
		values := make(map[string]any, len(typed.Value))
		for key, item := range typed.Value {
			values[key] = dynamoValueToAny(item)
		}
		return values
	default:
		return fmt.Sprintf("%v", value)
	}
}

func (h *handler) handlePutCosts(ctx context.Context, request events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	normalized, err := normalizeAndValidateCostPayload([]byte(request.Body))
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}

	var state costStatePayload
	if err := json.Unmarshal(normalized, &state); err != nil {
		log.Printf("normalized cost payload unmarshal failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to read normalized cost state"), nil
	}

	if err := h.ensureBulkCostReplacementOpen(ctx, state.Entries); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("cost bulk closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate cost state"), nil
	}

	if err := h.replaceCostEntries(ctx, state.Entries); err != nil {
		log.Printf("replace cost entries failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to store cost state"), nil
	}
	return h.respond(http.StatusOK, state), nil
}

func (h *handler) listAllBookings(ctx context.Context) ([]bookingRecord, error) {
	items, err := h.scanAllItems(ctx, h.bookingTableName)
	if err != nil {
		return nil, err
	}

	bookings := make([]bookingRecord, 0, len(items))
	for _, item := range items {
		record, parseErr := parseBookingRecord(item)
		if parseErr != nil {
			log.Printf("backup export skipping malformed booking item: %v", parseErr)
			continue
		}
		bookings = append(bookings, record)
	}

	return bookings, nil
}

func (h *handler) handleCreateCost(ctx context.Context, request events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	entry, err := normalizeSingleCostEntry([]byte(request.Body))
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}
	if err := h.ensureCostEntriesOpen(ctx, entry); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("create cost closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate cost entry"), nil
	}
	if err := h.putCostEntry(ctx, entry, false); err != nil {
		log.Printf("create cost entry failed: %v", err)
		var conditionalErr *types.ConditionalCheckFailedException
		if errors.As(err, &conditionalErr) {
			return h.respondError(http.StatusConflict, "cost entry already exists"), nil
		}
		return h.respondError(http.StatusInternalServerError, "failed to store cost entry"), nil
	}
	h.telegram.notify(ctx, costMessage("erfasst", entry))
	return h.respond(http.StatusOK, entry), nil
}

func (h *handler) handleUpdateCost(ctx context.Context, request events.APIGatewayV2HTTPRequest, id string) (events.APIGatewayV2HTTPResponse, error) {
	entry, err := normalizeSingleCostEntry([]byte(request.Body))
	if err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}
	if strings.TrimSpace(id) == "" {
		return h.respondError(http.StatusBadRequest, "cost id is required"), nil
	}
	if entry.ID != strings.TrimSpace(id) {
		return h.respondError(http.StatusBadRequest, "cost id in path must match payload id"), nil
	}
	existing, err := h.getCostEntryByID(ctx, id)
	if err != nil {
		if errors.Is(err, errCostEntryNotFound) {
			return h.respondError(http.StatusNotFound, "cost entry not found"), nil
		}
		log.Printf("get cost entry before update failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to update cost entry"), nil
	}
	if err := h.ensureCostEntriesOpen(ctx, existing, entry); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("update cost closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate cost entry"), nil
	}
	if err := h.putCostEntry(ctx, entry, true); err != nil {
		log.Printf("update cost entry failed: %v", err)
		var conditionalErr *types.ConditionalCheckFailedException
		if errors.As(err, &conditionalErr) {
			return h.respondError(http.StatusNotFound, "cost entry not found"), nil
		}
		return h.respondError(http.StatusInternalServerError, "failed to update cost entry"), nil
	}
	h.telegram.notify(ctx, costMessage("geändert", entry))
	return h.respond(http.StatusOK, entry), nil
}

func (h *handler) handleDeleteCost(ctx context.Context, id string) (events.APIGatewayV2HTTPResponse, error) {
	trimmedID := strings.TrimSpace(id)
	if trimmedID == "" {
		return h.respondError(http.StatusBadRequest, "cost id is required"), nil
	}
	existing, err := h.getCostEntryByID(ctx, trimmedID)
	if err != nil {
		if errors.Is(err, errCostEntryNotFound) {
			return h.respondError(http.StatusNotFound, "cost entry not found"), nil
		}
		log.Printf("get cost entry before delete failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to delete cost entry"), nil
	}
	if err := h.ensureCostEntriesOpen(ctx, existing); err != nil {
		if errors.Is(err, errAccountingPeriodClosed) {
			return h.respondError(http.StatusConflict, err.Error()), nil
		}
		log.Printf("delete cost closed-period check failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to validate cost entry"), nil
	}
	if _, err := h.db.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: &h.costTableName,
		Key: map[string]types.AttributeValue{
			"id": &types.AttributeValueMemberS{Value: costEntryKey(trimmedID)},
		},
		ConditionExpression: awsString("attribute_exists(id)"),
	}); err != nil {
		log.Printf("delete cost entry failed: %v", err)
		var conditionalErr *types.ConditionalCheckFailedException
		if errors.As(err, &conditionalErr) {
			return h.respondError(http.StatusNotFound, "cost entry not found"), nil
		}
		return h.respondError(http.StatusInternalServerError, "failed to delete cost entry"), nil
	}
	h.telegram.notify(ctx, costMessage("gelöscht", existing))
	return h.respond(http.StatusOK, map[string]string{"id": trimmedID}), nil
}

func parseTripRecord(item map[string]types.AttributeValue) (tripRecord, error) {
	record, err := parseEventRecord(item)
	if err != nil {
		return tripRecord{}, err
	}
	trip, ok := record.asTrip()
	if !ok {
		return tripRecord{}, errors.New("record is not a trip event")
	}
	return trip, nil
}

func parseEventRecord(item map[string]types.AttributeValue) (eventRecord, error) {
	getStringRequired := func(key string) (string, error) {
		value, ok := item[key].(*types.AttributeValueMemberS)
		if !ok {
			return "", fmt.Errorf("%s missing or not string", key)
		}
		return value.Value, nil
	}

	getNumberOptional := func(key string) (*float64, error) {
		value, ok := item[key]
		if !ok {
			return nil, nil
		}
		number, ok := value.(*types.AttributeValueMemberN)
		if !ok {
			return nil, fmt.Errorf("%s present but not number", key)
		}
		parsed, err := strconv.ParseFloat(number.Value, 64)
		if err != nil {
			return nil, fmt.Errorf("parse %s: %w", key, err)
		}
		return &parsed, nil
	}

	getStringOptional := func(key string) string {
		value, ok := item[key].(*types.AttributeValueMemberS)
		if !ok {
			return ""
		}
		return value.Value
	}

	id, err := getStringRequired("id")
	if err != nil {
		return eventRecord{}, err
	}
	timestamp, err := getStringRequired("timestamp")
	if err != nil {
		return eventRecord{}, err
	}
	userName, err := getStringRequired("user_name")
	if err != nil {
		return eventRecord{}, err
	}
	eventType, err := getStringRequired("event_type")
	if err != nil {
		return eventRecord{}, err
	}

	startKM, err := getNumberOptional("start_km")
	if err != nil {
		return eventRecord{}, err
	}
	endKM, err := getNumberOptional("end_km")
	if err != nil {
		return eventRecord{}, err
	}
	deltaKM, err := getNumberOptional("delta_km")
	if err != nil {
		return eventRecord{}, err
	}
	tripCost, err := getNumberOptional("trip_cost_chf")
	if err != nil {
		return eventRecord{}, err
	}
	odometerKM, err := getNumberOptional("odometer_km")
	if err != nil {
		return eventRecord{}, err
	}
	liters, err := getNumberOptional("liters")
	if err != nil {
		return eventRecord{}, err
	}
	fuelCost, err := getNumberOptional("fuel_cost_chf")
	if err != nil {
		return eventRecord{}, err
	}
	distanceKM, err := getNumberOptional("distance_km")
	if err != nil {
		return eventRecord{}, err
	}
	priceCHFPerLiter, err := getNumberOptional("price_chf_per_liter")
	if err != nil {
		return eventRecord{}, err
	}
	litersPer100KM, err := getNumberOptional("liters_per_100km")
	if err != nil {
		return eventRecord{}, err
	}
	rentalAmount, err := getNumberOptional("rental_amount_chf")
	if err != nil {
		return eventRecord{}, err
	}
	note := getStringOptional("note")

	return eventRecord{
		ID:               id,
		Timestamp:        timestamp,
		UserName:         userName,
		StartKM:          startKM,
		EndKM:            endKM,
		DeltaKM:          deltaKM,
		TripCostCHF:      tripCost,
		RentalNote:       getStringOptional("rental_note"),
		RentalAmountCHF:  rentalAmount,
		RentalReceivedBy: getStringOptional("rental_received_by"),
		OdometerKM:       odometerKM,
		Liters:           liters,
		FuelCostCHF:      fuelCost,
		PeriodStart:      getStringOptional("period_start"),
		PeriodEnd:        getStringOptional("period_end"),
		DistanceKM:       distanceKM,
		PriceCHFPerLiter: priceCHFPerLiter,
		LitersPer100KM:   litersPer100KM,
		Note:             note,
		EventType:        eventType,
	}, nil
}

var errBookingNotFound = errors.New("booking not found")
var errCostEntryNotFound = errors.New("cost entry not found")

func parseBookingRecord(item map[string]types.AttributeValue) (bookingRecord, error) {
	getStringRequired := func(key string) (string, error) {
		value, ok := item[key].(*types.AttributeValueMemberS)
		if !ok {
			return "", fmt.Errorf("%s missing or not string", key)
		}
		return value.Value, nil
	}
	getStringOptional := func(key string) string {
		value, ok := item[key].(*types.AttributeValueMemberS)
		if !ok {
			return ""
		}
		return value.Value
	}
	getNumberRequired := func(key string) (float64, error) {
		value, ok := item[key].(*types.AttributeValueMemberN)
		if !ok {
			return 0, fmt.Errorf("%s missing or not number", key)
		}
		parsed, err := strconv.ParseFloat(value.Value, 64)
		if err != nil {
			return 0, fmt.Errorf("parse %s: %w", key, err)
		}
		return parsed, nil
	}
	getBoolOptional := func(key string, fallback bool) bool {
		value, ok := item[key].(*types.AttributeValueMemberBOOL)
		if !ok {
			return fallback
		}
		return value.Value
	}

	id, err := getStringRequired("id")
	if err != nil {
		return bookingRecord{}, err
	}
	startDate, err := getStringRequired("start_date")
	if err != nil {
		return bookingRecord{}, err
	}
	endDate, err := getStringRequired("end_date")
	if err != nil {
		return bookingRecord{}, err
	}
	status, err := getStringRequired("status")
	if err != nil {
		return bookingRecord{}, err
	}
	createdAt, err := getStringRequired("created_at")
	if err != nil {
		return bookingRecord{}, err
	}
	updatedAt, err := getStringRequired("updated_at")
	if err != nil {
		return bookingRecord{}, err
	}
	dayKM, err := getNumberRequired("day_km")
	if err != nil {
		return bookingRecord{}, err
	}
	includedKMPerDay := 0.0 // Existing bookings retain their original all-km pricing.
	if raw, ok := item["included_km_per_day"]; ok {
		value, ok := raw.(*types.AttributeValueMemberN)
		if !ok {
			return bookingRecord{}, errors.New("included_km_per_day present but not number")
		}
		includedKMPerDay, err = strconv.ParseFloat(value.Value, 64)
		if err != nil {
			return bookingRecord{}, fmt.Errorf("parse included_km_per_day: %w", err)
		}
	}
	nightlyRate, err := getNumberRequired("nightly_rate")
	if err != nil {
		return bookingRecord{}, err
	}
	cleaningFee, err := getNumberRequired("cleaning_fee")
	if err != nil {
		return bookingRecord{}, err
	}
	kmRate, err := getNumberRequired("km_rate")
	if err != nil {
		return bookingRecord{}, err
	}
	estimateTotal, err := getNumberRequired("estimate_total")
	if err != nil {
		return bookingRecord{}, err
	}
	nightsRaw, err := getNumberRequired("nights")
	if err != nil {
		return bookingRecord{}, err
	}

	paymentStatus := getStringOptional("payment_status")
	if paymentStatus == "" {
		paymentStatus = "unpaid"
	}
	pricingPolicy := getStringOptional("pricing_policy")
	if pricingPolicy == "" {
		pricingPolicy = "fixed"
	}

	return bookingRecord{
		ID:                  id,
		StartDate:           startDate,
		EndDate:             endDate,
		StartTime:           getStringOptional("start_time"),
		EndTime:             getStringOptional("end_time"),
		KMPending:           getBoolOptional("km_pending", false),
		Status:              status,
		GuestName:           getStringOptional("guest_name"),
		Notes:               getStringOptional("notes"),
		DayKM:               dayKM,
		IncludedKMPerDay:    includedKMPerDay,
		NightlyRate:         nightlyRate,
		PricingPolicy:       pricingPolicy,
		CleaningFee:         cleaningFee,
		CleaningFeeIncluded: getBoolOptional("cleaning_fee_included", cleaningFee > 0),
		KMRate:              kmRate,
		EstimateTotal:       estimateTotal,
		Nights:              int(nightsRaw),
		PaymentStatus:       paymentStatus,
		PaidBy:              getStringOptional("paid_by"),
		PaidTo:              getStringOptional("paid_to"),
		CreatedAt:           createdAt,
		UpdatedAt:           updatedAt,
	}, nil
}

func (h *handler) getBookingByID(ctx context.Context, id string) (bookingRecord, error) {
	result, err := h.db.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: &h.bookingTableName,
		Key: map[string]types.AttributeValue{
			"id": &types.AttributeValueMemberS{Value: id},
		},
	})
	if err != nil {
		return bookingRecord{}, err
	}
	if len(result.Item) == 0 {
		return bookingRecord{}, errBookingNotFound
	}
	return parseBookingRecord(result.Item)
}

const dayPricingPolicy = "day_v1"

func validBookingTime(value string) bool {
	_, err := time.Parse("15:04", value)
	return len(value) == 5 && err == nil
}

func normalizeAndValidateBooking(payload bookingRequest) (bookingRecord, error) {
	startDate, err := parseDate(payload.StartDate)
	if err != nil {
		return bookingRecord{}, errors.New("start_date must be in YYYY-MM-DD format")
	}
	endDate, err := parseDate(payload.EndDate)
	if err != nil {
		return bookingRecord{}, errors.New("end_date must be in YYYY-MM-DD format")
	}
	pricingPolicy := strings.TrimSpace(payload.PricingPolicy)
	if pricingPolicy == dayPricingPolicy {
		if !startDate.Equal(endDate) || !validBookingTime(payload.StartTime) || !validBookingTime(payload.EndTime) || payload.StartTime >= payload.EndTime {
			return bookingRecord{}, errors.New("day rentals require a single date and increasing start_time and end_time in HH:MM format")
		}
	} else if payload.StartTime != "" || payload.EndTime != "" {
		return bookingRecord{}, errors.New("start_time and end_time are only valid for day rentals")
	} else if !startDate.Before(endDate) {
		return bookingRecord{}, errors.New("end_date must be greater than start_date")
	}

	status := strings.TrimSpace(payload.Status)
	if status == "" {
		status = "booked"
	}
	if status != "booked" && status != "blocked" && status != "open_override" {
		return bookingRecord{}, errors.New("status must be booked, blocked, or open_override")
	}

	dayKM := valueOrDefault(payload.DayKM, 0)
	includedKMPerDay := valueOrDefault(payload.IncludedKMPerDay, 200)
	if pricingPolicy == "" {
		if payload.NightlyRate == nil {
			pricingPolicy = "seasonal_v1"
		} else {
			pricingPolicy = "fixed"
		}
	}
	if pricingPolicy != "seasonal_v1" && pricingPolicy != "fixed" && pricingPolicy != dayPricingPolicy {
		return bookingRecord{}, errors.New("pricing_policy must be seasonal_v1, fixed, or day_v1")
	}
	nightlyRate := valueOrDefault(payload.NightlyRate, 100)
	cleaningFeeIncluded := true
	if payload.CleaningFeeIncluded != nil {
		cleaningFeeIncluded = *payload.CleaningFeeIncluded
	}
	cleaningFee := 100.0
	if !cleaningFeeIncluded {
		cleaningFee = 0
	}
	if payload.CleaningFee != nil {
		cleaningFee = *payload.CleaningFee
		if payload.CleaningFeeIncluded == nil {
			cleaningFeeIncluded = cleaningFee > 0
		}
	}
	kmRate := valueOrDefault(payload.KMRate, 0.50)
	if pricingPolicy == dayPricingPolicy {
		if status != "booked" {
			return bookingRecord{}, errors.New("day rentals must have booked status")
		}
		nightlyRate, cleaningFee, includedKMPerDay, kmRate = 0, 0, 0, 0.50
		cleaningFeeIncluded = false
	}

	if dayKM < 0 || includedKMPerDay < 0 || nightlyRate < 0 || cleaningFee < 0 || kmRate < 0 {
		return bookingRecord{}, errors.New("day_km, included_km_per_day, nightly_rate, cleaning_fee, and km_rate must be non-negative")
	}

	paymentStatus := strings.TrimSpace(payload.PaymentStatus)
	if paymentStatus == "" {
		paymentStatus = "unpaid"
	}
	if paymentStatus != "unpaid" && paymentStatus != "partial" && paymentStatus != "paid" {
		return bookingRecord{}, errors.New("payment_status must be unpaid, partial, or paid")
	}
	paidBy := safeString(payload.PaidBy)
	paidTo := safeString(payload.PaidTo)
	if paymentStatus == "unpaid" {
		paidBy = ""
		paidTo = ""
	}

	nights := int(endDate.Sub(startDate).Hours() / 24)
	if pricingPolicy == "seasonal_v1" {
		nightlyRate = calculateSeasonalNightlyCost(startDate, endDate) / float64(nights)
	}
	var estimate float64
	if pricingPolicy == dayPricingPolicy {
		estimate = roundMoney(10 + dayKM*kmRate)
	} else {
		estimate = calculateBookingEstimate(nights, nightlyRate, cleaningFee, dayKM, kmRate, includedKMPerDay)
	}

	return bookingRecord{
		StartDate:           startDate.Format("2006-01-02"),
		EndDate:             endDate.Format("2006-01-02"),
		StartTime:           payload.StartTime,
		EndTime:             payload.EndTime,
		KMPending:           payload.DayKM == nil && kmRate > 0 && status == "booked",
		Status:              status,
		GuestName:           safeString(payload.GuestName),
		Notes:               safeString(payload.Notes),
		DayKM:               dayKM,
		IncludedKMPerDay:    includedKMPerDay,
		NightlyRate:         nightlyRate,
		PricingPolicy:       pricingPolicy,
		CleaningFee:         cleaningFee,
		CleaningFeeIncluded: cleaningFeeIncluded,
		KMRate:              kmRate,
		EstimateTotal:       estimate,
		Nights:              nights,
		PaymentStatus:       paymentStatus,
		PaidBy:              paidBy,
		PaidTo:              paidTo,
	}, nil
}

func calculateSeasonalNightlyCost(startDate, endDate time.Time) float64 {
	total := 0.0
	for date := startDate; date.Before(endDate); date = date.AddDate(0, 0, 1) {
		if date.Month() >= time.November || date.Month() <= time.March {
			total += 75
		} else {
			total += 100
		}
	}
	return total
}

func calculateBookingEstimate(nights int, nightlyRate, cleaningFee, dayKM, kmRate, includedKMPerDay float64) float64 {
	extraKM := math.Max(0, dayKM-float64(nights)*includedKMPerDay)
	total := (float64(nights) * nightlyRate) + cleaningFee + (extraKM * kmRate)
	return roundMoney(total)
}

func validateBookingOverlap(candidate bookingRecord, bookings []bookingRecord, currentID string) error {
	if candidate.Status != "booked" && candidate.Status != "blocked" {
		return nil
	}
	start := bookingBoundary(candidate.StartDate, candidate.StartTime)
	end := bookingBoundary(candidate.EndDate, candidate.EndTime)
	for _, booking := range bookings {
		if (currentID != "" && booking.ID == currentID) || (booking.Status != "booked" && booking.Status != "blocked") {
			continue
		}
		if rangesOverlap(start, end, bookingBoundary(booking.StartDate, booking.StartTime), bookingBoundary(booking.EndDate, booking.EndTime)) {
			return errors.New("This time is already booked or blocked.")
		}
	}
	return nil
}

// ISO dates and local HH:MM sort chronologically. Date-only bookings end at
// the start of the return date, preserving the existing exclusive checkout.
func bookingBoundary(date, clock string) string {
	if clock == "" {
		clock = "00:00"
	}
	return date + "T" + clock
}

func rangesOverlap(startA, endA, startB, endB string) bool {
	return startA < endB && startB < endA
}

func bookingAvailabilityFromRecord(booking bookingRecord) bookingAvailabilityRecord {
	return bookingAvailabilityRecord{
		ID:        booking.ID,
		StartDate: booking.StartDate,
		EndDate:   booking.EndDate,
		StartTime: booking.StartTime,
		EndTime:   booking.EndTime,
		Status:    booking.Status,
	}
}

func bookingOverlapsRange(booking bookingRecord, fromDate, toDate *time.Time) bool {
	if fromDate == nil && toDate == nil {
		return true
	}

	start, err := parseDate(booking.StartDate)
	if err != nil {
		return false
	}
	end, err := parseDate(booking.EndDate)
	if err != nil {
		return false
	}

	rangeStart := time.Time{}
	rangeEnd := time.Date(9999, 12, 31, 0, 0, 0, 0, time.UTC)
	if fromDate != nil {
		rangeStart = *fromDate
	}
	if toDate != nil {
		rangeEnd = *toDate
	}

	if booking.StartTime != "" {
		return !start.Before(rangeStart) && start.Before(rangeEnd)
	}
	return start.Before(rangeEnd) && rangeStart.Before(end)
}

func parseOptionalDate(value string) (*time.Time, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return nil, nil
	}
	parsed, err := parseDate(trimmed)
	if err != nil {
		return nil, err
	}
	return &parsed, nil
}

func parseDate(value string) (time.Time, error) {
	return time.Parse("2006-01-02", strings.TrimSpace(value))
}

func bookingItemFromRecord(id string, booking bookingRecord, updatedAt, existingCreatedAt string) map[string]types.AttributeValue {
	createdAt := existingCreatedAt
	if createdAt == "" {
		createdAt = updatedAt
	}

	item := map[string]types.AttributeValue{
		"id":                    &types.AttributeValueMemberS{Value: id},
		"start_date":            &types.AttributeValueMemberS{Value: booking.StartDate},
		"end_date":              &types.AttributeValueMemberS{Value: booking.EndDate},
		"status":                &types.AttributeValueMemberS{Value: booking.Status},
		"day_km":                &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", booking.DayKM)},
		"included_km_per_day":   &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", booking.IncludedKMPerDay)},
		"nightly_rate":          &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", booking.NightlyRate)},
		"pricing_policy":        &types.AttributeValueMemberS{Value: booking.PricingPolicy},
		"cleaning_fee":          &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", booking.CleaningFee)},
		"cleaning_fee_included": &types.AttributeValueMemberBOOL{Value: booking.CleaningFeeIncluded},
		"km_rate":               &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", booking.KMRate)},
		"estimate_total":        &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", booking.EstimateTotal)},
		"nights":                &types.AttributeValueMemberN{Value: strconv.Itoa(booking.Nights)},
		"payment_status":        &types.AttributeValueMemberS{Value: booking.PaymentStatus},
		"month_key":             &types.AttributeValueMemberS{Value: booking.StartDate[:7]},
		"created_at":            &types.AttributeValueMemberS{Value: createdAt},
		"updated_at":            &types.AttributeValueMemberS{Value: updatedAt},
	}
	if booking.StartTime != "" {
		item["start_time"] = &types.AttributeValueMemberS{Value: booking.StartTime}
		item["end_time"] = &types.AttributeValueMemberS{Value: booking.EndTime}
	}
	if booking.KMPending {
		item["km_pending"] = &types.AttributeValueMemberBOOL{Value: true}
	}
	if strings.TrimSpace(booking.GuestName) != "" {
		item["guest_name"] = &types.AttributeValueMemberS{Value: strings.TrimSpace(booking.GuestName)}
	}
	if strings.TrimSpace(booking.Notes) != "" {
		item["notes"] = &types.AttributeValueMemberS{Value: strings.TrimSpace(booking.Notes)}
	}
	if strings.TrimSpace(booking.PaidBy) != "" {
		item["paid_by"] = &types.AttributeValueMemberS{Value: strings.TrimSpace(booking.PaidBy)}
	}
	if strings.TrimSpace(booking.PaidTo) != "" {
		item["paid_to"] = &types.AttributeValueMemberS{Value: strings.TrimSpace(booking.PaidTo)}
	}
	return item
}

func valueOrDefault(value *float64, fallback float64) float64 {
	if value == nil {
		return fallback
	}
	return *value
}

func safeString(value *string) string {
	if value == nil {
		return ""
	}
	return strings.TrimSpace(*value)
}

func normalizeAndValidateWorkPayload(raw []byte) ([]byte, error) {
	if len(strings.TrimSpace(string(raw))) == 0 {
		raw = []byte(`{}`)
	}

	var payload map[string]json.RawMessage
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, errors.New("invalid json payload")
	}

	entriesRaw, exists := payload["entries"]
	if !exists || len(entriesRaw) == 0 {
		return json.Marshal(workStatePayload{Entries: []workEntryPayload{}})
	}

	var entries []workEntryPayload
	if err := json.Unmarshal(entriesRaw, &entries); err != nil {
		return nil, errors.New("entries must be an array")
	}

	normalized := workStatePayload{Entries: make([]workEntryPayload, 0, len(entries))}
	for index, entry := range entries {
		entry.ID = strings.TrimSpace(entry.ID)
		entry.Person = strings.TrimSpace(entry.Person)
		entry.Month = strings.TrimSpace(entry.Month)
		entry.WorkNotes = strings.TrimSpace(entry.WorkNotes)
		entry.CreatedAt = strings.TrimSpace(entry.CreatedAt)
		entry.UpdatedAt = strings.TrimSpace(entry.UpdatedAt)

		if entry.ID == "" {
			return nil, fmt.Errorf("entries[%d].id is required", index)
		}
		if entry.Person == "" {
			return nil, fmt.Errorf("entries[%d].person is required", index)
		}
		if _, err := time.Parse("2006-01", entry.Month); err != nil {
			return nil, fmt.Errorf("entries[%d].month must be YYYY-MM", index)
		}
		if entry.Days < 0 {
			return nil, fmt.Errorf("entries[%d].days must be 0 or greater", index)
		}
		if entry.Days*2 != float64(int(entry.Days*2)) {
			return nil, fmt.Errorf("entries[%d].days must use half-day increments", index)
		}
		normalized.Entries = append(normalized.Entries, entry)
	}

	return json.Marshal(normalized)
}

func normalizeAndValidateCostPayload(raw []byte) ([]byte, error) {
	if len(strings.TrimSpace(string(raw))) == 0 {
		raw = []byte(`{}`)
	}

	var payload map[string]json.RawMessage
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, errors.New("invalid json payload")
	}

	entriesRaw, exists := payload["entries"]
	if !exists || len(entriesRaw) == 0 {
		return json.Marshal(costStatePayload{Entries: []costEntryPayload{}})
	}

	var entries []costEntryPayload
	if err := json.Unmarshal(entriesRaw, &entries); err != nil {
		return nil, errors.New("entries must be an array")
	}

	now := time.Now().UTC().Format(time.RFC3339)
	normalized := make([]costEntryPayload, 0, len(entries))
	for _, entry := range entries {
		entry.ID = strings.TrimSpace(entry.ID)
		entry.Date = strings.TrimSpace(entry.Date)
		entry.Type = strings.TrimSpace(strings.ToLower(entry.Type))
		entry.Description = strings.TrimSpace(entry.Description)
		entry.Category = strings.TrimSpace(entry.Category)
		entry.PaidBy = strings.TrimSpace(entry.PaidBy)
		entry.FromPerson = strings.TrimSpace(entry.FromPerson)
		entry.ToPerson = strings.TrimSpace(entry.ToPerson)
		entry.SchemaVersion = strings.TrimSpace(entry.SchemaVersion)
		entry.Period = strings.TrimSpace(entry.Period)
		entry.Bucket = strings.TrimSpace(entry.Bucket)
		entry.FundingAccount = strings.TrimSpace(entry.FundingAccount)
		entry.AllocationBasis = strings.TrimSpace(entry.AllocationBasis)
		entry.SourceType = strings.TrimSpace(entry.SourceType)
		entry.SourceID = strings.TrimSpace(entry.SourceID)
		entry.ImportBatchID = strings.TrimSpace(entry.ImportBatchID)
		entry.Notes = strings.TrimSpace(entry.Notes)
		if entry.ID == "" || entry.Date == "" || entry.Description == "" || entry.Category == "" {
			return nil, errors.New("each entry requires id, date, description, and category")
		}
		if _, err := parseDate(entry.Date); err != nil {
			return nil, fmt.Errorf("invalid date for entry %s; expected YYYY-MM-DD", entry.ID)
		}
		if entry.AmountCHF <= 0 {
			return nil, fmt.Errorf("amount_chf must be greater than 0 for entry %s", entry.ID)
		}
		switch entry.Type {
		case "expense", "income":
			if entry.PaidBy == "" {
				return nil, fmt.Errorf("paid_by is required for %s entry %s", entry.Type, entry.ID)
			}
			participants := make([]string, 0, len(entry.Participants))
			for _, participant := range entry.Participants {
				trimmed := strings.TrimSpace(participant)
				if trimmed != "" {
					participants = append(participants, trimmed)
				}
			}
			if len(participants) == 0 {
				return nil, fmt.Errorf("participants are required for %s entry %s", entry.Type, entry.ID)
			}
			entry.Participants = participants
		case "transfer":
			if entry.FromPerson == "" || entry.ToPerson == "" {
				return nil, fmt.Errorf("from_person and to_person are required for transfer entry %s", entry.ID)
			}
			if entry.FromPerson == entry.ToPerson {
				return nil, fmt.Errorf("from_person and to_person must differ for transfer entry %s", entry.ID)
			}
			entry.Participants = nil
			entry.PaidBy = ""
		default:
			return nil, fmt.Errorf("type must be expense, income, or transfer for entry %s", entry.ID)
		}
		normalizeCostAccountingFields(&entry)
		if err := validateCostAccountingFields(entry); err != nil {
			return nil, err
		}
		if entry.CreatedAt == "" {
			entry.CreatedAt = now
		}
		entry.UpdatedAt = now
		normalized = append(normalized, entry)
	}

	return json.Marshal(costStatePayload{Entries: normalized})
}

func normalizeSingleCostEntry(raw []byte) (costEntryPayload, error) {
	var entry costEntryPayload
	if err := json.Unmarshal(raw, &entry); err != nil {
		return costEntryPayload{}, errors.New("invalid json payload")
	}
	wrapped, err := json.Marshal(costStatePayload{Entries: []costEntryPayload{entry}})
	if err != nil {
		return costEntryPayload{}, errors.New("invalid json payload")
	}
	normalized, err := normalizeAndValidateCostPayload(wrapped)
	if err != nil {
		return costEntryPayload{}, err
	}
	var state costStatePayload
	if err := json.Unmarshal(normalized, &state); err != nil {
		return costEntryPayload{}, errors.New("invalid json payload")
	}
	if len(state.Entries) != 1 {
		return costEntryPayload{}, errors.New("payload must contain exactly one entry")
	}
	return state.Entries[0], nil
}

func costEntryKey(id string) string {
	return "cost-entry#" + strings.TrimSpace(id)
}

func parseCostEntryItem(item map[string]types.AttributeValue) (costEntryPayload, bool) {
	keyAttr, ok := item["id"].(*types.AttributeValueMemberS)
	if !ok {
		return costEntryPayload{}, false
	}
	if !strings.HasPrefix(keyAttr.Value, "cost-entry#") {
		return costEntryPayload{}, false
	}
	payloadAttr, ok := item["payload"].(*types.AttributeValueMemberS)
	if !ok {
		return costEntryPayload{}, false
	}
	var entry costEntryPayload
	if err := json.Unmarshal([]byte(payloadAttr.Value), &entry); err != nil {
		return costEntryPayload{}, false
	}
	if strings.TrimSpace(entry.ID) == "" {
		entry.ID = strings.TrimPrefix(keyAttr.Value, "cost-entry#")
	}
	normalizeCostAccountingFields(&entry)
	return entry, true
}

func (h *handler) getCostEntryByID(ctx context.Context, id string) (costEntryPayload, error) {
	result, err := h.db.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: &h.costTableName,
		Key: map[string]types.AttributeValue{
			"id": &types.AttributeValueMemberS{Value: costEntryKey(id)},
		},
	})
	if err != nil {
		return costEntryPayload{}, err
	}
	if len(result.Item) == 0 {
		return costEntryPayload{}, errCostEntryNotFound
	}
	entry, ok := parseCostEntryItem(result.Item)
	if !ok {
		return costEntryPayload{}, errors.New("stored cost entry is invalid")
	}
	return entry, nil
}

func (h *handler) ensureCostEntriesOpen(ctx context.Context, entries ...costEntryPayload) error {
	closes, err := h.listMonthlyCloses(ctx)
	if err != nil {
		return err
	}
	closedPeriods := closedAccountingPeriods(closes)
	for _, entry := range entries {
		if period, closed := closedPeriodForCostEntry(entry, closedPeriods); closed {
			return fmt.Errorf("%w: %s", errAccountingPeriodClosed, period)
		}
	}
	return nil
}

func (h *handler) ensureTripRecordsOpen(ctx context.Context, trips ...tripRecord) error {
	closes, err := h.listMonthlyCloses(ctx)
	if err != nil {
		return err
	}
	closedPeriods := closedAccountingPeriods(closes)
	for _, trip := range trips {
		if period, closed := closedPeriodForTrip(trip, closedPeriods); closed {
			return fmt.Errorf("%w: %s", errAccountingPeriodClosed, period)
		}
	}
	return nil
}

func (h *handler) ensureBookingRecordsOpen(ctx context.Context, bookings ...bookingRecord) error {
	closes, err := h.listMonthlyCloses(ctx)
	if err != nil {
		return err
	}
	closedPeriods := closedAccountingPeriods(closes)
	for _, booking := range bookings {
		if period, closed := closedPeriodForBooking(booking, closedPeriods); closed {
			return fmt.Errorf("%w: %s", errAccountingPeriodClosed, period)
		}
	}
	return nil
}

func (h *handler) ensureBulkWorkReplacementOpen(ctx context.Context, entries []workEntryPayload) error {
	closes, err := h.listMonthlyCloses(ctx)
	if err != nil {
		return err
	}
	closedPeriods := closedAccountingPeriods(closes)
	if len(closedPeriods) == 0 {
		return nil
	}

	existingState, err := h.getWorkState(ctx)
	if err != nil {
		return err
	}
	existingByID := make(map[string]workEntryPayload, len(existingState.Entries))
	for _, entry := range existingState.Entries {
		existingByID[entry.ID] = entry
	}
	nextIDs := make(map[string]struct{}, len(entries))
	for _, entry := range entries {
		nextIDs[entry.ID] = struct{}{}
		if period, closed := closedPeriodForWorkEntry(entry, closedPeriods); closed {
			existing, exists := existingByID[entry.ID]
			if !exists || !sameClosedWorkEntry(existing, entry) {
				return fmt.Errorf("%w: %s", errAccountingPeriodClosed, period)
			}
		}
	}
	for _, entry := range existingState.Entries {
		if _, kept := nextIDs[entry.ID]; kept {
			continue
		}
		if period, closed := closedPeriodForWorkEntry(entry, closedPeriods); closed {
			return fmt.Errorf("%w: %s", errAccountingPeriodClosed, period)
		}
	}
	return nil
}

func (h *handler) ensureBulkCostReplacementOpen(ctx context.Context, entries []costEntryPayload) error {
	closes, err := h.listMonthlyCloses(ctx)
	if err != nil {
		return err
	}
	closedPeriods := closedAccountingPeriods(closes)
	if len(closedPeriods) == 0 {
		return nil
	}
	existing, err := h.listCostEntries(ctx)
	if err != nil {
		return err
	}
	existingByID := make(map[string]costEntryPayload, len(existing))
	for _, entry := range existing {
		existingByID[entry.ID] = entry
	}
	nextIDs := make(map[string]struct{}, len(entries))
	for _, entry := range entries {
		nextIDs[entry.ID] = struct{}{}
		if period, closed := closedPeriodForCostEntry(entry, closedPeriods); closed {
			existingEntry, exists := existingByID[entry.ID]
			if !exists || !sameClosedCostEntry(existingEntry, entry) {
				return fmt.Errorf("%w: %s", errAccountingPeriodClosed, period)
			}
		}
	}
	for _, entry := range existing {
		if _, kept := nextIDs[entry.ID]; kept {
			continue
		}
		if period, closed := closedPeriodForCostEntry(entry, closedPeriods); closed {
			return fmt.Errorf("%w: %s", errAccountingPeriodClosed, period)
		}
	}
	return nil
}

func sameClosedCostEntry(left, right costEntryPayload) bool {
	normalizeCostAccountingFields(&left)
	normalizeCostAccountingFields(&right)
	left.CreatedAt = ""
	left.UpdatedAt = ""
	right.CreatedAt = ""
	right.UpdatedAt = ""
	return reflect.DeepEqual(left, right)
}

func sameClosedWorkEntry(left, right workEntryPayload) bool {
	left.CreatedAt = ""
	left.UpdatedAt = ""
	right.CreatedAt = ""
	right.UpdatedAt = ""
	return reflect.DeepEqual(left, right)
}

func (h *handler) listCostEntries(ctx context.Context) ([]costEntryPayload, error) {
	entries, legacyPayload, err := h.listCostEntriesFromTable(ctx, h.costTableName)
	if err != nil {
		return nil, err
	}
	if len(entries) > 0 {
		return entries, nil
	}
	if strings.TrimSpace(legacyPayload) != "" {
		return h.migrateLegacyCostState(ctx, nil, legacyPayload)
	}

	legacyEntries, legacyWorkPayload, err := h.listCostEntriesFromTable(ctx, h.workTableName)
	if err != nil {
		return nil, err
	}
	if len(legacyEntries) == 0 && strings.TrimSpace(legacyWorkPayload) == "" {
		return []costEntryPayload{}, nil
	}
	return h.migrateLegacyCostState(ctx, legacyEntries, legacyWorkPayload)
}

func (h *handler) listCostEntriesFromTable(ctx context.Context, tableName string) ([]costEntryPayload, string, error) {
	items, err := h.scanAllItems(ctx, tableName)
	if err != nil {
		return nil, "", err
	}

	entries := make([]costEntryPayload, 0)
	legacyPayload := ""
	for _, item := range items {
		entry, ok := parseCostEntryItem(item)
		if ok {
			entries = append(entries, entry)
			continue
		}
		idAttr, idOK := item["id"].(*types.AttributeValueMemberS)
		if !idOK || idAttr.Value != "cost-state" {
			continue
		}
		payloadAttr, payloadOK := item["payload"].(*types.AttributeValueMemberS)
		if payloadOK {
			legacyPayload = payloadAttr.Value
		}
	}
	return entries, legacyPayload, nil
}

func (h *handler) migrateLegacyCostState(ctx context.Context, entries []costEntryPayload, legacyPayload string) ([]costEntryPayload, error) {
	if len(entries) > 0 {
		for _, entry := range entries {
			if err := h.putCostEntry(ctx, entry, false); err != nil {
				var conditionalErr *types.ConditionalCheckFailedException
				if !errors.As(err, &conditionalErr) {
					return nil, err
				}
			}
		}
		return entries, nil
	}
	if strings.TrimSpace(legacyPayload) == "" {
		return []costEntryPayload{}, nil
	}
	var legacyState costStatePayload
	if err := json.Unmarshal([]byte(legacyPayload), &legacyState); err != nil {
		return nil, errors.New("stored cost payload is invalid json")
	}
	for _, entry := range legacyState.Entries {
		if err := h.putCostEntry(ctx, entry, false); err != nil {
			var conditionalErr *types.ConditionalCheckFailedException
			if !errors.As(err, &conditionalErr) {
				return nil, err
			}
		}
	}
	return legacyState.Entries, nil
}

func (h *handler) putCostEntry(ctx context.Context, entry costEntryPayload, mustExist bool) error {
	payloadBytes, err := json.Marshal(entry)
	if err != nil {
		return err
	}
	item := map[string]types.AttributeValue{
		"id":         &types.AttributeValueMemberS{Value: costEntryKey(entry.ID)},
		"item_type":  &types.AttributeValueMemberS{Value: "cost_entry"},
		"payload":    &types.AttributeValueMemberS{Value: string(payloadBytes)},
		"updated_at": &types.AttributeValueMemberS{Value: time.Now().UTC().Format(time.RFC3339)},
	}
	input := &dynamodb.PutItemInput{
		TableName: &h.costTableName,
		Item:      item,
	}
	if mustExist {
		input.ConditionExpression = awsString("attribute_exists(id)")
	} else {
		input.ConditionExpression = awsString("attribute_not_exists(id)")
	}
	_, err = h.db.PutItem(ctx, input)
	return err
}

func (h *handler) replaceCostEntries(ctx context.Context, entries []costEntryPayload) error {
	existing, err := h.listCostEntries(ctx)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if err := h.putCostEntry(ctx, entry, true); err != nil {
			return err
		}
	}
	nextIDs := make(map[string]struct{}, len(entries))
	for _, entry := range entries {
		nextIDs[entry.ID] = struct{}{}
	}
	for _, entry := range existing {
		if _, ok := nextIDs[entry.ID]; ok {
			continue
		}
		if _, err := h.db.DeleteItem(ctx, &dynamodb.DeleteItemInput{
			TableName: &h.costTableName,
			Key: map[string]types.AttributeValue{
				"id": &types.AttributeValueMemberS{Value: costEntryKey(entry.ID)},
			},
		}); err != nil {
			return err
		}
	}
	return nil
}

func roundMoney(value float64) float64 {
	return math.Round(value*100) / 100
}

func awsString(value string) *string {
	return &value
}

func (r eventRecord) asTrip() (tripRecord, bool) {
	if r.StartKM == nil || r.EndKM == nil || r.DeltaKM == nil || r.TripCostCHF == nil {
		return tripRecord{}, false
	}

	return tripRecord{
		ID:               r.ID,
		Timestamp:        r.Timestamp,
		UserName:         r.UserName,
		StartKM:          *r.StartKM,
		EndKM:            *r.EndKM,
		DeltaKM:          *r.DeltaKM,
		TripCostCHF:      *r.TripCostCHF,
		RentalNote:       r.RentalNote,
		RentalAmountCHF:  r.RentalAmountCHF,
		RentalReceivedBy: r.RentalReceivedBy,
		EventType:        r.EventType,
	}, true
}

func valueOrZero(value *float64) float64 {
	if value == nil {
		return 0
	}
	return *value
}

func (r eventRecord) asFuel() (fuelRecord, bool) {
	missed := r.EventType == "fuel_missed"
	partial := r.EventType == "fuel_partial" || r.EventType == "fuel_partial_updated"
	estimated := r.EventType == "fuel_estimated" || r.EventType == "fuel_estimated_updated"
	if !missed && (r.Liters == nil || r.FuelCostCHF == nil) {
		return fuelRecord{}, false
	}
	odometerKM := 0.0
	if r.OdometerKM != nil {
		odometerKM = *r.OdometerKM
	}
	liters := 0.0
	if r.Liters != nil {
		liters = *r.Liters
	}
	fuelCostCHF := 0.0
	if r.FuelCostCHF != nil {
		fuelCostCHF = *r.FuelCostCHF
	}

	return fuelRecord{
		ID:               r.ID,
		Timestamp:        r.Timestamp,
		UserName:         r.UserName,
		OdometerKM:       odometerKM,
		Liters:           liters,
		FuelCostCHF:      fuelCostCHF,
		Missed:           missed,
		Partial:          partial,
		Estimated:        estimated,
		PeriodStart:      r.PeriodStart,
		PeriodEnd:        r.PeriodEnd,
		DistanceKM:       valueOrZero(r.DistanceKM),
		PriceCHFPerLiter: valueOrZero(r.PriceCHFPerLiter),
		LitersPer100KM:   valueOrZero(r.LitersPer100KM),
		Note:             r.Note,
		EventType:        r.EventType,
	}, true
}

func validateTripCreatePayload(payload tripRequest) error {
	if strings.TrimSpace(payload.UserName) == "" {
		return errors.New("user_name is required")
	}
	if err := validateRentalPayment(payload); err != nil {
		return err
	}
	if err := validateEventDate(payload.Date); err != nil {
		return err
	}
	if payload.StartKM == nil && payload.EndKM == nil {
		return errors.New("provide at least one of start_km or end_km")
	}
	if payload.StartKM != nil && *payload.StartKM < 0 {
		return errors.New("start_km must be greater than or equal to 0")
	}
	if payload.EndKM != nil && *payload.EndKM < 0 {
		return errors.New("end_km must be greater than or equal to 0")
	}
	if payload.StartKM != nil && payload.EndKM != nil && *payload.EndKM <= *payload.StartKM {
		return errors.New("end_km must be greater than start_km")
	}
	return nil
}

func validateTripUpdatePayload(payload tripRequest) error {
	if strings.TrimSpace(payload.UserName) == "" {
		return errors.New("user_name is required")
	}
	if err := validateRentalPayment(payload); err != nil {
		return err
	}
	if err := validateEventDate(payload.Date); err != nil {
		return err
	}
	if payload.StartKM == nil || payload.EndKM == nil {
		return errors.New("both start_km and end_km are required when editing")
	}
	if *payload.StartKM < 0 {
		return errors.New("start_km must be greater than or equal to 0")
	}
	if *payload.EndKM <= *payload.StartKM {
		return errors.New("end_km must be greater than start_km")
	}
	return nil
}

func validateFuel(payload fuelRequest) error {
	if strings.TrimSpace(payload.UserName) == "" {
		return errors.New("user_name is required")
	}
	if err := validateEventDate(payload.Date); err != nil {
		return err
	}
	if (payload.Missed && payload.Partial) || (payload.Estimated && (payload.Missed || payload.Partial)) {
		return errors.New("a fuel entry must have only one type")
	}
	if payload.Estimated {
		if err := validateEventDate(payload.PeriodStart); err != nil {
			return fmt.Errorf("period_start: %w", err)
		}
		if err := validateEventDate(payload.PeriodEnd); err != nil {
			return fmt.Errorf("period_end: %w", err)
		}
		if payload.PeriodStart == "" || payload.PeriodEnd == "" || payload.PeriodEnd < payload.PeriodStart || payload.Date != payload.PeriodEnd {
			return errors.New("estimated diesel needs a valid period and date equal to period_end")
		}
		if payload.OdometerKM != nil || payload.DistanceKM <= 0 || payload.PriceCHFPerLiter <= 0 || payload.LitersPer100KM <= 0 {
			return errors.New("estimated diesel needs positive distance, price, and consumption without an odometer")
		}
		if math.IsNaN(payload.DistanceKM) || math.IsInf(payload.DistanceKM, 0) || math.IsNaN(payload.PriceCHFPerLiter) || math.IsInf(payload.PriceCHFPerLiter, 0) || math.IsNaN(payload.LitersPer100KM) || math.IsInf(payload.LitersPer100KM, 0) {
			return errors.New("estimated diesel inputs must be finite")
		}
		if payload.Liters <= 0 || payload.FuelCostCHF <= 0 || math.Abs(payload.Liters-payload.FuelCostCHF/payload.PriceCHFPerLiter) > 0.011 {
			return errors.New("estimated liters must match diesel cost divided by price")
		}
		return nil
	}
	if payload.Missed {
		if payload.OdometerKM != nil && *payload.OdometerKM <= 0 {
			return errors.New("odometer_km must be greater than 0 when provided")
		}
		if payload.Liters < 0 || payload.FuelCostCHF < 0 {
			return errors.New("missed fuel values must be greater than or equal to 0")
		}
		return nil
	}
	if payload.OdometerKM != nil && *payload.OdometerKM <= 0 {
		return errors.New("odometer_km must be greater than 0 when provided")
	}
	if payload.Liters <= 0 {
		return errors.New("liters must be greater than 0")
	}
	if payload.FuelCostCHF <= 0 {
		return errors.New("fuel_cost_chf must be greater than 0")
	}
	return nil
}

func validateEventDate(value string) error {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return nil
	}
	if _, err := time.Parse("2006-01-02", trimmed); err != nil {
		return errors.New("date must be in YYYY-MM-DD format")
	}
	return nil
}

func resolveEventTimestamp(dateValue string, reference time.Time) (time.Time, error) {
	trimmed := strings.TrimSpace(dateValue)
	if trimmed == "" {
		return reference.UTC(), nil
	}
	dateOnly, err := time.Parse("2006-01-02", trimmed)
	if err != nil {
		return time.Time{}, errors.New("date must be in YYYY-MM-DD format")
	}
	zurich, err := time.LoadLocation("Europe/Zurich")
	if err != nil {
		return time.Time{}, errors.New("failed to load Zurich timezone")
	}
	localReference := reference.In(zurich)
	combined := time.Date(
		dateOnly.Year(),
		dateOnly.Month(),
		dateOnly.Day(),
		localReference.Hour(),
		localReference.Minute(),
		localReference.Second(),
		0,
		zurich,
	)
	return combined.UTC(), nil
}

func validateTripUpdate(startKM float64, endKM float64, trips []tripRecord, currentID string) error {
	if currentID == "" {
		return errors.New("trip id is required")
	}

	for _, trip := range trips {
		if trip.ID == currentID {
			continue
		}
		if startKM < trip.EndKM && endKM > trip.StartKM {
			return fmt.Errorf("edited range %.1f-%.1f overlaps existing trip %.1f-%.1f", startKM, endKM, trip.StartKM, trip.EndKM)
		}
	}

	return nil
}

func findTripByID(trips []tripRecord, id string) (tripRecord, bool) {
	trimmedID := strings.TrimSpace(id)
	for _, trip := range trips {
		if trip.ID == trimmedID {
			return trip, true
		}
	}
	return tripRecord{}, false
}

func findFuelByID(entries []fuelRecord, id string) (fuelRecord, bool) {
	for _, entry := range entries {
		if entry.ID == id {
			return entry, true
		}
	}
	return fuelRecord{}, false
}

func buildIntakeContext(events []eventRecord, openTrip *tripRecord) (map[string]personContext, *float64) {
	people := map[string]personContext{}
	var latestTripEndKM *float64
	var latestTripEndAt time.Time

	for _, event := range events {
		name := strings.TrimSpace(event.UserName)
		if name == "" {
			continue
		}

		person := people[name]
		person.Name = name
		eventTime, _ := time.Parse(time.RFC3339, event.Timestamp)
		if person.LastActivityAtUTC == "" || event.Timestamp > person.LastActivityAtUTC {
			person.LastActivityAtUTC = event.Timestamp
		}

		if event.EventType == "trip_manual" {
			if event.StartKM != nil {
				v := *event.StartKM
				person.LastTripStartKM = &v
			}
			if event.EndKM != nil {
				v := *event.EndKM
				person.LastTripEndKM = &v
				if latestTripEndKM == nil || eventTime.After(latestTripEndAt) {
					latestTripEndKM = &v
					latestTripEndAt = eventTime
				}
			}
		}
		if (event.EventType == "fuel_manual" || event.EventType == "fuel_manual_updated" || event.EventType == "fuel_partial" || event.EventType == "fuel_partial_updated") && event.OdometerKM != nil {
			v := *event.OdometerKM
			person.LastFuelOdometer = &v
		}
		people[name] = person
	}

	if openTrip != nil {
		name := strings.TrimSpace(openTrip.UserName)
		if name != "" {
			person := people[name]
			person.Name = name
			person.HasOpenTrip = true
			v := openTrip.StartKM
			person.OpenTripStartKM = &v
			if person.LastActivityAtUTC == "" || openTrip.Timestamp > person.LastActivityAtUTC {
				person.LastActivityAtUTC = openTrip.Timestamp
			}
			people[name] = person
		}
	}

	return people, latestTripEndKM
}

func (h *handler) getLatestOpenTrip(ctx context.Context) (*tripRecord, error) {
	events, err := h.listEvents(ctx)
	if err != nil {
		return nil, err
	}

	var latest *tripRecord
	for _, event := range events {
		if event.EventType != "trip_manual_open" || event.StartKM == nil || event.EndKM != nil {
			continue
		}
		candidate := &tripRecord{
			ID:         event.ID,
			Timestamp:  event.Timestamp,
			UserName:   event.UserName,
			StartKM:    *event.StartKM,
			RentalNote: event.RentalNote,
		}
		if latest == nil || candidate.Timestamp > latest.Timestamp {
			latest = candidate
		}
	}
	return latest, nil
}

func (h *handler) respondError(status int, message string) events.APIGatewayV2HTTPResponse {
	return h.respond(status, map[string]string{"error": message})
}

func (h *handler) respond(status int, payload any) events.APIGatewayV2HTTPResponse {
	body, _ := json.Marshal(payload)
	return events.APIGatewayV2HTTPResponse{
		StatusCode: status,
		Headers: map[string]string{
			"Content-Type":                 "application/json",
			"Access-Control-Allow-Origin":  h.corsOrigin,
			"Access-Control-Allow-Headers": "Content-Type",
			"Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
		},
		Body: string(body),
	}
}
