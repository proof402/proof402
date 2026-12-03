{-# LANGUAGE OverloadedStrings #-}

-- | Proof402 policy compiler — the pure commitment layer.
--
-- The escrow computes  policyHash = keccak256(abi.encode(Policy))  ONCHAIN.
-- This module derives the SAME hash independently from a task specification:
-- pure functions, no I/O, no state — determinism is the point.
--
-- The canonical encoding is pinned in three places (Solidity
-- 'contracts/src/Proof402Types.sol', TypeScript 'agents/src/policy.ts', and
-- here), bound together by the golden vector 'policy/golden/policy.json' and
-- the live Base Sepolia task receipts.
module Proof402.Policy
    ( Policy (..)
    , PolicyError (..)
    , parsePolicySpec
    , encodePolicy
    , policyHashHex
    , compilePolicySpec
    ) where

import           Control.Monad           (unless)
import           qualified Data.Aeson      as A
import           qualified Data.Aeson.Key   as AK
import           qualified Data.Aeson.KeyMap as KM
import           Data.Bits                (shiftR, (.&.))
import qualified Data.ByteString         as BS
import           Data.Char                (digitToInt, isHexDigit)
import           Data.Scientific         (base10Exponent, coefficient)
import           Data.Text                (Text)
import qualified Data.Text               as T
import           Data.Word                (Word8)
import           Numeric                  (showHex)

import           Proof402.Keccak          (keccak256)

-- | The committed policy. Field order is part of the encoding — do not reorder.
data Policy = Policy
    { pVersion     :: Integer       -- ^ uint16, escrow-controlled (always 1)
    , pChainId     :: Integer       -- ^ uint64, escrow-controlled
    , pBuyer       :: BS.ByteString -- ^ 20 bytes
    , pSeller      :: BS.ByteString -- ^ 20 bytes
    , pVerifier    :: BS.ByteString -- ^ 20 bytes
    , pTarget      :: BS.ByteString -- ^ 20 bytes
    , pInvariantId :: BS.ByteString -- ^ 32 bytes
    , pMaxAmount   :: Integer       -- ^ uint256, atomic units (6 dp)
    , pDeadline    :: Integer       -- ^ uint64, unix seconds
    , pSalt        :: Integer       -- ^ uint256
    }
    deriving (Eq, Show)

data PolicyError
    = MissingField Text
    | NonInteger Text
    | BadAddress Text
    | BadInvariant Text
    | RangeError Text Integer Integer Integer -- ^ field, min, max, actual
    deriving (Eq, Show)

-- ---------------------------------------------------------------- spec input

-- | Parse and validate a JSON task specification. Integer token units only —
-- floating point is rejected so amounts can never drift through rounding.
-- 'version' is injected (exactly like the escrow does), never taken from input.
parsePolicySpec :: A.Value -> Either PolicyError Policy
parsePolicySpec (A.Object o) = do
    chainId   <- intField  o "chain_id"      1 (2 ^ (64 :: Int) - 1)
    buyer     <- addrField o "buyer"
    seller    <- addrField o "seller"
    verifier  <- addrField o "verifier"
    target    <- addrField o "target"
    invariant <- bytes32Field o "invariant_id"
    maxAmount <- intField  o "max_amount"    1 (2 ^ (256 :: Int) - 1)
    deadline  <- intField  o "deadline"     1 (2 ^ (64 :: Int) - 1)
    salt      <- intField  o "salt"         0 (2 ^ (256 :: Int) - 1)
    pure Policy
        { pVersion = 1
        , pChainId = chainId
        , pBuyer = buyer
        , pSeller = seller
        , pVerifier = verifier
        , pTarget = target
        , pInvariantId = invariant
        , pMaxAmount = maxAmount
        , pDeadline = deadline
        , pSalt = salt
        }
parsePolicySpec _ = Left (MissingField "object root")

field :: A.Object -> Text -> Either PolicyError A.Value
field o k =
    case KM.lookup (AK.fromText k) o of
        Just v  -> Right v
        Nothing -> Left (MissingField k)

-- | Integer in [lo, hi]; scientific values with fractional parts are rejected.
intField :: A.Object -> Text -> Integer -> Integer -> Either PolicyError Integer
intField o k lo hi = do
    v <- field o k
    n <- case v of
        A.Number s -> case sciInteger s of
            Just i  -> Right i
            Nothing -> Left (NonInteger k)
        _ -> Left (NonInteger k)
    unless (n >= lo && n <= hi) $
        Left (RangeError k lo hi n)
    Right n
  where
    -- coefficient :: Integer; reject negative decimal exponents (non-integers)
    sciInteger s =
        let e = base10Exponent s
        in if e >= 0 then Just (coefficient s * 10 ^ e) else Nothing

addrField :: A.Object -> Text -> Either PolicyError BS.ByteString
addrField o k = do
    v <- field o k
    txt <- case v of
        A.String t -> Right (T.toLower t)
        _          -> Left (BadAddress k)
    unless (T.isPrefixOf "0x" txt && T.length txt == 42 && T.all isHexDigit (T.drop 2 txt)) $
        Left (BadAddress (k <> ": not a 0x + 40-hex address"))
    Right (hexToBS (T.unpack (T.drop 2 txt)))

bytes32Field :: A.Object -> Text -> Either PolicyError BS.ByteString
bytes32Field o k = do
    v <- field o k
    txt <- case v of
        A.String t -> Right (T.toLower t)
        _          -> Left (BadInvariant k)
    unless (T.isPrefixOf "0x" txt && T.length txt == 66 && T.all isHexDigit (T.drop 2 txt)) $
        Left (BadInvariant (k <> ": not a 0x + 64-hex value"))
    Right (hexToBS (T.unpack (T.drop 2 txt)))

-- ------------------------------------------------------------ canonical bytes

-- | One 32-byte big-endian word for an unsigned integer.
word256 :: Integer -> BS.ByteString
word256 n = BS.pack [ fromIntegral ((n `shiftR` (i * 8)) .&. 0xff) | i' <- [0 .. 31], let i = 31 - i' ]

-- | A 20-byte address, left-padded to one word (Solidity address encoding).
addrWord :: BS.ByteString -> BS.ByteString
addrWord a = BS.concat [BS.replicate 12 0, a]

-- | keccak256(abi.encode(Policy)) — 10 words, field order fixed.
encodePolicy :: Policy -> BS.ByteString
encodePolicy p = BS.concat
    [ word256 (pVersion p)
    , word256 (pChainId p)
    , addrWord (pBuyer p)
    , addrWord (pSeller p)
    , addrWord (pVerifier p)
    , addrWord (pTarget p)
    , pInvariantId p
    , word256 (pMaxAmount p)
    , word256 (pDeadline p)
    , word256 (pSalt p)
    ]

-- | The commitment, as a 0x-prefixed lowercase hex string.
policyHashHex :: Policy -> String
policyHashHex p =
    "0x" ++ concatMap (pad2 . (`showHex` "")) (BS.unpack (keccak256 (encodePolicy p)))
  where
    pad2 s = replicate (2 - length s) '0' ++ s

-- | Parse + compile: the full pure pipeline from spec to commitment.
compilePolicySpec :: A.Value -> Either PolicyError (Policy, String)
compilePolicySpec v = (\p -> (p, policyHashHex p)) <$> parsePolicySpec v

-- ------------------------------------------------------------------ helpers

hexToBS :: String -> BS.ByteString
hexToBS s = BS.pack (map (uncurry nibbles) (pairs s))
  where
    pairs (a : b : rest) = (a, b) : pairs rest
    pairs [_]            = [('0', '0')]
    pairs []             = []
    nibbles hi lo = fromIntegral (digitToInt hi * 16 + digitToInt lo) :: Word8
