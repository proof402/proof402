{-# LANGUAGE OverloadedStrings #-}

-- | Proof402 policy compiler test suite.
--
-- Covers the adopted extension-guide requirements: the canonical golden vector,
-- LIVE onchain tasks, a mutation vector for every committed field, integer
-- boundary values, and malformed-spec rejection. Run from the policy/ dir:
--   cabal test
module Main (main) where

import           Control.Monad               (forM)
import           qualified Data.Aeson          as A
import           qualified Data.Aeson.Key      as AK
import           qualified Data.Aeson.KeyMap    as KM
import qualified Data.ByteString             as BS
import qualified Data.ByteString.Char8       as BC
import qualified Data.ByteString.Lazy        as BL
import           Data.Text                   (Text)
import qualified Data.Text                   as T
import           Numeric                     (showHex)
import           System.Exit                 (ExitCode (..), exitWith)
import           Test.HUnit

import           Proof402.Policy

goldenPath, liveAPath, liveBPath :: FilePath
goldenPath = "golden/policy.json"
liveAPath = "examples/live-task-A-basesepolia.json"
liveBPath = "examples/live-task-B-basesepolia.json"

goldenHash :: String
goldenHash = "0x05e2731b95c82a25bde635cd6713c66ef617002af2c14678cf779e45275a4a3a"

-- --------------------------------------------------------------------- helpers

loadValue :: FilePath -> IO A.Value
loadValue path = do
    raw <- BL.readFile path
    case A.eitherDecode raw of
        Left err -> error (path ++ ": " ++ err)
        Right v -> pure v

-- Hash of a spec that is EXPECTED to parse; errors fail the test loudly.
hashOf :: A.Value -> String
hashOf v = case parsePolicySpec v of
    Left err -> error ("unexpected parse failure: " ++ show err)
    Right p  -> policyHashHex p

setK :: Text -> A.Value -> A.Value -> A.Value
setK k val (A.Object o) = A.Object (KM.insert (AK.fromText k) val o)
setK _ _ v = v

delK :: Text -> A.Value -> A.Value
delK k (A.Object o) = A.Object (KM.delete (AK.fromText k) o)
delK _ v = v

hexOf :: BS.ByteString -> String
hexOf b = "0x" ++ concatMap (pad2 . (`showHex` "")) (BS.unpack b)
  where pad2 s = replicate (2 - length s) '0' ++ s

-- ----------------------------------------------------------------------- tests

goldenTests :: FilePath -> Test
goldenTests path = test
    [ "golden vector matches all three implementations" ~: do
        v <- loadValue path
        hashOf v @?= goldenHash
    , "golden encoding is exactly 10 words" ~: do
        v <- loadValue path
        case parsePolicySpec v of
            Left err -> assertFailure (show err)
            Right p  -> BS.length (encodePolicy p) @?= 320
    ]

liveTests :: Test
liveTests = test
    [ "live task A reproduces the onchain policy hash" ~: do
        v <- loadValue liveAPath
        let expected = expectedHash v
        expected @?= Just "0xc6205d43b5eaebc3bcc783043f6e25e3e36eecfbb0051d7080b927faac35970b"
        hashOf v @?= fromMaybeFail expected
    , "live task B reproduces the onchain policy hash" ~: do
        v <- loadValue liveBPath
        let expected = expectedHash v
        expected @?= Just "0x382f9327e90fb86715b4fac6cccdab5f0942cadcae06031bfb3e31c17a8fbf9f"
        hashOf v @?= fromMaybeFail expected
    ]
  where
    expectedHash (A.Object o) =
        case KM.lookup (AK.fromText "expected_policy_hash") o of
            Just (A.String t) -> Just (T.unpack t)
            _                 -> Nothing
    expectedHash _ = Nothing
    fromMaybeFail (Just x) = x
    fromMaybeFail Nothing  = error "missing expected_policy_hash"

mutationTests :: FilePath -> Test
mutationTests path = test
    [ "every committed-field mutation changes the hash" ~: do
        base <- loadValue path
        let h0 = hashOf base
        mutations <- forM (mutationSet base) $ \(name, v) ->
            pure (name, hashOf v)
        let unchanged = [name | (name, h) <- mutations, h == h0]
        unchanged @?= []
    ]
  where
    mutationSet base =
        [ ("seller", setK "seller" (A.String "0x0000000000000000000000000000000000000009") base)
        , ("buyer", setK "buyer" (A.String "0x000000000000000000000000000000000000000a") base)
        , ("verifier", setK "verifier" (A.String "0x000000000000000000000000000000000000000b") base)
        , ("target", setK "target" (A.String "0x000000000000000000000000000000000000000c") base)
        , ("invariant_id", setK "invariant_id"
            (A.String "0x000000000000000000000000000000000000000000000000000000000000feed") base)
        , ("chain_id", setK "chain_id" (A.Number 31338) base)
        , ("max_amount", setK "max_amount" (A.Number 6000000) base)
        , ("deadline", setK "deadline" (A.Number 1796325838) base)
        , ("salt", setK "salt" (A.Number 43) base)
        ]

boundaryTests :: FilePath -> Test
boundaryTests path = test
    [ "max_amount = 2^256-1 is valid" ~: do
        base <- loadValue path
        case parsePolicySpec (setK "max_amount" (bigNumber (2 ^ (256 :: Int) - 1)) base) of
            Left err -> assertFailure (show err)
            Right p  -> BS.length (encodePolicy p) @?= 320
    , "deadline = 2^64-1 is valid" ~: do
        base <- loadValue path
        case parsePolicySpec (setK "deadline" (bigNumber (2 ^ (64 :: Int) - 1)) base) of
            Left err -> assertFailure (show err)
            Right _  -> pure ()
    , "salt = 0 is valid" ~: do
        base <- loadValue path
        case parsePolicySpec (setK "salt" (A.Number 0) base) of
            Left err -> assertFailure (show err)
            Right _  -> pure ()
    ]
  where
    -- Integer literals beyond Double precision must travel as exact JSON numbers.
    bigNumber :: Integer -> A.Value
    bigNumber n =
        case A.eitherDecode (BL.fromStrict (BC.pack (show n))) of
            Right v -> v
            Left e  -> error e

malformedTests :: FilePath -> Test
malformedTests path = test
    [ "max_amount = 0 is rejected (escrow requires > 0)" ~: do
        base <- loadValue path
        case parsePolicySpec (setK "max_amount" (A.Number 0) base) of
            Left (RangeError "max_amount" 1 _ 0) -> pure ()
            other -> assertFailure ("expected RangeError, got " ++ show other)
    , "floating-point amount is rejected (integer units only)" ~: do
        base <- loadValue path
        case parsePolicySpec (setK "max_amount" (A.Number 1.5) base) of
            Left (NonInteger "max_amount") -> pure ()
            other -> assertFailure ("expected NonInteger, got " ++ show other)
    , "malformed address is rejected" ~: do
        base <- loadValue path
        case parsePolicySpec (setK "seller" (A.String "0x123") base) of
            Left (BadAddress _) -> pure ()
            other -> assertFailure ("expected BadAddress, got " ++ show other)
    , "missing field is rejected" ~: do
        base <- loadValue path
        case parsePolicySpec (delK "deadline" base) of
            Left (MissingField "deadline") -> pure ()
            other -> assertFailure ("expected MissingField, got " ++ show other)
    , "wrong-length invariant is rejected" ~: do
        base <- loadValue path
        case parsePolicySpec (setK "invariant_id" (A.String "0xbeef") base) of
            Left (BadInvariant _) -> pure ()
            other -> assertFailure ("expected BadInvariant, got " ++ show other)
    ]

main :: IO ()
main = do
    let path = goldenPath
    counts <- runTestTT $ test
        [ TestLabel "golden" (goldenTests path)
        , TestLabel "live" liveTests
        , TestLabel "mutations" (mutationTests path)
        , TestLabel "boundaries" (boundaryTests path)
        , TestLabel "malformed" (malformedTests path)
        ]
    putStrLn (show counts)
    if errors counts + failures counts == 0
        then exitWith ExitSuccess
        else exitWith (ExitFailure 1)
