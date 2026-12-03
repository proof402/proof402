{-# LANGUAGE ScopedTypeVariables #-}

-- | Pure Haskell keccak256 (EVM-standard, NOT SHA3-256 — different padding byte).
-- Implemented in-source to keep the commitment layer at zero external crypto
-- dependencies: the code that computes the commitment IS the commitment.
--
-- Rate: 136 bytes (1088 bits). Padding: 0x01 (EVM) not 0x06 (SHA3). Output: 32 bytes.
module Proof402.Keccak (keccak256) where

import           Data.Bits     (shiftR, shiftL, xor, (.&.), (.|.), complement, rotateL)
import           Data.List     (foldl')
import           Data.Word     (Word64, Word8)
import qualified Data.ByteString as BS

rate :: Int
rate = 136

-- Round constants
rcs :: [Word64]
rcs =
    [ 0x0000000000000001, 0x0000000000008082, 0x800000000000808a, 0x8000000080008000
    , 0x000000000000808b, 0x0000000080000001, 0x8000000080008081, 0x8000000000008009
    , 0x000000000000008a, 0x0000000000000088, 0x0000000080008009, 0x000000008000000a
    , 0x000000008000808b, 0x800000000000008b, 0x8000000000008089, 0x8000000000008003
    , 0x8000000000008002, 0x8000000000000080, 0x000000000000800a, 0x800000008000000a
    , 0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008
    ]

-- Rotation offsets indexed by x*5+y
rotOff :: Int -> Int
rotOff i = rOfs !! i
  where
    rOfs = [ 0,  1, 62, 28, 27
           , 36, 44,  6, 55, 20
           ,  3, 10, 43, 25, 39
           , 41, 45, 15, 21,  8
           , 18,  2, 61, 56, 14
           ]

-- List helpers (25-element state)
get :: [a] -> Int -> a
get lst i = lst !! i

set :: Int -> a -> [a] -> [a]
set i v lst = take i lst ++ [v] ++ drop (i + 1) lst

-- Lane index: x*5+y where x is the column, y is the row
lane :: Int -> Int -> Int
lane x y = 5 * y + x

-- θ (theta) step: C[x] = A[x,0]⊕...⊕A[x,4]; D[x] = C[x-1] ⊕ rot1(C[x+1]);
-- A[x,y] = A[x,y] ⊕ D[x]
theta :: [Word64] -> [Word64]
theta s =
    [ (get s (lane x y)) `xor` (d !! x)
    | y <- [0..4], x <- [0..4]
    ]
  where
    c = [ foldl' xor 0 [get s (lane x y) | y <- [0..4]] | x <- [0..4] ]
    d = [ (c !! ((x + 4) `mod` 5)) `xor` rotateL (c !! ((x + 1) `mod` 5)) 1
        | x <- [0..4] ]

-- ρ (rho) + π (pi) step combined:
-- B[y, (2x+3y) mod 5] = rot(A[x,y], r[x,y])
-- For output position (x', y'): x' = y, y' = (2x + 3y) mod 5
-- Given x'=y and y', we can find x: x = (3*y' + x') mod 5 (verified: inverse of 2 mod 5 is 3)
rhoPi :: [Word64] -> [Word64]
rhoPi s = result
  where
    result = [ getVal x' y' | y' <- [0..4], x' <- [0..4] ]
    getVal x' y' =
        let x = (3 * y' + x') `mod` 5  -- inverse of 2 mod 5 is 3
            y = x'
            inIdx = lane x y
            rotated = rotateL (get s inIdx) (fromIntegral (rotOff (lane x y)))
        in rotated

-- χ (chi) step: A[x,y] = B[x,y] ⊕ ((¬B[x+1,y]) & B[x+2,y])
chi :: [Word64] -> [Word64]
chi s =
    [ a `xor` ((complement b) .&. c)
    | y <- [0..4], x <- [0..4]
    , let a = get s (lane x y)
          b = get s (lane ((x + 1) `mod` 5) y)
          c = get s (lane ((x + 2) `mod` 5) y)
    ]

-- ι (iota) step: A[0,0] ⊕= rc
iota :: Word64 -> [Word64] -> [Word64]
iota rc s = set 0 (get s 0 `xor` rc) s

-- One round
keccakRound :: Word64 -> [Word64] -> [Word64]
keccakRound rc = iota rc . chi . rhoPi . theta

-- Full 24-round permutation
keccakF :: [Word64] -> [Word64]
keccakF s = foldl' (\acc rc -> keccakRound rc acc) s rcs

-- Byte <-> lane conversions (little-endian)
bytesToLanes :: BS.ByteString -> [Word64]
bytesToLanes b =
    [ wordFromLE (BS.take 8 (BS.drop (i * 8) b)) | i <- [0..16] ]
  where
    wordFromLE w =
        sum [ fromIntegral byte `shiftL` (8 * i) | (i, byte) <- zip [0..7] (BS.unpack w) ]

lanesToBytes :: [Word64] -> BS.ByteString
lanesToBytes ls =
    BS.pack $ concatMap wordToLE (take 4 ls)
  where
    wordToLE :: Word64 -> [Word8]
    wordToLE w = [fromIntegral (w `shiftR` (8 * i)) | i <- [0..7]]

-- Absorb a block into the state
absorbBlock :: [Word64] -> BS.ByteString -> [Word64]
absorbBlock s block =
    zipWith xor s (lanes <> replicate 8 0)
  where
    lanes = bytesToLanes block

-- Pad input with EVM keccak padding (0x01, not SHA3's 0x06)
padInput :: BS.ByteString -> [BS.ByteString]
padInput input =
    let n = BS.length input
        remBytes = n `mod` rate
        -- Always append padding, even if input is exactly a multiple of rate
        paddedLen =
            if remBytes == 0
                then n + rate
                else n + (rate - remBytes)
        -- Build the padded input
        p =
            if remBytes == rate - 1
                -- Pad byte and 0x80 are the same byte position: 0x01 | 0x80 = 0x81
                then BS.concat [input, BS.pack [0x81], BS.replicate (paddedLen - n - 1) 0]
                -- Normal case: pad byte 0x01, then zeros, then 0x80 at end
                else BS.concat [input, BS.pack [0x01], BS.replicate (paddedLen - n - 2) 0, BS.pack [0x80]]
    in chunksOf rate p
  where
    chunksOf sz bs
        | BS.null bs = []
        | otherwise = BS.take sz bs : chunksOf sz (BS.drop sz bs)

-- Main keccak256 function — sponge: absorb each block, permute, then squeeze
keccak256 :: BS.ByteString -> BS.ByteString
keccak256 input =
    let blocks = padInput input
        state = foldl' (\s block -> keccakF (absorbBlock s block)) (replicate 25 0) blocks
    in lanesToBytes state
