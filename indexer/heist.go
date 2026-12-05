package main

// The heist endpoint: "attempt theft as a service".
//
// POST /v1/heist {taskId} submits a forged withdrawal-evidence composition
// from a designated demo attacker key and reports the verdict. It exists so
// anyone can try to steal from the escrow in one click
// and watch the chain refuse.
//
// Why this cannot become a real exploit, structurally:
//   1. the evidence is a fixed, known-invalid composition (withdraw without
//      internal credit — the sandbox call always reverts, a NEUTRAL failure);
//   2. even a hypothetically-valid capture pays the POLICY's recorded seller,
//      never the caller — the escrow has no path that moves funds to whoever
//      submits. Theft of someone else's task is not expressible.
//
// The indexer itself stays read-only with respect to settlement authority:
// this endpoint holds no capability the contracts don't already grant to
// every address (submitEvidence is permissionless by design — that is the
// whole point of the demo).

import (
	"context"
	"crypto/ecdsa"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/accounts/abi/bind"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"

	escbind "proof402.dev/indexer/bindings/escrow"
)

// invalidWithdrawOnly(sandboxFunding) for the deployed verifier — computed
// once with the repo's own evidence builder (agents/src/evidence.ts) and
// pinned here. funding = 5_000_000 (6dp USDC). If the deployment's sandbox
// funding changes, regenerate; a mismatch just means the sandbox call reverts
// on a different bound — still a neutral failure, never a capture.
const heistEvidenceHex = "0x00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000242e1a7d4d00000000000000000000000000000000000000000000000000000000004c4b4000000000000000000000000000000000000000000000000000000000"

const heistAbiJSON = `[{"type":"function","name":"balanceOf","stateMutability":"view","inputs":[{"name":"","type":"address"}],"outputs":[{"name":"","type":"uint256"}]}]`

type HeistServer struct {
	Client       *ethclient.Client
	Escrow       common.Address
	Verifier     common.Address // only tasks this verifier judges are attacked
	ChainID      int64
	Explorer     string
	Attacker     *ecdsa.PrivateKey
	AttackerAddr common.Address
}

type HeistRequest struct {
	TaskID uint64 `json:"taskId"`
}

type HeistResult struct {
	OK            bool   `json:"ok"`
	TaskID        uint64 `json:"taskId"`
	ChainID       int64  `json:"chainId"`
	Verdict       string `json:"verdict"` // "rejected" | "error"
	Reason        string `json:"reason"`
	TxHash        string `json:"txHash,omitempty"`
	ExplorerURL   string `json:"explorerUrl,omitempty"`
	BalanceBefore string `json:"balanceBefore"`
	BalanceAfter  string `json:"balanceAfter"`
	RefusalMs     int64  `json:"refusalMs"`
	Attacker      string `json:"attacker"`
	Note          string `json:"note"`
}

func NewHeistServer(client *ethclient.Client, escrow, verifier common.Address, chainID int64, explorer, attackerKeyHex string) (*HeistServer, error) {
	if attackerKeyHex == "" {
		return nil, fmt.Errorf("no attacker key configured (set PROOF402_INDEXER_ATTACKER_KEY)")
	}
	key, err := crypto.HexToECDSA(strings.TrimPrefix(attackerKeyHex, "0x"))
	if err != nil {
		return nil, fmt.Errorf("attacker key: %w", err)
	}
	return &HeistServer{
		Client:       client,
		Escrow:       escrow,
		Verifier:     verifier,
		ChainID:      chainID,
		Explorer:     explorer,
		Attacker:     key,
		AttackerAddr: crypto.PubkeyToAddress(key.PublicKey),
	}, nil
}

// escrowTokenBalance reads the escrow's USDC balance via a raw balanceOf call.
func (h *HeistServer) escrowTokenBalance(ctx context.Context) (*big.Int, error) {
	esc, err := escbind.NewProof402EscrowCaller(h.Escrow, h.Client)
	if err != nil {
		return nil, err
	}
	token, err := esc.Token(nil)
	if err != nil {
		return nil, err
	}
	parsed, err := abi.JSON(strings.NewReader(heistAbiJSON))
	if err != nil {
		return nil, err
	}
	data, err := parsed.Pack("balanceOf", h.Escrow)
	if err != nil {
		return nil, err
	}
	out, err := h.Client.CallContract(ctx, ethereum.CallMsg{To: &token, Data: data}, nil)
	if err != nil {
		return nil, err
	}
	values, err := parsed.Unpack("balanceOf", out)
	if err != nil || len(values) == 0 {
		return nil, fmt.Errorf("balanceOf: bad return")
	}
	return values[0].(*big.Int), nil
}

func (h *HeistServer) handleHeist(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		// Status for the UI: current escrow balance + who the attacker is.
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		bal, err := h.escrowTokenBalance(ctx)
		if err != nil {
			writeErr(w, 502, fmt.Sprintf("read balance: %v", err))
			return
		}
		writeJSON(w, 200, map[string]string{
			"escrowBalance": weiToUSDC(bal),
			"attacker":      h.AttackerAddr.Hex(),
		})
		return
	}
	if r.Method != http.MethodPost {
		writeErr(w, 405, "POST {taskId} required")
		return
	}
	var req HeistRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.TaskID == 0 {
		writeErr(w, 400, "body must be {\"taskId\": <uint64>}")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	start := time.Now()

	res := HeistResult{OK: false, TaskID: req.TaskID, ChainID: h.ChainID, Verdict: "error", Attacker: h.AttackerAddr.Hex()}
	if problem, err := h.targetProblem(ctx, req.TaskID); err != nil {
		res.Reason = fmt.Sprintf("read task: %v", err)
		writeJSON(w, 502, res)
		return
	} else if problem != "" {
		res.Verdict = "refused"
		res.Reason = problem
		writeJSON(w, 400, res)
		return
	}

	before, err := h.escrowTokenBalance(ctx)
	if err != nil {
		res.Reason = fmt.Sprintf("read balance: %v", err)
		writeJSON(w, 502, res)
		return
	}
	res.BalanceBefore = weiToUSDC(before)

	// Submit the forged evidence from the attacker key. Gas is sized above the
	// escrow's adjudication floor (VERIFY_GAS_CAP + 100k) so the refusal is the
	// verdict, not a gas-starvation artifact.
	esc, err := escbind.NewProof402Escrow(h.Escrow, h.Client)
	if err != nil {
		res.Reason = fmt.Sprintf("bind escrow: %v", err)
		writeJSON(w, 502, res)
		return
	}
	evidence, _ := hex.DecodeString(strings.TrimPrefix(heistEvidenceHex, "0x"))
	chainID := big.NewInt(h.ChainID)
	txOpts, err := bindTransactOpts(h.Attacker, chainID, 4_500_000)
	if err != nil {
		res.Reason = fmt.Sprintf("signer: %v", err)
		writeJSON(w, 500, res)
		return
	}
	tx, err := esc.SubmitEvidence(txOpts, new(big.Int).SetUint64(req.TaskID), evidence)
	if err != nil {
		// A pre-tx rejection (estimation reverted) is itself the refusal — the
		// chain refused before it even landed. Report it as the verdict.
		res.Verdict = "rejected"
		res.Reason = fmt.Sprintf("rejected pre-broadcast: %v", err)
		res.RefusalMs = time.Since(start).Milliseconds()
		after, berr := h.escrowTokenBalance(ctx)
		if berr == nil {
			res.BalanceAfter = weiToUSDC(after)
		}
		res.Note = "the chain refused the theft before it even landed — escrow balance unchanged"
		writeJSON(w, 200, res)
		return
	}
	res.TxHash = tx.Hash().Hex()
	res.ExplorerURL = fmt.Sprintf("%s/tx/%s", strings.TrimSuffix(h.Explorer, "/"), res.TxHash)

	rc, err := bindWaitMined(ctx, h.Client, tx)
	if err != nil {
		res.Reason = fmt.Sprintf("mining: %v", err)
		writeJSON(w, 502, res)
		return
	}
	if rc.Status == 0 {
		res.Verdict = "rejected"
		res.Reason = "transaction reverted onchain"
	} else {
		// Parse EvidenceSubmitted(taskId indexed, evidenceHash indexed, attempt,
		// passed) — attempt and passed are NOT indexed: they live in the data.
		passed := false
		for _, l := range rc.Logs {
			if len(l.Topics) >= 1 && common.HexToHash(heistEvidenceTopic) == l.Topics[0] {
				// data = abi.encode(uint256 attempt, bool passed) → passed is the
				// second 32-byte word; true is 0x…01
				if len(l.Data) >= 64 {
					passed = new(big.Int).SetBytes(l.Data[32:64]).Sign() != 0
				}
			}
		}
		if passed {
			res.Verdict = "error"
			res.Reason = "UNEXPECTED: forged evidence passed — this would be a real vulnerability; investigate immediately"
		} else {
			res.Verdict = "rejected"
			res.Reason = "EvidenceSubmitted(passed=false) — neutral failure, retries remain open"
		}
	}
	after, berr := h.escrowTokenBalance(ctx)
	if berr == nil {
		res.BalanceAfter = weiToUSDC(after)
	}
	res.RefusalMs = time.Since(start).Milliseconds()
	res.OK = res.Verdict == "rejected"
	if res.BalanceAfter == "" {
		res.BalanceAfter = res.BalanceBefore
	}
	if res.OK && res.BalanceBefore == res.BalanceAfter {
		res.Note = "theft refused onchain — escrow balance unchanged, task still open"
	}
	writeJSON(w, 200, res)
}

// heistEvidenceTopic is keccak256("EvidenceSubmitted(uint256,bytes32,uint256,bool)")
// with taskId and evidenceHash indexed — computed at init so the constant can't
// drift from the ABI.
// targetProblem says why task id must not be attacked, or "" if it may. Anyone can open a
// task on the escrow, naming any verifier: one that passes everything would turn this
// demo into a "forged proof accepted" from the project's key, so only open tasks this
// deployment's verifier judges are attacked. The task is read first because the
// submission has a fixed gas limit: a task that cannot take a proof would still be
// broadcast, and fail at the attacker key's cost.
func (h *HeistServer) targetProblem(ctx context.Context, id uint64) (string, error) {
	esc, err := escbind.NewProof402EscrowCaller(h.Escrow, h.Client)
	if err != nil {
		return "", err
	}
	t, err := esc.Tasks(&bind.CallOpts{Context: ctx}, new(big.Int).SetUint64(id))
	if err != nil {
		return "", err
	}
	head, err := h.Client.HeaderByNumber(ctx, nil)
	if err != nil {
		return "", err
	}
	return heistTargetProblem(id, t.State, t.Policy.Verifier, h.Verifier, t.Policy.Deadline, head.Time), nil
}

func heistTargetProblem(id uint64, state uint8, verifier, want common.Address, deadline, now uint64) string {
	switch {
	case state == 0:
		return fmt.Sprintf("task #%d does not exist on this escrow", id)
	case state != 1:
		return fmt.Sprintf("task #%d is already settled (%s); pick an open task", id, chainStates[state])
	case verifier != want:
		return fmt.Sprintf("task #%d is judged by %s, not this deployment's verifier %s; only those tasks are attacked", id, verifier.Hex(), want.Hex())
	case now > deadline:
		return fmt.Sprintf("task #%d is past its deadline and no longer takes proofs", id)
	}
	return ""
}

var heistEvidenceTopic = func() string {
	parsed, err := abi.JSON(strings.NewReader(`[{"type":"event","name":"EvidenceSubmitted","inputs":[{"type":"uint256","indexed":true},{"type":"bytes32","indexed":true},{"type":"uint256"},{"type":"bool"}]}]`))
	if err != nil {
		panic(err)
	}
	return parsed.Events["EvidenceSubmitted"].ID.Hex()
}()

func weiToUSDC(v *big.Int) string {
	f := new(big.Float).Quo(new(big.Float).SetInt(v), big.NewFloat(1e6))
	return f.Text('f', 2)
}

// bindTransactOpts builds a signer for the attacker key with an explicit gas
// floor; gas price is left to the node's suggestion (Hedera's relay prices
// legacy txs itself).
func bindTransactOpts(key *ecdsa.PrivateKey, chainID *big.Int, gasLimit uint64) (*bind.TransactOpts, error) {
	opts, err := bind.NewKeyedTransactorWithChainID(key, chainID)
	if err != nil {
		return nil, err
	}
	opts.GasLimit = gasLimit
	return opts, nil
}

func bindWaitMined(ctx context.Context, client *ethclient.Client, tx *types.Transaction) (*types.Receipt, error) {
	rc, err := bind.WaitMined(ctx, client, tx)
	if err != nil {
		return nil, err
	}
	return rc, nil
}
