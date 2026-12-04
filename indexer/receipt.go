package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"strconv"
	"time"
)

// Receipt envelope v1 — three explicit sections per the adopted extension guide:
// Commitment (what was agreed), Evidence (what was observed), Outcome (what the
// contracts decided). Regeneration is deterministic for the same observed inputs;
// only Metadata.GeneratedAt is mutable. No trust scores, no inferred fields.
type ReceiptV1 struct {
	Schema     string            `json:"schema"`
	Commitment ReceiptCommitment `json:"commitment"`
	Evidence   ReceiptEvidence   `json:"evidence"`
	Outcome    ReceiptOutcome    `json:"outcome"`
	Metadata   ReceiptMetadataV1 `json:"metadata"`
}

type ReceiptCommitment struct {
	ChainID    int64        `json:"chain_id"`
	Escrow     string       `json:"escrow"`
	TaskID     int64        `json:"task_id"`
	PolicyHash string       `json:"policy_hash"`
	Terms      ReceiptTerms `json:"terms"`
}

type ReceiptTerms struct {
	Version        int64  `json:"version"`
	Buyer          string `json:"buyer"`
	Seller         string `json:"seller"`
	Verifier       string `json:"verifier"`
	Target         string `json:"target"`
	InvariantID    string `json:"invariant_id"`
	Asset          string `json:"asset"`
	MaxAmount      string `json:"max_amount"`
	MaxAmountHuman string `json:"max_amount_human"`
	Decimals       int    `json:"decimals"`
	Deadline       int64  `json:"deadline"`
	DeadlineHuman  string `json:"deadline_human"`
}

type ReceiptEvidence struct {
	VerifierVersion string           `json:"verifier_version"`
	Attempts        []ReceiptAttempt `json:"attempts"`
}

type ReceiptAttempt struct {
	Attempt      int64   `json:"attempt"`
	EvidenceHash string  `json:"evidence_hash"`
	Passed       bool    `json:"passed"`
	TxHash       string  `json:"tx_hash"`
	LogIndex     int64   `json:"log_index"`
	BlockNumber  int64   `json:"block_number"`
	Sandbox      *string `json:"sandbox,omitempty"`
	PreBalance   *string `json:"pre_balance,omitempty"`
	PostBalance  *string `json:"post_balance,omitempty"`
}

type ReceiptOutcome struct {
	State           string  `json:"state"`
	SettlementTx    *string `json:"settlement_tx"`
	SettlementBlock *int64  `json:"settlement_block"`
	Payout          *string `json:"payout,omitempty"`
	PayoutHuman     *string `json:"payout_human,omitempty"`
	Fee             *string `json:"fee,omitempty"`
	FeeHuman        *string `json:"fee_human,omitempty"`
	Refunded        *string `json:"refunded,omitempty"`
	RefundedHuman   *string `json:"refunded_human,omitempty"`
}

type ReceiptMetadataV1 struct {
	Explorer         string `json:"explorer"`
	GeneratedAt      string `json:"generated_at"`
	CommitmentSHA256 string `json:"commitment_sha256"`
}

func fmtHuman(units *big.Int, decimals int, symbol string) string {
	if units == nil {
		return ""
	}
	div := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(decimals)), nil)
	whole := new(big.Int).Div(units, div)
	frac := new(big.Int).Mod(units, div)
	fracStr := frac.String()
	for len(fracStr) < decimals {
		fracStr = "0" + fracStr
	}
	fracStr = fracStr[:2] // 2 display decimals
	return fmt.Sprintf("%s.%s %s", whole.String(), fracStr, symbol)
}

func BuildReceipt(t *Task, attempts []Attempt, verifierVersion, explorer string) (*ReceiptV1, error) {
	maxAmount := new(big.Int)
	if _, ok := maxAmount.SetString(t.MaxAmount, 10); !ok {
		return nil, fmt.Errorf("bad max_amount %q", t.MaxAmount)
	}

	outcome := ReceiptOutcome{State: outcomeState(t.State)}
	if t.TerminalTx != nil {
		outcome.SettlementTx = t.TerminalTx
		outcome.SettlementBlock = t.TerminalBlock
	}
	if t.Payout != nil {
		v := t.Payout
		outcome.Payout = v
		h := fmtHuman(mustBig(*v), 6, "USDC")
		outcome.PayoutHuman = &h
	}
	if t.Fee != nil {
		v := t.Fee
		outcome.Fee = v
		h := fmtHuman(mustBig(*v), 6, "USDC")
		outcome.FeeHuman = &h
	}
	if t.Refunded != nil {
		v := t.Refunded
		outcome.Refunded = v
		h := fmtHuman(mustBig(*v), 6, "USDC")
		outcome.RefundedHuman = &h
	}

	var ra []ReceiptAttempt
	for _, a := range attempts {
		ra = append(ra, ReceiptAttempt{
			Attempt:      a.Attempt,
			EvidenceHash: a.EvidenceHash,
			Passed:       a.Passed,
			TxHash:       a.TxHash,
			LogIndex:     a.LogIndex,
			BlockNumber:  a.BlockNumber,
			Sandbox:      a.Sandbox,
			PreBalance:   a.PreBalance,
			PostBalance:  a.PostBalance,
		})
	}

	rc := ReceiptV1{
		Schema: "proof402.receipt/1",
		Commitment: ReceiptCommitment{
			ChainID:    t.ChainID,
			Escrow:     t.Escrow,
			TaskID:     t.TaskID,
			PolicyHash: t.PolicyHash,
			Terms: ReceiptTerms{
				Version:        t.Version,
				Buyer:          t.Buyer,
				Seller:         t.Seller,
				Verifier:       t.Verifier,
				Target:         t.Target,
				InvariantID:    t.InvariantID,
				Asset:          "USDC",
				MaxAmount:      t.MaxAmount,
				MaxAmountHuman: fmtHuman(maxAmount, 6, "USDC"),
				Decimals:       6,
				Deadline:       t.Deadline,
				DeadlineHuman:  time.Unix(t.Deadline, 0).UTC().Format(time.RFC3339),
			},
		},
		Evidence: ReceiptEvidence{
			VerifierVersion: verifierVersion,
			Attempts:        ra,
		},
		Outcome: outcome,
	}

	// deterministic commitment digest over the canonical commitment section
	cb, err := json.Marshal(rc.Commitment)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(cb)
	rc.Metadata = ReceiptMetadataV1{
		Explorer:         explorer,
		GeneratedAt:      time.Now().UTC().Format(time.RFC3339),
		CommitmentSHA256: "0x" + hex.EncodeToString(sum[:]),
	}
	return &rc, nil
}

func mustBig(s string) *big.Int {
	v, _ := new(big.Int).SetString(s, 10)
	return v
}

func outcomeState(state string) string {
	switch state {
	case "Open":
		return "OPEN_AFTER_INVALID" // still open with invalid attempts on record
	case "Captured":
		return "CAPTURED"
	case "Reclaimed":
		return "RECLAIMED"
	case "Voided":
		return "VOIDED"
	default:
		return state
	}
}

func atoi64(s string) int64 {
	v, _ := strconv.ParseInt(s, 10, 64)
	return v
}
