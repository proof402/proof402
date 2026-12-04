# Proof402 native: keccak-256 and the policy (terms) hash in portable C11.
CC      ?= cc
WARN     = -std=c11 -Wall -Wextra -Wpedantic -Werror -Wconversion -Wsign-conversion -Wshadow -Wcast-qual -Wstrict-prototypes
CFLAGS  ?= -O2
HARDEN   = -D_FORTIFY_SOURCE=2 -fstack-protector-strong
SAN      = -O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer -fno-sanitize-recover=all
SRC      = keccak.c policy.c

.PHONY: all test fuzz clean
all: proof402-hash

proof402-hash: proof402_hash.c $(SRC) keccak.h policy.h
	$(CC) $(WARN) $(CFLAGS) $(HARDEN) -o $@ proof402_hash.c $(SRC)

test: $(SRC) test.c proof402_hash.c keccak.h policy.h
	$(CC) $(WARN) $(SAN) -o test-san test.c $(SRC) && ./test-san
	$(CC) $(WARN) $(SAN) -o proof402-hash-san proof402_hash.c $(SRC)
	printf '1 31337 0x0000000000000000000000000000000000000001 0x0000000000000000000000000000000000000002 0x0000000000000000000000000000000000000003 0x0000000000000000000000000000000000000004 0xbeef00000000000000000000000000000000000000000000000000000000beef 5000000 1764822000 42\nbad\n' \
	  | ./proof402-hash-san --batch | diff - expected-batch.txt

# Needs clang with libFuzzer: Linux clang, or Homebrew's on macOS
# (make fuzz FUZZ_CC=$(brew --prefix llvm)/bin/clang). FUZZ_SECONDS bounds the run.
FUZZ_CC      ?= clang
FUZZ_SECONDS ?= 60
fuzz: fuzz.c $(SRC)
	$(FUZZ_CC) -std=c11 -g -O1 -fsanitize=fuzzer,address,undefined -fno-sanitize-recover=all -o fuzz-policy fuzz.c $(SRC)
	mkdir -p fuzz-corpus
	cp corpus/* fuzz-corpus/
	./fuzz-policy -max_total_time=$(FUZZ_SECONDS) -max_len=1024 -print_final_stats=1 fuzz-corpus

clean:
	rm -rf proof402-hash proof402-hash-san test-san fuzz-policy *.dSYM
