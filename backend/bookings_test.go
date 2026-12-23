package main

import "testing"

func TestSeasonalBookingPrices(t *testing.T) {
	for _, tc := range []struct {
		start, end string
		wantTotal  float64
	}{
		{"2026-11-01", "2026-11-03", 250},
		{"2027-03-30", "2027-04-01", 250},
		{"2026-10-31", "2026-11-03", 350},
		{"2027-03-31", "2027-04-03", 375},
		{"2026-12-31", "2027-01-02", 250},
		{"2028-02-28", "2028-03-01", 250},
		{"2027-03-27", "2027-03-30", 325},
	} {
		record, err := normalizeAndValidateBooking(bookingRequest{StartDate: tc.start, EndDate: tc.end})
		if err != nil || record.EstimateTotal != tc.wantTotal || record.PricingPolicy != "seasonal_v1" {
			t.Fatalf("%s to %s: got %+v, err=%v; want total %v", tc.start, tc.end, record, err, tc.wantTotal)
		}
	}
}

func TestSeasonalBookingStorageAndRecalculation(t *testing.T) {
	record, err := normalizeAndValidateBooking(bookingRequest{StartDate: "2027-03-31", EndDate: "2027-04-03"})
	if err != nil {
		t.Fatal(err)
	}
	item := bookingItemFromRecord("seasonal", record, "2026-10-04T12:00:00Z", "")
	stored, err := parseBookingRecord(item)
	if err != nil {
		t.Fatal(err)
	}
	updated, err := normalizeAndValidateBooking(bookingRequest{
		StartDate: stored.StartDate, EndDate: stored.EndDate,
		PricingPolicy: stored.PricingPolicy, NightlyRate: &stored.NightlyRate,
	})
	if err != nil || updated.EstimateTotal != 375 {
		t.Fatalf("seasonal round trip must retain exact total, got %+v, err=%v", updated, err)
	}
	delete(item, "pricing_policy")
	legacy, err := parseBookingRecord(item)
	if err != nil || legacy.PricingPolicy != "fixed" {
		t.Fatalf("records without a policy must retain fixed pricing, got %+v, err=%v", legacy, err)
	}
}

func TestFixedWinterBookingPreservesAgreedRate(t *testing.T) {
	rate := 100.0
	record, err := normalizeAndValidateBooking(bookingRequest{StartDate: "2026-11-01", EndDate: "2026-11-03", NightlyRate: &rate})
	if err != nil || record.EstimateTotal != 300 || record.PricingPolicy != "fixed" {
		t.Fatalf("explicit agreed rate must be preserved, got %+v, err=%v", record, err)
	}
}

func TestCalculateBookingEstimate(t *testing.T) {
	for _, tc := range []struct{ km, included, want float64 }{
		{120, 200, 300},
		{400, 200, 300},
		{520, 200, 360},
		{120, 0, 360}, // Legacy booking with no included kilometres.
	} {
		total := calculateBookingEstimate(2, 100, 100, tc.km, 0.5, tc.included)
		if total != tc.want {
			t.Fatalf("km=%v included=%v: expected %v, got %v", tc.km, tc.included, tc.want, total)
		}
	}
}

func TestValidateBookingOverlap(t *testing.T) {
	existing := []bookingRecord{
		{ID: "a", StartDate: "2026-04-10", EndDate: "2026-04-12", Status: "booked"},
	}

	err := validateBookingOverlap(bookingRecord{StartDate: "2026-04-11", EndDate: "2026-04-13", Status: "booked"}, existing, "")
	if err == nil {
		t.Fatalf("expected overlap error, got nil")
	}
}

func TestValidateBookingOverlapRejectsBlockOnBookedDates(t *testing.T) {
	existing := []bookingRecord{
		{ID: "a", StartDate: "2026-04-10", EndDate: "2026-04-12", Status: "booked"},
	}

	err := validateBookingOverlap(bookingRecord{StartDate: "2026-04-11", EndDate: "2026-04-13", Status: "blocked"}, existing, "")
	if err == nil {
		t.Fatal("expected overlap error for blocked date")
	}
}

func TestValidateBookingOverlapRejectsBlockedDatesForGuest(t *testing.T) {
	existing := []bookingRecord{{ID: "block", StartDate: "2026-04-10", EndDate: "2026-04-12", Status: "blocked"}}
	if err := validateBookingOverlap(bookingRecord{StartDate: "2026-04-11", EndDate: "2026-04-13", Status: "booked"}, existing, ""); err == nil {
		t.Fatal("expected blocked date to be unavailable")
	}
}

func TestNormalizeBookingDefaultsPaymentAndCleaning(t *testing.T) {
	record, err := normalizeAndValidateBooking(bookingRequest{StartDate: "2026-04-10", EndDate: "2026-04-12", Status: "booked"})
	if err != nil {
		t.Fatalf("expected valid booking, got %v", err)
	}
	if record.PaymentStatus != "unpaid" {
		t.Fatalf("expected unpaid default, got %q", record.PaymentStatus)
	}
	if !record.CleaningFeeIncluded || record.CleaningFee != 100 || record.EstimateTotal != 300 {
		t.Fatalf("expected default cleaning fee in estimate, got included=%v fee=%v total=%v", record.CleaningFeeIncluded, record.CleaningFee, record.EstimateTotal)
	}
	if record.IncludedKMPerDay != 200 {
		t.Fatalf("expected 200 km included per day, got %v", record.IncludedKMPerDay)
	}
}

func TestNormalizeBookingCanSkipCleaningFee(t *testing.T) {
	includeCleaning := false
	record, err := normalizeAndValidateBooking(bookingRequest{StartDate: "2026-04-10", EndDate: "2026-04-12", Status: "booked", CleaningFeeIncluded: &includeCleaning})
	if err != nil {
		t.Fatalf("expected valid booking, got %v", err)
	}
	if record.CleaningFeeIncluded || record.CleaningFee != 0 || record.EstimateTotal != 200 {
		t.Fatalf("expected cleaning fee excluded, got included=%v fee=%v total=%v", record.CleaningFeeIncluded, record.CleaningFee, record.EstimateTotal)
	}
}

func TestNormalizeBookingSupportsInternalZeroRateBooking(t *testing.T) {
	owner := "Luki"
	includeCleaning := false
	zero := 0.0
	record, err := normalizeAndValidateBooking(bookingRequest{
		StartDate:           "2026-04-10",
		EndDate:             "2026-04-13",
		Status:              "booked",
		GuestName:           &owner,
		NightlyRate:         &zero,
		CleaningFee:         &zero,
		CleaningFeeIncluded: &includeCleaning,
		KMRate:              &zero,
		DayKM:               &zero,
	})
	if err != nil {
		t.Fatalf("expected valid internal booking, got %v", err)
	}
	if record.GuestName != owner || record.Nights != 3 {
		t.Fatalf("expected owner and days to be retained, got owner=%q nights=%d", record.GuestName, record.Nights)
	}
	if record.EstimateTotal != 0 || record.NightlyRate != 0 || record.CleaningFee != 0 || record.KMRate != 0 || record.CleaningFeeIncluded {
		t.Fatalf(
			"expected zero-rate internal booking, got total=%v nightly=%v cleaning=%v km_rate=%v cleaning_included=%v",
			record.EstimateTotal,
			record.NightlyRate,
			record.CleaningFee,
			record.KMRate,
			record.CleaningFeeIncluded,
		)
	}
}

func TestNormalizeBookingTracksPaidByAndPaidTo(t *testing.T) {
	paidBy := "Guest"
	paidTo := "Nic"
	record, err := normalizeAndValidateBooking(bookingRequest{
		StartDate:     "2026-04-10",
		EndDate:       "2026-04-12",
		Status:        "booked",
		PaymentStatus: "paid",
		PaidBy:        &paidBy,
		PaidTo:        &paidTo,
	})
	if err != nil {
		t.Fatalf("expected valid booking, got %v", err)
	}
	if record.PaymentStatus != "paid" || record.PaidBy != paidBy || record.PaidTo != paidTo {
		t.Fatalf("expected payment details to be retained, got status=%q paid_by=%q paid_to=%q", record.PaymentStatus, record.PaidBy, record.PaidTo)
	}
}

func TestNormalizeBookingRejectsInvalidPaymentStatus(t *testing.T) {
	_, err := normalizeAndValidateBooking(bookingRequest{StartDate: "2026-04-10", EndDate: "2026-04-12", Status: "booked", PaymentStatus: "settled"})
	if err == nil {
		t.Fatalf("expected invalid payment status error, got nil")
	}
}

func TestDayRentalPriceStorageAndPayment(t *testing.T) {
	req := bookingRequest{
		StartDate: "2027-01-17", EndDate: "2027-01-17", StartTime: "08:30", EndTime: "12:00",
		PricingPolicy: dayPricingPolicy,
	}
	pending, err := normalizeAndValidateBooking(req)
	if err != nil || !pending.KMPending || pending.EstimateTotal != 10 {
		t.Fatalf("expected the base fee with distance pending: %+v %v", pending, err)
	}
	stored, err := parseBookingRecord(bookingItemFromRecord("a", pending, "2026-12-23T08:00:00Z", ""))
	if err != nil || !stored.KMPending || stored.PricingPolicy != dayPricingPolicy {
		t.Fatalf("lost day rental or missing distance: %+v %v", stored, err)
	}
	slot := bookingAvailabilityFromRecord(stored)
	if slot.StartTime != "08:30" || slot.EndTime != "12:00" || slot.StartDate != slot.EndDate {
		t.Fatalf("incomplete public slot: %+v", slot)
	}
	from, _ := parseDate(slot.StartDate)
	to := from.AddDate(0, 0, 1)
	if !bookingOverlapsRange(stored, &from, &to) || bookingOverlapsRange(stored, nil, &from) || bookingOverlapsRange(stored, &to, nil) {
		t.Fatal("incorrect day rental date filter")
	}

	km, override, paidTo := 100.0, 123.0, "Nic"
	req.DayKM, req.KMRate, req.CleaningFee, req.IncludedKMPerDay, req.NightlyRate = &km, &override, &override, &override, &override
	req.PaidTo, req.PaymentStatus = &paidTo, "paid"
	record, err := normalizeAndValidateBooking(req)
	if err != nil || record.KMPending || record.EstimateTotal != 60 || record.KMRate != 0.50 || record.CleaningFeeIncluded ||
		record.CleaningFee != 0 || record.Nights != 0 || record.NightlyRate != 0 || record.IncludedKMPerDay != 0 {
		t.Fatalf("wrong day rate: %+v %v", record, err)
	}
	projection, err := buildAccountingProjection(accountingProjectionInput{Period: "2027-01", Bookings: []bookingRecord{record}})
	if err != nil || projection.SharedPot.ExternalIncomeCHF != 60 || projection.NightsByPerson[paidTo] != 0 {
		t.Fatalf("expected only the guest's rental income: %+v %v", projection.SharedPot, err)
	}
	km = 0
	zero, err := normalizeAndValidateBooking(req)
	if err != nil || zero.KMPending || zero.EstimateTotal != 10 {
		t.Fatalf("explicit zero should be known: %+v %v", zero, err)
	}
}

func TestDayRentalInvalidTimes(t *testing.T) {
	for _, tc := range []struct{ start, end, endDate, policy string }{
		{"", "10:00", "2027-01-17", dayPricingPolicy},
		{"09:00", "", "2027-01-17", dayPricingPolicy},
		{"08:00", "08:00", "2027-01-17", dayPricingPolicy},
		{"12:00", "08:00", "2027-01-17", dayPricingPolicy},
		{"08:00", "12:01", "2027-01-18", dayPricingPolicy},
		{"8:00", "12:00", "2027-01-17", dayPricingPolicy},
		{"08:00", "24:00", "2027-01-17", dayPricingPolicy},
		{"08:00", "12:00", "2027-01-18", "seasonal_v1"},
		{"", "", "2027-01-17", "fixed"},
	} {
		_, err := normalizeAndValidateBooking(bookingRequest{StartDate: "2027-01-17", EndDate: tc.endDate, PricingPolicy: tc.policy, StartTime: tc.start, EndTime: tc.end})
		if err == nil {
			t.Errorf("accepted invalid booking %+v", tc)
		}
	}
}

func TestDayRentalSlotConflicts(t *testing.T) {
	slot := bookingRecord{ID: "a", StartDate: "2027-01-17", EndDate: "2027-01-17", StartTime: "08:30", EndTime: "12:00", Status: "booked"}
	for _, tc := range []struct {
		start, end string
		conflict   bool
	}{
		{"00:00", "08:30", false}, {"12:00", "18:00", false}, {"08:00", "08:31", true},
		{"08:30", "12:00", true}, {"11:59", "15:00", true}, {"09:00", "10:00", true},
	} {
		candidate := slot
		candidate.StartTime, candidate.EndTime = tc.start, tc.end
		if err := validateBookingOverlap(candidate, []bookingRecord{slot}, ""); (err != nil) != tc.conflict {
			t.Errorf("wrong conflict result for %+v: %v", tc, err)
		}
	}
	if err := validateBookingOverlap(slot, []bookingRecord{slot}, slot.ID); err != nil {
		t.Fatal(err)
	}
	for _, status := range []string{"booked", "blocked"} {
		stay := bookingRecord{ID: "b", StartDate: "2027-01-16", EndDate: "2027-01-18", Status: status}
		if validateBookingOverlap(slot, []bookingRecord{stay}, "") == nil || validateBookingOverlap(stay, []bookingRecord{slot}, "") == nil {
			t.Fatalf("%s dates must conflict with a day rental both ways", status)
		}
		stay.EndDate = slot.StartDate
		if err := validateBookingOverlap(slot, []bookingRecord{stay}, ""); err != nil {
			t.Fatal(err)
		}
	}
}

func TestSwissDieselPriceUsesLatestDatedDieselColumn(t *testing.T) {
	page := `<tr><td>17.12.2026</td><td>1.76</td><td>1.87</td><td><strong>2.12</strong></td></tr>
	<tr><td>04.12.2026</td><td>1.81</td><td>1.92</td><td>2.21</td></tr>
	<tr><td>01.01.2027</td><td>1,81</td><td>1,92</td><td>2,18</td></tr>`
	if got := latestDieselPrice(page, "2026-12-23"); got.CHFPerLiter != 2.12 || got.Date != "2026-12-17" {
		t.Fatalf("wrong price: %+v", got)
	}
	if got := latestDieselPrice(page, "2027-01-01"); got.CHFPerLiter != 2.18 {
		t.Fatalf("year change: %+v", got)
	}
	if got := latestDieselPrice("An unrelated price of 1.90", "2026-12-23"); got.Date != "" {
		t.Fatalf("should have kept the fallback: %+v", got)
	}
}
