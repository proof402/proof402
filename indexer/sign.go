package main

// Signed answers.
//
// Every JSON answer the API serves from the index (tasks, attempts, receipts, onchain
// checks, stats, agents) carries a hybrid signature: secp256k1 ECDSA (the Ethereum
// scheme) and ML-DSA-65 (FIPS 204, post-quantum), both over the same message. A client that checks either one
// knows the answer came from this indexer's key; one that checks both stays protected if
// either scheme is broken. The point is accountability, not trust: the chain remains the
// source of truth, and a signed answer that disagrees with the chain is proof the index
// lied.
//
//	message   = "proof402-answer/v1\n" + request URI + "\n" + body
//	digest    = keccak256(message)
//	secp256k1 = EIP-191 personal signature over the 32 digest bytes (r || s || v, v = 27/28),
//	            so viem's verifyMessage({ message: { raw: digest } }), ecrecover and
//	            OpenZeppelin's ECDSA.recover(toEthSignedMessageHash(digest)) all check it
//	mldsa65   = ML-DSA-65 over the message, context string "proof402-answer/v1"
//	header    Proof402-Signature: keyid=<id>, secp256k1=0x<130 hex>, mldsa65=<base64>
//
// Public keys: GET /.well-known/proof402-keys.json. The secp256k1 key is published as
// its Ethereum address. The key id is the first 16 hex characters of
// SHA-256(address bytes || ML-DSA-65 public key).

import (
	"crypto/ecdsa"
	"crypto/mldsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"

	"github.com/ethereum/go-ethereum/accounts"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

const (
	signDomain    = "proof402-answer/v1"
	signHeader    = "Proof402-Signature"
	signCacheSize = 1024
)

type Signer struct {
	ec      *ecdsa.PrivateKey
	ml      *mldsa.PrivateKey
	KeyID   string
	Address common.Address // the secp256k1 key, as an Ethereum address
	MLPub   []byte

	mu    sync.Mutex
	cache map[[32]byte]string // sha256(message) → header value
	order [][32]byte
}

// NewSigner takes a 64-byte seed: bytes 0–31 are the secp256k1 private key, bytes 32–63
// seed ML-DSA-65 (FIPS 204 ξ).
func NewSigner(seed []byte) (*Signer, error) {
	if len(seed) != 64 {
		return nil, fmt.Errorf("signing seed must be 64 bytes, got %d", len(seed))
	}
	ec, err := crypto.ToECDSA(seed[:32])
	if err != nil {
		return nil, fmt.Errorf("secp256k1 key: %v", err)
	}
	ml, err := mldsa.NewPrivateKey(mldsa.MLDSA65(), seed[32:])
	if err != nil {
		return nil, err
	}
	s := &Signer{ec: ec, ml: ml, Address: crypto.PubkeyToAddress(ec.PublicKey), MLPub: ml.PublicKey().Bytes(), cache: map[[32]byte]string{}}
	id := sha256.Sum256(append(s.Address.Bytes(), s.MLPub...))
	s.KeyID = hex.EncodeToString(id[:8])
	return s, nil
}

// ParseSeed accepts the seed as 128 hex characters (with or without 0x).
func ParseSeed(s string) ([]byte, error) {
	b, err := hex.DecodeString(strings.TrimPrefix(strings.TrimSpace(s), "0x"))
	if err != nil {
		return nil, fmt.Errorf("signing seed: %v", err)
	}
	return b, nil
}

// ethDigest is the hash the secp256k1 signature covers: EIP-191 over keccak256(message).
func ethDigest(msg []byte) []byte { return accounts.TextHash(crypto.Keccak256(msg)) }

func signedMessage(uri string, body []byte) []byte {
	m := make([]byte, 0, len(signDomain)+len(uri)+len(body)+2)
	m = append(m, signDomain...)
	m = append(m, '\n')
	m = append(m, uri...)
	m = append(m, '\n')
	return append(m, body...)
}

// Sign returns the Proof402-Signature header value for an answer to uri. Identical
// answers are signed once: ML-DSA signing costs far more than serving the answer.
func (s *Signer) Sign(uri string, body []byte) (string, error) {
	msg := signedMessage(uri, body)
	key := sha256.Sum256(msg)
	s.mu.Lock()
	if v, ok := s.cache[key]; ok {
		s.mu.Unlock()
		return v, nil
	}
	s.mu.Unlock()

	ecSig, err := crypto.Sign(ethDigest(msg), s.ec)
	if err != nil {
		return "", err
	}
	ecSig[64] += 27
	mlSig, err := s.ml.Sign(nil, msg, &mldsa.Options{Context: signDomain})
	if err != nil {
		return "", err
	}
	v := fmt.Sprintf("keyid=%s, secp256k1=0x%s, mldsa65=%s", s.KeyID,
		hex.EncodeToString(ecSig), base64.StdEncoding.EncodeToString(mlSig))

	s.mu.Lock()
	if _, ok := s.cache[key]; !ok {
		s.cache[key] = v
		s.order = append(s.order, key)
		if len(s.order) > signCacheSize {
			delete(s.cache, s.order[0])
			s.order = s.order[1:]
		}
	}
	s.mu.Unlock()
	return v, nil
}

// KeysDocument is served at /.well-known/proof402-keys.json.
func (s *Signer) KeysDocument() map[string]any {
	return map[string]any{
		"scheme":        "hybrid: secp256k1 ECDSA and ML-DSA-65 (FIPS 204); both sign the same message and both must verify",
		"message":       signDomain + "\\n + request URI + \\n + response body (exact bytes)",
		"secp256k1":     "EIP-191 personal signature over the 32 bytes keccak256(message); recover the signer and compare with the address below",
		"mldsa_context": signDomain,
		"header":        signHeader + ": keyid=<id>, secp256k1=0x<r||s||v>, mldsa65=<base64>",
		"keys": []map[string]any{{
			"keyid":     s.KeyID,
			"secp256k1": s.Address.Hex(),
			"mldsa65":   base64.StdEncoding.EncodeToString(s.MLPub),
		}},
	}
}

// VerifyAnswer checks a Proof402-Signature header against the published keys; both
// signatures must hold.
func VerifyAnswer(signer common.Address, mlPub []byte, header, uri string, body []byte) error {
	parts := map[string]string{}
	for f := range strings.SplitSeq(header, ",") {
		k, v, ok := strings.Cut(strings.TrimSpace(f), "=")
		if ok {
			parts[k] = v
		}
	}
	ecSig, err1 := hex.DecodeString(strings.TrimPrefix(parts["secp256k1"], "0x"))
	mlSig, err2 := base64.StdEncoding.DecodeString(parts["mldsa65"])
	if err1 != nil || err2 != nil || len(ecSig) != 65 || len(mlSig) == 0 {
		return errors.New("malformed signature header")
	}
	msg := signedMessage(uri, body)
	sig := append([]byte{}, ecSig...)
	if sig[64] >= 27 {
		sig[64] -= 27
	}
	pub, err := crypto.SigToPub(ethDigest(msg), sig)
	if err != nil || crypto.PubkeyToAddress(*pub) != signer {
		return errors.New("secp256k1 signature is not from the published signer")
	}
	pk, err := mldsa.NewPublicKey(mldsa.MLDSA65(), mlPub)
	if err != nil {
		return err
	}
	if err := mldsa.Verify(pk, msg, mlSig, &mldsa.Options{Context: signDomain}); err != nil {
		return fmt.Errorf("ml-dsa-65 signature does not verify: %v", err)
	}
	return nil
}
