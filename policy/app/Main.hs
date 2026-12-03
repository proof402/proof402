{-# LANGUAGE OverloadedStrings #-}

-- | proof402-policy — the pure task-spec → policy-hash compiler.
--
-- Usage (run from the policy/ package dir):
--   proof402-policy check               verify the golden vector + live examples
--   proof402-policy compile FILE        compile a task spec → terms + expected hash
--
-- The hash this tool prints is a PREDICTION the buyer can hold the escrow to:
-- the onchain task must carry the identical policy hash, or the task is wrong.
-- The tool never substitutes its own hash for the onchain one.
module Main (main) where

import           Control.Monad               (filterM, unless)
import           qualified Data.Aeson          as A
import           qualified Data.Aeson.Key      as AK
import           qualified Data.Aeson.KeyMap    as KM
import qualified Data.ByteString       as BS
import qualified Data.ByteString.Lazy  as BL
import           Data.List                   (intercalate)
import qualified Data.Text                   as T
import           Numeric                     (showHex)
import           System.Directory            (doesFileExist)
import           System.Environment          (getArgs)
import           System.Exit                 (exitFailure, exitSuccess)
import           System.FilePath             ((</>))
import           System.IO                   (hPutStrLn, stderr)

import           Proof402.Policy

goldenPath, liveAPath, liveBPath :: FilePath
goldenPath = "golden/policy.json"
liveAPath = "examples/live-task-A-basesepolia.json"
liveBPath = "examples/live-task-B-basesepolia.json"

-- | Locate the policy package root whatever the caller's cwd is, so that
-- @cabal run proof402-policy -- check@ works from the repo root as well as
-- from @policy/@. The check is a determinism proof; it must not depend on
-- where it was invoked from.
findPolicyRoot :: IO FilePath
findPolicyRoot = do
    found <- filterM hasGolden [".", "policy", "..", "../policy"]
    pure $ case found of
        (d:_) -> d
        []    -> "."
  where
    hasGolden d = doesFileExist (d </> goldenPath)

main :: IO ()
main = do
    args <- getArgs
    case args of
        ["check"]         -> cmdCheck
        ["compile", path] -> cmdCompile path
        _                 -> usage

usage :: IO ()
usage = do
    hPutStrLn stderr "usage: proof402-policy <check | compile FILE>"
    hPutStrLn stderr "  check       verify the golden vector + live Base Sepolia examples"
    hPutStrLn stderr "  compile F   compile a task spec -> canonical terms + expected hash"
    exitFailure

-- --------------------------------------------------------------------- spec IO

readSpec :: FilePath -> IO A.Value
readSpec path = do
    ok <- doesFileExist path
    unless ok $ do
        hPutStrLn stderr ("no such file: " ++ path)
        exitFailure
    raw <- BL.readFile path
    case A.eitherDecode raw of
        Left err -> do
            hPutStrLn stderr ("JSON parse error in " ++ path ++ ": " ++ err)
            exitFailure
        Right v -> pure v

expectedHashOf :: A.Value -> Maybe String
expectedHashOf (A.Object o) =
    case KM.lookup (AK.fromText "expected_policy_hash") o of
        Just (A.String t) -> Just (T.unpack t)
        _                 -> Nothing
expectedHashOf _ = Nothing

-- ---------------------------------------------------------------------- check

checkFile :: FilePath -> IO Bool
checkFile path = do
    v <- readSpec path
    case parsePolicySpec v of
        Left err -> do
            hPutStrLn stderr (path ++ ": rejected — " ++ show err)
            pure False
        Right p -> do
            let computed = policyHashHex p
            case expectedHashOf v of
                Nothing -> do
                    hPutStrLn stderr (path ++ ": no expected_policy_hash field to check against")
                    pure False
                Just expected
                    | computed == expected -> do
                        putStrLn (path ++ ": PASS (" ++ computed ++ ")")
                        pure True
                    | otherwise -> do
                        hPutStrLn stderr (path ++ ": MISMATCH")
                        hPutStrLn stderr ("  computed: " ++ computed)
                        hPutStrLn stderr ("  expected: " ++ expected)
                        pure False

cmdCheck :: IO ()
cmdCheck = do
    root <- findPolicyRoot
    results <- mapM checkFile [root </> goldenPath, root </> liveAPath, root </> liveBPath]
    if all id results
        then do
            putStrLn ""
            putStrLn "Haskell == Solidity == TypeScript == onchain commitments."
            exitSuccess
        else exitFailure

-- -------------------------------------------------------------------- compile

cmdCompile :: FilePath -> IO ()
cmdCompile path = do
    v <- readSpec path
    case compilePolicySpec v of
        Left err -> do
            hPutStrLn stderr ("spec rejected: " ++ show err)
            hPutStrLn stderr "nothing was created — fix the spec"
            exitFailure
        Right (p, h) -> do
            putStrLn $ intercalate "\n"
                [ "canonical terms (committed pre-execution):"
                , "  version        " ++ show (pVersion p) ++ "   (escrow-controlled)"
                , "  chain_id       " ++ show (pChainId p)
                , "  buyer          " ++ hexOf (pBuyer p)
                , "  seller         " ++ hexOf (pSeller p)
                , "  verifier       " ++ hexOf (pVerifier p)
                , "  target         " ++ hexOf (pTarget p)
                , "  invariant_id   " ++ hexOf (pInvariantId p)
                , "  max_amount     " ++ show (pMaxAmount p) ++ " atomic (6 dp)"
                , "  deadline       " ++ show (pDeadline p)
                , "  salt           " ++ show (pSalt p)
                , ""
                , "expected policy hash: " ++ h
                , ""
                , "Hold the escrow to this: the onchain TaskCreated event must"
                , "carry the identical hash — never substitute this value for it."
                ]
            case expectedHashOf v of
                Nothing -> pure ()
                Just expected
                    | expected == h -> putStrLn "MATCHES expected_policy_hash in the spec"
                    | otherwise -> do
                        hPutStrLn stderr ("MISMATCH: spec expected " ++ expected)
                        exitFailure

hexOf :: BS.ByteString -> String
hexOf b =
    "0x" ++ concatMap (pad2 . (`showHex` "")) (BS.unpack b)
  where
    pad2 s = replicate (2 - length s) '0' ++ s
