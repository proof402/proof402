// Code generated - DO NOT EDIT.
// This file is a generated binding and any manual changes will be lost.

package bindings

import (
	"context"
	"errors"
	"math/big"
	"strings"
	"time"

	ethereum "github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/accounts/abi/bind"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/event"
)

// Reference imports to suppress errors if they are not otherwise used.
var (
	_ = errors.New
	_ = big.NewInt
	_ = strings.NewReader
	_ = ethereum.NotFound
	_ = bind.Bind
	_ = common.Big1
	_ = types.BloomLookup
	_ = event.NewSubscription
	_ = abi.ConvertType
	_ = time.Tick
	_ = context.Background
)

// Proof402TypesPolicy is an auto generated low-level Go binding around an user-defined struct.
type Proof402TypesPolicy struct {
	Version     uint16
	ChainId     uint64
	Buyer       common.Address
	Seller      common.Address
	Verifier    common.Address
	Target      common.Address
	InvariantId [32]byte
	MaxAmount   *big.Int
	Deadline    uint64
	Salt        *big.Int
}

// Proof402EscrowMetaData contains all meta data concerning the Proof402Escrow contract.
var Proof402EscrowMetaData = &bind.MetaData{
	ABI: "[{\"type\":\"constructor\",\"inputs\":[{\"name\":\"token_\",\"type\":\"address\",\"internalType\":\"contractIERC20\"},{\"name\":\"treasury_\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"firstTaskId_\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"nonpayable\"},{\"type\":\"function\",\"name\":\"FEE_BPS\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint16\",\"internalType\":\"uint16\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"MAX_ATTEMPTS\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint16\",\"internalType\":\"uint16\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"POLICY_VERSION\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint16\",\"internalType\":\"uint16\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"VERIFY_GAS_CAP\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint32\",\"internalType\":\"uint32\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"accruedFees\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"attemptsBy\",\"inputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"},{\"name\":\"\",\"type\":\"address\",\"internalType\":\"address\"}],\"outputs\":[{\"name\":\"\",\"type\":\"uint16\",\"internalType\":\"uint16\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"createTask\",\"inputs\":[{\"name\":\"p\",\"type\":\"tuple\",\"internalType\":\"structProof402Types.Policy\",\"components\":[{\"name\":\"version\",\"type\":\"uint16\",\"internalType\":\"uint16\"},{\"name\":\"chainId\",\"type\":\"uint64\",\"internalType\":\"uint64\"},{\"name\":\"buyer\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"seller\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"verifier\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"target\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"invariantId\",\"type\":\"bytes32\",\"internalType\":\"bytes32\"},{\"name\":\"maxAmount\",\"type\":\"uint256\",\"internalType\":\"uint256\"},{\"name\":\"deadline\",\"type\":\"uint64\",\"internalType\":\"uint64\"},{\"name\":\"salt\",\"type\":\"uint256\",\"internalType\":\"uint256\"}]}],\"outputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"nonpayable\"},{\"type\":\"function\",\"name\":\"nextTaskId\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"openObligations\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"reclaim\",\"inputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"outputs\":[],\"stateMutability\":\"nonpayable\"},{\"type\":\"function\",\"name\":\"solvencyShortfall\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"submitEvidence\",\"inputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"internalType\":\"uint256\"},{\"name\":\"evidence\",\"type\":\"bytes\",\"internalType\":\"bytes\"}],\"outputs\":[{\"name\":\"passed\",\"type\":\"bool\",\"internalType\":\"bool\"}],\"stateMutability\":\"nonpayable\"},{\"type\":\"function\",\"name\":\"taskState\",\"inputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"outputs\":[{\"name\":\"\",\"type\":\"uint8\",\"internalType\":\"enumProof402Types.TaskState\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"tasks\",\"inputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"outputs\":[{\"name\":\"policy\",\"type\":\"tuple\",\"internalType\":\"structProof402Types.Policy\",\"components\":[{\"name\":\"version\",\"type\":\"uint16\",\"internalType\":\"uint16\"},{\"name\":\"chainId\",\"type\":\"uint64\",\"internalType\":\"uint64\"},{\"name\":\"buyer\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"seller\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"verifier\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"target\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"invariantId\",\"type\":\"bytes32\",\"internalType\":\"bytes32\"},{\"name\":\"maxAmount\",\"type\":\"uint256\",\"internalType\":\"uint256\"},{\"name\":\"deadline\",\"type\":\"uint64\",\"internalType\":\"uint64\"},{\"name\":\"salt\",\"type\":\"uint256\",\"internalType\":\"uint256\"}]},{\"name\":\"policyHash\",\"type\":\"bytes32\",\"internalType\":\"bytes32\"},{\"name\":\"state\",\"type\":\"uint8\",\"internalType\":\"enumProof402Types.TaskState\"},{\"name\":\"attemptCount\",\"type\":\"uint16\",\"internalType\":\"uint16\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"token\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"address\",\"internalType\":\"contractIERC20\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"treasury\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"address\",\"internalType\":\"address\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"voidTask\",\"inputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"outputs\":[],\"stateMutability\":\"nonpayable\"},{\"type\":\"function\",\"name\":\"withdrawFees\",\"inputs\":[],\"outputs\":[],\"stateMutability\":\"nonpayable\"},{\"type\":\"event\",\"name\":\"EvidenceSubmitted\",\"inputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"indexed\":true,\"internalType\":\"uint256\"},{\"name\":\"evidenceHash\",\"type\":\"bytes32\",\"indexed\":true,\"internalType\":\"bytes32\"},{\"name\":\"attempt\",\"type\":\"uint256\",\"indexed\":false,\"internalType\":\"uint256\"},{\"name\":\"passed\",\"type\":\"bool\",\"indexed\":false,\"internalType\":\"bool\"}],\"anonymous\":false},{\"type\":\"event\",\"name\":\"FeesWithdrawn\",\"inputs\":[{\"name\":\"treasury\",\"type\":\"address\",\"indexed\":true,\"internalType\":\"address\"},{\"name\":\"amount\",\"type\":\"uint256\",\"indexed\":false,\"internalType\":\"uint256\"}],\"anonymous\":false},{\"type\":\"event\",\"name\":\"TaskCaptured\",\"inputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"indexed\":true,\"internalType\":\"uint256\"},{\"name\":\"seller\",\"type\":\"address\",\"indexed\":true,\"internalType\":\"address\"},{\"name\":\"payout\",\"type\":\"uint256\",\"indexed\":false,\"internalType\":\"uint256\"},{\"name\":\"fee\",\"type\":\"uint256\",\"indexed\":false,\"internalType\":\"uint256\"}],\"anonymous\":false},{\"type\":\"event\",\"name\":\"TaskCreated\",\"inputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"indexed\":true,\"internalType\":\"uint256\"},{\"name\":\"policy\",\"type\":\"tuple\",\"indexed\":false,\"internalType\":\"structProof402Types.Policy\",\"components\":[{\"name\":\"version\",\"type\":\"uint16\",\"internalType\":\"uint16\"},{\"name\":\"chainId\",\"type\":\"uint64\",\"internalType\":\"uint64\"},{\"name\":\"buyer\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"seller\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"verifier\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"target\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"invariantId\",\"type\":\"bytes32\",\"internalType\":\"bytes32\"},{\"name\":\"maxAmount\",\"type\":\"uint256\",\"internalType\":\"uint256\"},{\"name\":\"deadline\",\"type\":\"uint64\",\"internalType\":\"uint64\"},{\"name\":\"salt\",\"type\":\"uint256\",\"internalType\":\"uint256\"}]},{\"name\":\"policyHash\",\"type\":\"bytes32\",\"indexed\":false,\"internalType\":\"bytes32\"}],\"anonymous\":false},{\"type\":\"event\",\"name\":\"TaskReclaimed\",\"inputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"indexed\":true,\"internalType\":\"uint256\"},{\"name\":\"buyer\",\"type\":\"address\",\"indexed\":true,\"internalType\":\"address\"},{\"name\":\"amount\",\"type\":\"uint256\",\"indexed\":false,\"internalType\":\"uint256\"}],\"anonymous\":false},{\"type\":\"event\",\"name\":\"TaskVoided\",\"inputs\":[{\"name\":\"taskId\",\"type\":\"uint256\",\"indexed\":true,\"internalType\":\"uint256\"},{\"name\":\"buyer\",\"type\":\"address\",\"indexed\":true,\"internalType\":\"address\"},{\"name\":\"amount\",\"type\":\"uint256\",\"indexed\":false,\"internalType\":\"uint256\"}],\"anonymous\":false}]",
}

// Proof402EscrowABI is the input ABI used to generate the binding from.
// Deprecated: Use Proof402EscrowMetaData.ABI instead.
var Proof402EscrowABI = Proof402EscrowMetaData.ABI

// Proof402Escrow is an auto generated Go binding around an Ethereum contract.
type Proof402Escrow struct {
	Proof402EscrowCaller     // Read-only binding to the contract
	Proof402EscrowTransactor // Write-only binding to the contract
	Proof402EscrowFilterer   // Log filterer for contract events
}

// Proof402EscrowCaller is an auto generated read-only Go binding around an Ethereum contract.
type Proof402EscrowCaller struct {
	contract *bind.BoundContract // Generic contract wrapper for the low level calls
}

// Proof402EscrowTransactor is an auto generated write-only Go binding around an Ethereum contract.
type Proof402EscrowTransactor struct {
	contract *bind.BoundContract // Generic contract wrapper for the low level calls
}

// Proof402EscrowFilterer is an auto generated log filtering Go binding around an Ethereum contract events.
type Proof402EscrowFilterer struct {
	contract *bind.BoundContract // Generic contract wrapper for the low level calls
}

// Proof402EscrowSession is an auto generated Go binding around an Ethereum contract,
// with pre-set call and transact options.
type Proof402EscrowSession struct {
	Contract     *Proof402Escrow   // Generic contract binding to set the session for
	CallOpts     bind.CallOpts     // Call options to use throughout this session
	TransactOpts bind.TransactOpts // Transaction auth options to use throughout this session
}

// Proof402EscrowCallerSession is an auto generated read-only Go binding around an Ethereum contract,
// with pre-set call options.
type Proof402EscrowCallerSession struct {
	Contract *Proof402EscrowCaller // Generic contract caller binding to set the session for
	CallOpts bind.CallOpts         // Call options to use throughout this session
}

// Proof402EscrowTransactorSession is an auto generated write-only Go binding around an Ethereum contract,
// with pre-set transact options.
type Proof402EscrowTransactorSession struct {
	Contract     *Proof402EscrowTransactor // Generic contract transactor binding to set the session for
	TransactOpts bind.TransactOpts         // Transaction auth options to use throughout this session
}

// Proof402EscrowRaw is an auto generated low-level Go binding around an Ethereum contract.
type Proof402EscrowRaw struct {
	Contract *Proof402Escrow // Generic contract binding to access the raw methods on
}

// Proof402EscrowCallerRaw is an auto generated low-level read-only Go binding around an Ethereum contract.
type Proof402EscrowCallerRaw struct {
	Contract *Proof402EscrowCaller // Generic read-only contract binding to access the raw methods on
}

// Proof402EscrowTransactorRaw is an auto generated low-level write-only Go binding around an Ethereum contract.
type Proof402EscrowTransactorRaw struct {
	Contract *Proof402EscrowTransactor // Generic write-only contract binding to access the raw methods on
}

// NewProof402Escrow creates a new instance of Proof402Escrow, bound to a specific deployed contract.
func NewProof402Escrow(address common.Address, backend bind.ContractBackend) (*Proof402Escrow, error) {
	contract, err := bindProof402Escrow(address, backend, backend, backend)
	if err != nil {
		return nil, err
	}
	return &Proof402Escrow{Proof402EscrowCaller: Proof402EscrowCaller{contract: contract}, Proof402EscrowTransactor: Proof402EscrowTransactor{contract: contract}, Proof402EscrowFilterer: Proof402EscrowFilterer{contract: contract}}, nil
}

// NewProof402EscrowCaller creates a new read-only instance of Proof402Escrow, bound to a specific deployed contract.
func NewProof402EscrowCaller(address common.Address, caller bind.ContractCaller) (*Proof402EscrowCaller, error) {
	contract, err := bindProof402Escrow(address, caller, nil, nil)
	if err != nil {
		return nil, err
	}
	return &Proof402EscrowCaller{contract: contract}, nil
}

// NewProof402EscrowTransactor creates a new write-only instance of Proof402Escrow, bound to a specific deployed contract.
func NewProof402EscrowTransactor(address common.Address, transactor bind.ContractTransactor) (*Proof402EscrowTransactor, error) {
	contract, err := bindProof402Escrow(address, nil, transactor, nil)
	if err != nil {
		return nil, err
	}
	return &Proof402EscrowTransactor{contract: contract}, nil
}

// NewProof402EscrowFilterer creates a new log filterer instance of Proof402Escrow, bound to a specific deployed contract.
func NewProof402EscrowFilterer(address common.Address, filterer bind.ContractFilterer) (*Proof402EscrowFilterer, error) {
	contract, err := bindProof402Escrow(address, nil, nil, filterer)
	if err != nil {
		return nil, err
	}
	return &Proof402EscrowFilterer{contract: contract}, nil
}

// bindProof402Escrow binds a generic wrapper to an already deployed contract.
func bindProof402Escrow(address common.Address, caller bind.ContractCaller, transactor bind.ContractTransactor, filterer bind.ContractFilterer) (*bind.BoundContract, error) {
	parsed, err := Proof402EscrowMetaData.GetAbi()
	if err != nil {
		return nil, err
	}
	return bind.NewBoundContract(address, *parsed, caller, transactor, filterer), nil
}

// Call invokes the (constant) contract method with params as input values and
// sets the output to result. The result type might be a single field for simple
// returns, a slice of interfaces for anonymous returns and a struct for named
// returns.
func (_Proof402Escrow *Proof402EscrowRaw) Call(opts *bind.CallOpts, result *[]interface{}, method string, params ...interface{}) error {
	return _Proof402Escrow.Contract.Proof402EscrowCaller.contract.Call(opts, result, method, params...)
}

// Transfer initiates a plain transaction to move funds to the contract, calling
// its default method if one is available.
func (_Proof402Escrow *Proof402EscrowRaw) Transfer(opts *bind.TransactOpts) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.Proof402EscrowTransactor.contract.Transfer(opts)
}

// Transact invokes the (paid) contract method with params as input values.
func (_Proof402Escrow *Proof402EscrowRaw) Transact(opts *bind.TransactOpts, method string, params ...interface{}) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.Proof402EscrowTransactor.contract.Transact(opts, method, params...)
}

// Call invokes the (constant) contract method with params as input values and
// sets the output to result. The result type might be a single field for simple
// returns, a slice of interfaces for anonymous returns and a struct for named
// returns.
func (_Proof402Escrow *Proof402EscrowCallerRaw) Call(opts *bind.CallOpts, result *[]interface{}, method string, params ...interface{}) error {
	return _Proof402Escrow.Contract.contract.Call(opts, result, method, params...)
}

// Transfer initiates a plain transaction to move funds to the contract, calling
// its default method if one is available.
func (_Proof402Escrow *Proof402EscrowTransactorRaw) Transfer(opts *bind.TransactOpts) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.contract.Transfer(opts)
}

// Transact invokes the (paid) contract method with params as input values.
func (_Proof402Escrow *Proof402EscrowTransactorRaw) Transact(opts *bind.TransactOpts, method string, params ...interface{}) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.contract.Transact(opts, method, params...)
}

// FEEBPS is a free data retrieval call binding the contract method 0xbf333f2c.
//
// Solidity: function FEE_BPS() view returns(uint16)
func (_Proof402Escrow *Proof402EscrowCaller) FEEBPS(opts *bind.CallOpts) (uint16, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "FEE_BPS")

	if err != nil {
		return *new(uint16), err
	}

	out0 := *abi.ConvertType(out[0], new(uint16)).(*uint16)

	return out0, err

}

// FEEBPS is a free data retrieval call binding the contract method 0xbf333f2c.
//
// Solidity: function FEE_BPS() view returns(uint16)
func (_Proof402Escrow *Proof402EscrowSession) FEEBPS() (uint16, error) {
	return _Proof402Escrow.Contract.FEEBPS(&_Proof402Escrow.CallOpts)
}

// FEEBPS is a free data retrieval call binding the contract method 0xbf333f2c.
//
// Solidity: function FEE_BPS() view returns(uint16)
func (_Proof402Escrow *Proof402EscrowCallerSession) FEEBPS() (uint16, error) {
	return _Proof402Escrow.Contract.FEEBPS(&_Proof402Escrow.CallOpts)
}

// MAXATTEMPTS is a free data retrieval call binding the contract method 0x30e4349c.
//
// Solidity: function MAX_ATTEMPTS() view returns(uint16)
func (_Proof402Escrow *Proof402EscrowCaller) MAXATTEMPTS(opts *bind.CallOpts) (uint16, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "MAX_ATTEMPTS")

	if err != nil {
		return *new(uint16), err
	}

	out0 := *abi.ConvertType(out[0], new(uint16)).(*uint16)

	return out0, err

}

// MAXATTEMPTS is a free data retrieval call binding the contract method 0x30e4349c.
//
// Solidity: function MAX_ATTEMPTS() view returns(uint16)
func (_Proof402Escrow *Proof402EscrowSession) MAXATTEMPTS() (uint16, error) {
	return _Proof402Escrow.Contract.MAXATTEMPTS(&_Proof402Escrow.CallOpts)
}

// MAXATTEMPTS is a free data retrieval call binding the contract method 0x30e4349c.
//
// Solidity: function MAX_ATTEMPTS() view returns(uint16)
func (_Proof402Escrow *Proof402EscrowCallerSession) MAXATTEMPTS() (uint16, error) {
	return _Proof402Escrow.Contract.MAXATTEMPTS(&_Proof402Escrow.CallOpts)
}

// POLICYVERSION is a free data retrieval call binding the contract method 0xc1bb9bb6.
//
// Solidity: function POLICY_VERSION() view returns(uint16)
func (_Proof402Escrow *Proof402EscrowCaller) POLICYVERSION(opts *bind.CallOpts) (uint16, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "POLICY_VERSION")

	if err != nil {
		return *new(uint16), err
	}

	out0 := *abi.ConvertType(out[0], new(uint16)).(*uint16)

	return out0, err

}

// POLICYVERSION is a free data retrieval call binding the contract method 0xc1bb9bb6.
//
// Solidity: function POLICY_VERSION() view returns(uint16)
func (_Proof402Escrow *Proof402EscrowSession) POLICYVERSION() (uint16, error) {
	return _Proof402Escrow.Contract.POLICYVERSION(&_Proof402Escrow.CallOpts)
}

// POLICYVERSION is a free data retrieval call binding the contract method 0xc1bb9bb6.
//
// Solidity: function POLICY_VERSION() view returns(uint16)
func (_Proof402Escrow *Proof402EscrowCallerSession) POLICYVERSION() (uint16, error) {
	return _Proof402Escrow.Contract.POLICYVERSION(&_Proof402Escrow.CallOpts)
}

// VERIFYGASCAP is a free data retrieval call binding the contract method 0x45be3b01.
//
// Solidity: function VERIFY_GAS_CAP() view returns(uint32)
func (_Proof402Escrow *Proof402EscrowCaller) VERIFYGASCAP(opts *bind.CallOpts) (uint32, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "VERIFY_GAS_CAP")

	if err != nil {
		return *new(uint32), err
	}

	out0 := *abi.ConvertType(out[0], new(uint32)).(*uint32)

	return out0, err

}

// VERIFYGASCAP is a free data retrieval call binding the contract method 0x45be3b01.
//
// Solidity: function VERIFY_GAS_CAP() view returns(uint32)
func (_Proof402Escrow *Proof402EscrowSession) VERIFYGASCAP() (uint32, error) {
	return _Proof402Escrow.Contract.VERIFYGASCAP(&_Proof402Escrow.CallOpts)
}

// VERIFYGASCAP is a free data retrieval call binding the contract method 0x45be3b01.
//
// Solidity: function VERIFY_GAS_CAP() view returns(uint32)
func (_Proof402Escrow *Proof402EscrowCallerSession) VERIFYGASCAP() (uint32, error) {
	return _Proof402Escrow.Contract.VERIFYGASCAP(&_Proof402Escrow.CallOpts)
}

// AccruedFees is a free data retrieval call binding the contract method 0x682c2058.
//
// Solidity: function accruedFees() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowCaller) AccruedFees(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "accruedFees")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// AccruedFees is a free data retrieval call binding the contract method 0x682c2058.
//
// Solidity: function accruedFees() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowSession) AccruedFees() (*big.Int, error) {
	return _Proof402Escrow.Contract.AccruedFees(&_Proof402Escrow.CallOpts)
}

// AccruedFees is a free data retrieval call binding the contract method 0x682c2058.
//
// Solidity: function accruedFees() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowCallerSession) AccruedFees() (*big.Int, error) {
	return _Proof402Escrow.Contract.AccruedFees(&_Proof402Escrow.CallOpts)
}

// AttemptsBy is a free data retrieval call binding the contract method 0x0bdbd754.
//
// Solidity: function attemptsBy(uint256 , address ) view returns(uint16)
func (_Proof402Escrow *Proof402EscrowCaller) AttemptsBy(opts *bind.CallOpts, arg0 *big.Int, arg1 common.Address) (uint16, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "attemptsBy", arg0, arg1)

	if err != nil {
		return *new(uint16), err
	}

	out0 := *abi.ConvertType(out[0], new(uint16)).(*uint16)

	return out0, err

}

// AttemptsBy is a free data retrieval call binding the contract method 0x0bdbd754.
//
// Solidity: function attemptsBy(uint256 , address ) view returns(uint16)
func (_Proof402Escrow *Proof402EscrowSession) AttemptsBy(arg0 *big.Int, arg1 common.Address) (uint16, error) {
	return _Proof402Escrow.Contract.AttemptsBy(&_Proof402Escrow.CallOpts, arg0, arg1)
}

// AttemptsBy is a free data retrieval call binding the contract method 0x0bdbd754.
//
// Solidity: function attemptsBy(uint256 , address ) view returns(uint16)
func (_Proof402Escrow *Proof402EscrowCallerSession) AttemptsBy(arg0 *big.Int, arg1 common.Address) (uint16, error) {
	return _Proof402Escrow.Contract.AttemptsBy(&_Proof402Escrow.CallOpts, arg0, arg1)
}

// NextTaskId is a free data retrieval call binding the contract method 0xfdc3d8d7.
//
// Solidity: function nextTaskId() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowCaller) NextTaskId(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "nextTaskId")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// NextTaskId is a free data retrieval call binding the contract method 0xfdc3d8d7.
//
// Solidity: function nextTaskId() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowSession) NextTaskId() (*big.Int, error) {
	return _Proof402Escrow.Contract.NextTaskId(&_Proof402Escrow.CallOpts)
}

// NextTaskId is a free data retrieval call binding the contract method 0xfdc3d8d7.
//
// Solidity: function nextTaskId() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowCallerSession) NextTaskId() (*big.Int, error) {
	return _Proof402Escrow.Contract.NextTaskId(&_Proof402Escrow.CallOpts)
}

// OpenObligations is a free data retrieval call binding the contract method 0x9c57715f.
//
// Solidity: function openObligations() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowCaller) OpenObligations(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "openObligations")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// OpenObligations is a free data retrieval call binding the contract method 0x9c57715f.
//
// Solidity: function openObligations() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowSession) OpenObligations() (*big.Int, error) {
	return _Proof402Escrow.Contract.OpenObligations(&_Proof402Escrow.CallOpts)
}

// OpenObligations is a free data retrieval call binding the contract method 0x9c57715f.
//
// Solidity: function openObligations() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowCallerSession) OpenObligations() (*big.Int, error) {
	return _Proof402Escrow.Contract.OpenObligations(&_Proof402Escrow.CallOpts)
}

// SolvencyShortfall is a free data retrieval call binding the contract method 0x8566095c.
//
// Solidity: function solvencyShortfall() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowCaller) SolvencyShortfall(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "solvencyShortfall")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// SolvencyShortfall is a free data retrieval call binding the contract method 0x8566095c.
//
// Solidity: function solvencyShortfall() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowSession) SolvencyShortfall() (*big.Int, error) {
	return _Proof402Escrow.Contract.SolvencyShortfall(&_Proof402Escrow.CallOpts)
}

// SolvencyShortfall is a free data retrieval call binding the contract method 0x8566095c.
//
// Solidity: function solvencyShortfall() view returns(uint256)
func (_Proof402Escrow *Proof402EscrowCallerSession) SolvencyShortfall() (*big.Int, error) {
	return _Proof402Escrow.Contract.SolvencyShortfall(&_Proof402Escrow.CallOpts)
}

// TaskState is a free data retrieval call binding the contract method 0x26c6bee1.
//
// Solidity: function taskState(uint256 taskId) view returns(uint8)
func (_Proof402Escrow *Proof402EscrowCaller) TaskState(opts *bind.CallOpts, taskId *big.Int) (uint8, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "taskState", taskId)

	if err != nil {
		return *new(uint8), err
	}

	out0 := *abi.ConvertType(out[0], new(uint8)).(*uint8)

	return out0, err

}

// TaskState is a free data retrieval call binding the contract method 0x26c6bee1.
//
// Solidity: function taskState(uint256 taskId) view returns(uint8)
func (_Proof402Escrow *Proof402EscrowSession) TaskState(taskId *big.Int) (uint8, error) {
	return _Proof402Escrow.Contract.TaskState(&_Proof402Escrow.CallOpts, taskId)
}

// TaskState is a free data retrieval call binding the contract method 0x26c6bee1.
//
// Solidity: function taskState(uint256 taskId) view returns(uint8)
func (_Proof402Escrow *Proof402EscrowCallerSession) TaskState(taskId *big.Int) (uint8, error) {
	return _Proof402Escrow.Contract.TaskState(&_Proof402Escrow.CallOpts, taskId)
}

// Tasks is a free data retrieval call binding the contract method 0x8d977672.
//
// Solidity: function tasks(uint256 ) view returns((uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) policy, bytes32 policyHash, uint8 state, uint16 attemptCount)
func (_Proof402Escrow *Proof402EscrowCaller) Tasks(opts *bind.CallOpts, arg0 *big.Int) (struct {
	Policy       Proof402TypesPolicy
	PolicyHash   [32]byte
	State        uint8
	AttemptCount uint16
}, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "tasks", arg0)

	outstruct := new(struct {
		Policy       Proof402TypesPolicy
		PolicyHash   [32]byte
		State        uint8
		AttemptCount uint16
	})
	if err != nil {
		return *outstruct, err
	}

	outstruct.Policy = *abi.ConvertType(out[0], new(Proof402TypesPolicy)).(*Proof402TypesPolicy)
	outstruct.PolicyHash = *abi.ConvertType(out[1], new([32]byte)).(*[32]byte)
	outstruct.State = *abi.ConvertType(out[2], new(uint8)).(*uint8)
	outstruct.AttemptCount = *abi.ConvertType(out[3], new(uint16)).(*uint16)

	return *outstruct, err

}

// Tasks is a free data retrieval call binding the contract method 0x8d977672.
//
// Solidity: function tasks(uint256 ) view returns((uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) policy, bytes32 policyHash, uint8 state, uint16 attemptCount)
func (_Proof402Escrow *Proof402EscrowSession) Tasks(arg0 *big.Int) (struct {
	Policy       Proof402TypesPolicy
	PolicyHash   [32]byte
	State        uint8
	AttemptCount uint16
}, error) {
	return _Proof402Escrow.Contract.Tasks(&_Proof402Escrow.CallOpts, arg0)
}

// Tasks is a free data retrieval call binding the contract method 0x8d977672.
//
// Solidity: function tasks(uint256 ) view returns((uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) policy, bytes32 policyHash, uint8 state, uint16 attemptCount)
func (_Proof402Escrow *Proof402EscrowCallerSession) Tasks(arg0 *big.Int) (struct {
	Policy       Proof402TypesPolicy
	PolicyHash   [32]byte
	State        uint8
	AttemptCount uint16
}, error) {
	return _Proof402Escrow.Contract.Tasks(&_Proof402Escrow.CallOpts, arg0)
}

// Token is a free data retrieval call binding the contract method 0xfc0c546a.
//
// Solidity: function token() view returns(address)
func (_Proof402Escrow *Proof402EscrowCaller) Token(opts *bind.CallOpts) (common.Address, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "token")

	if err != nil {
		return *new(common.Address), err
	}

	out0 := *abi.ConvertType(out[0], new(common.Address)).(*common.Address)

	return out0, err

}

// Token is a free data retrieval call binding the contract method 0xfc0c546a.
//
// Solidity: function token() view returns(address)
func (_Proof402Escrow *Proof402EscrowSession) Token() (common.Address, error) {
	return _Proof402Escrow.Contract.Token(&_Proof402Escrow.CallOpts)
}

// Token is a free data retrieval call binding the contract method 0xfc0c546a.
//
// Solidity: function token() view returns(address)
func (_Proof402Escrow *Proof402EscrowCallerSession) Token() (common.Address, error) {
	return _Proof402Escrow.Contract.Token(&_Proof402Escrow.CallOpts)
}

// Treasury is a free data retrieval call binding the contract method 0x61d027b3.
//
// Solidity: function treasury() view returns(address)
func (_Proof402Escrow *Proof402EscrowCaller) Treasury(opts *bind.CallOpts) (common.Address, error) {
	var out []interface{}
	err := _Proof402Escrow.contract.Call(opts, &out, "treasury")

	if err != nil {
		return *new(common.Address), err
	}

	out0 := *abi.ConvertType(out[0], new(common.Address)).(*common.Address)

	return out0, err

}

// Treasury is a free data retrieval call binding the contract method 0x61d027b3.
//
// Solidity: function treasury() view returns(address)
func (_Proof402Escrow *Proof402EscrowSession) Treasury() (common.Address, error) {
	return _Proof402Escrow.Contract.Treasury(&_Proof402Escrow.CallOpts)
}

// Treasury is a free data retrieval call binding the contract method 0x61d027b3.
//
// Solidity: function treasury() view returns(address)
func (_Proof402Escrow *Proof402EscrowCallerSession) Treasury() (common.Address, error) {
	return _Proof402Escrow.Contract.Treasury(&_Proof402Escrow.CallOpts)
}

// CreateTask is a paid mutator transaction binding the contract method 0x25a9dce5.
//
// Solidity: function createTask((uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) p) returns(uint256 taskId)
func (_Proof402Escrow *Proof402EscrowTransactor) CreateTask(opts *bind.TransactOpts, p Proof402TypesPolicy) (*types.Transaction, error) {
	return _Proof402Escrow.contract.Transact(opts, "createTask", p)
}

// CreateTask is a paid mutator transaction binding the contract method 0x25a9dce5.
//
// Solidity: function createTask((uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) p) returns(uint256 taskId)
func (_Proof402Escrow *Proof402EscrowSession) CreateTask(p Proof402TypesPolicy) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.CreateTask(&_Proof402Escrow.TransactOpts, p)
}

// CreateTask is a paid mutator transaction binding the contract method 0x25a9dce5.
//
// Solidity: function createTask((uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) p) returns(uint256 taskId)
func (_Proof402Escrow *Proof402EscrowTransactorSession) CreateTask(p Proof402TypesPolicy) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.CreateTask(&_Proof402Escrow.TransactOpts, p)
}

// Reclaim is a paid mutator transaction binding the contract method 0x2dabbeed.
//
// Solidity: function reclaim(uint256 taskId) returns()
func (_Proof402Escrow *Proof402EscrowTransactor) Reclaim(opts *bind.TransactOpts, taskId *big.Int) (*types.Transaction, error) {
	return _Proof402Escrow.contract.Transact(opts, "reclaim", taskId)
}

// Reclaim is a paid mutator transaction binding the contract method 0x2dabbeed.
//
// Solidity: function reclaim(uint256 taskId) returns()
func (_Proof402Escrow *Proof402EscrowSession) Reclaim(taskId *big.Int) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.Reclaim(&_Proof402Escrow.TransactOpts, taskId)
}

// Reclaim is a paid mutator transaction binding the contract method 0x2dabbeed.
//
// Solidity: function reclaim(uint256 taskId) returns()
func (_Proof402Escrow *Proof402EscrowTransactorSession) Reclaim(taskId *big.Int) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.Reclaim(&_Proof402Escrow.TransactOpts, taskId)
}

// SubmitEvidence is a paid mutator transaction binding the contract method 0x93c7a71b.
//
// Solidity: function submitEvidence(uint256 taskId, bytes evidence) returns(bool passed)
func (_Proof402Escrow *Proof402EscrowTransactor) SubmitEvidence(opts *bind.TransactOpts, taskId *big.Int, evidence []byte) (*types.Transaction, error) {
	return _Proof402Escrow.contract.Transact(opts, "submitEvidence", taskId, evidence)
}

// SubmitEvidence is a paid mutator transaction binding the contract method 0x93c7a71b.
//
// Solidity: function submitEvidence(uint256 taskId, bytes evidence) returns(bool passed)
func (_Proof402Escrow *Proof402EscrowSession) SubmitEvidence(taskId *big.Int, evidence []byte) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.SubmitEvidence(&_Proof402Escrow.TransactOpts, taskId, evidence)
}

// SubmitEvidence is a paid mutator transaction binding the contract method 0x93c7a71b.
//
// Solidity: function submitEvidence(uint256 taskId, bytes evidence) returns(bool passed)
func (_Proof402Escrow *Proof402EscrowTransactorSession) SubmitEvidence(taskId *big.Int, evidence []byte) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.SubmitEvidence(&_Proof402Escrow.TransactOpts, taskId, evidence)
}

// VoidTask is a paid mutator transaction binding the contract method 0x7ec419d7.
//
// Solidity: function voidTask(uint256 taskId) returns()
func (_Proof402Escrow *Proof402EscrowTransactor) VoidTask(opts *bind.TransactOpts, taskId *big.Int) (*types.Transaction, error) {
	return _Proof402Escrow.contract.Transact(opts, "voidTask", taskId)
}

// VoidTask is a paid mutator transaction binding the contract method 0x7ec419d7.
//
// Solidity: function voidTask(uint256 taskId) returns()
func (_Proof402Escrow *Proof402EscrowSession) VoidTask(taskId *big.Int) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.VoidTask(&_Proof402Escrow.TransactOpts, taskId)
}

// VoidTask is a paid mutator transaction binding the contract method 0x7ec419d7.
//
// Solidity: function voidTask(uint256 taskId) returns()
func (_Proof402Escrow *Proof402EscrowTransactorSession) VoidTask(taskId *big.Int) (*types.Transaction, error) {
	return _Proof402Escrow.Contract.VoidTask(&_Proof402Escrow.TransactOpts, taskId)
}

// WithdrawFees is a paid mutator transaction binding the contract method 0x476343ee.
//
// Solidity: function withdrawFees() returns()
func (_Proof402Escrow *Proof402EscrowTransactor) WithdrawFees(opts *bind.TransactOpts) (*types.Transaction, error) {
	return _Proof402Escrow.contract.Transact(opts, "withdrawFees")
}

// WithdrawFees is a paid mutator transaction binding the contract method 0x476343ee.
//
// Solidity: function withdrawFees() returns()
func (_Proof402Escrow *Proof402EscrowSession) WithdrawFees() (*types.Transaction, error) {
	return _Proof402Escrow.Contract.WithdrawFees(&_Proof402Escrow.TransactOpts)
}

// WithdrawFees is a paid mutator transaction binding the contract method 0x476343ee.
//
// Solidity: function withdrawFees() returns()
func (_Proof402Escrow *Proof402EscrowTransactorSession) WithdrawFees() (*types.Transaction, error) {
	return _Proof402Escrow.Contract.WithdrawFees(&_Proof402Escrow.TransactOpts)
}

// Proof402EscrowEvidenceSubmittedIterator is returned from FilterEvidenceSubmitted and is used to iterate over the raw logs and unpacked data for EvidenceSubmitted events raised by the Proof402Escrow contract.
type Proof402EscrowEvidenceSubmittedIterator struct {
	Event *Proof402EscrowEvidenceSubmitted // Event containing the contract specifics and raw log

	contract *bind.BoundContract // Generic contract to use for unpacking event data
	event    string              // Event name to use for unpacking event data

	logs chan types.Log        // Log channel receiving the found contract events
	sub  ethereum.Subscription // Subscription for errors, completion and termination
	done bool                  // Whether the subscription completed delivering logs
	fail error                 // Occurred error to stop iteration
}

// Next advances the iterator to the subsequent event, returning whether there
// are any more events found. In case of a retrieval or parsing error, false is
// returned and Error() can be queried for the exact failure.
func (it *Proof402EscrowEvidenceSubmittedIterator) Next() bool {
	// If the iterator failed, stop iterating
	if it.fail != nil {
		return false
	}
	// If the iterator completed, deliver directly whatever's available
	if it.done {
		select {
		case log := <-it.logs:
			it.Event = new(Proof402EscrowEvidenceSubmitted)
			if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
				it.fail = err
				return false
			}
			it.Event.Raw = log
			return true

		default:
			return false
		}
	}
	// Iterator still in progress, wait for either a data or an error event
	select {
	case log := <-it.logs:
		it.Event = new(Proof402EscrowEvidenceSubmitted)
		if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
			it.fail = err
			return false
		}
		it.Event.Raw = log
		return true

	case err := <-it.sub.Err():
		it.done = true
		it.fail = err
		return it.Next()
	}
}

// Error returns any retrieval or parsing error occurred during filtering.
func (it *Proof402EscrowEvidenceSubmittedIterator) Error() error {
	return it.fail
}

// Close terminates the iteration process, releasing any pending underlying
// resources.
func (it *Proof402EscrowEvidenceSubmittedIterator) Close() error {
	it.sub.Unsubscribe()
	return nil
}

// Proof402EscrowEvidenceSubmitted represents a EvidenceSubmitted event raised by the Proof402Escrow contract.
type Proof402EscrowEvidenceSubmitted struct {
	TaskId       *big.Int
	EvidenceHash [32]byte
	Attempt      *big.Int
	Passed       bool
	Raw          types.Log // Blockchain specific contextual infos
}

// FilterEvidenceSubmitted is a free log retrieval operation binding the contract event 0xf25e408bd6b4738d4b4923d16893492d6c9ad4c260e1caa1eab776281c9616f7.
//
// Solidity: event EvidenceSubmitted(uint256 indexed taskId, bytes32 indexed evidenceHash, uint256 attempt, bool passed)
func (_Proof402Escrow *Proof402EscrowFilterer) FilterEvidenceSubmitted(opts *bind.FilterOpts, taskId []*big.Int, evidenceHash [][32]byte) (*Proof402EscrowEvidenceSubmittedIterator, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}
	var evidenceHashRule []interface{}
	for _, evidenceHashItem := range evidenceHash {
		evidenceHashRule = append(evidenceHashRule, evidenceHashItem)
	}

	logs, sub, err := _Proof402Escrow.contract.FilterLogs(opts, "EvidenceSubmitted", taskIdRule, evidenceHashRule)
	if err != nil {
		return nil, err
	}
	return &Proof402EscrowEvidenceSubmittedIterator{contract: _Proof402Escrow.contract, event: "EvidenceSubmitted", logs: logs, sub: sub}, nil
}

// WatchEvidenceSubmitted is a free log subscription operation binding the contract event 0xf25e408bd6b4738d4b4923d16893492d6c9ad4c260e1caa1eab776281c9616f7.
//
// Solidity: event EvidenceSubmitted(uint256 indexed taskId, bytes32 indexed evidenceHash, uint256 attempt, bool passed)
func (_Proof402Escrow *Proof402EscrowFilterer) WatchEvidenceSubmitted(opts *bind.WatchOpts, sink chan<- *Proof402EscrowEvidenceSubmitted, taskId []*big.Int, evidenceHash [][32]byte) (event.Subscription, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}
	var evidenceHashRule []interface{}
	for _, evidenceHashItem := range evidenceHash {
		evidenceHashRule = append(evidenceHashRule, evidenceHashItem)
	}

	logs, sub, err := _Proof402Escrow.contract.WatchLogs(opts, "EvidenceSubmitted", taskIdRule, evidenceHashRule)
	if err != nil {
		return nil, err
	}
	return event.NewSubscription(func(quit <-chan struct{}) error {
		defer sub.Unsubscribe()
		for {
			select {
			case log := <-logs:
				// New log arrived, parse the event and forward to the user
				event := new(Proof402EscrowEvidenceSubmitted)
				if err := _Proof402Escrow.contract.UnpackLog(event, "EvidenceSubmitted", log); err != nil {
					// If the signature doesn't match, skip this log.
					if errors.Is(err, bind.ErrEventSignatureMismatch) {
						continue
					}
					return err
				}
				event.Raw = log

				select {
				case sink <- event:
				case err := <-sub.Err():
					return err
				case <-quit:
					return nil
				}
			case err := <-sub.Err():
				return err
			case <-quit:
				return nil
			}
		}
	}), nil
}

// ParseEvidenceSubmitted is a log parse operation binding the contract event 0xf25e408bd6b4738d4b4923d16893492d6c9ad4c260e1caa1eab776281c9616f7.
//
// Solidity: event EvidenceSubmitted(uint256 indexed taskId, bytes32 indexed evidenceHash, uint256 attempt, bool passed)
func (_Proof402Escrow *Proof402EscrowFilterer) ParseEvidenceSubmitted(log types.Log) (*Proof402EscrowEvidenceSubmitted, error) {
	event := new(Proof402EscrowEvidenceSubmitted)
	if err := _Proof402Escrow.contract.UnpackLog(event, "EvidenceSubmitted", log); err != nil {
		return nil, err
	}
	event.Raw = log
	return event, nil
}

// Proof402EscrowFeesWithdrawnIterator is returned from FilterFeesWithdrawn and is used to iterate over the raw logs and unpacked data for FeesWithdrawn events raised by the Proof402Escrow contract.
type Proof402EscrowFeesWithdrawnIterator struct {
	Event *Proof402EscrowFeesWithdrawn // Event containing the contract specifics and raw log

	contract *bind.BoundContract // Generic contract to use for unpacking event data
	event    string              // Event name to use for unpacking event data

	logs chan types.Log        // Log channel receiving the found contract events
	sub  ethereum.Subscription // Subscription for errors, completion and termination
	done bool                  // Whether the subscription completed delivering logs
	fail error                 // Occurred error to stop iteration
}

// Next advances the iterator to the subsequent event, returning whether there
// are any more events found. In case of a retrieval or parsing error, false is
// returned and Error() can be queried for the exact failure.
func (it *Proof402EscrowFeesWithdrawnIterator) Next() bool {
	// If the iterator failed, stop iterating
	if it.fail != nil {
		return false
	}
	// If the iterator completed, deliver directly whatever's available
	if it.done {
		select {
		case log := <-it.logs:
			it.Event = new(Proof402EscrowFeesWithdrawn)
			if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
				it.fail = err
				return false
			}
			it.Event.Raw = log
			return true

		default:
			return false
		}
	}
	// Iterator still in progress, wait for either a data or an error event
	select {
	case log := <-it.logs:
		it.Event = new(Proof402EscrowFeesWithdrawn)
		if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
			it.fail = err
			return false
		}
		it.Event.Raw = log
		return true

	case err := <-it.sub.Err():
		it.done = true
		it.fail = err
		return it.Next()
	}
}

// Error returns any retrieval or parsing error occurred during filtering.
func (it *Proof402EscrowFeesWithdrawnIterator) Error() error {
	return it.fail
}

// Close terminates the iteration process, releasing any pending underlying
// resources.
func (it *Proof402EscrowFeesWithdrawnIterator) Close() error {
	it.sub.Unsubscribe()
	return nil
}

// Proof402EscrowFeesWithdrawn represents a FeesWithdrawn event raised by the Proof402Escrow contract.
type Proof402EscrowFeesWithdrawn struct {
	Treasury common.Address
	Amount   *big.Int
	Raw      types.Log // Blockchain specific contextual infos
}

// FilterFeesWithdrawn is a free log retrieval operation binding the contract event 0xc0819c13be868895eb93e40eaceb96de976442fa1d404e5c55f14bb65a8c489a.
//
// Solidity: event FeesWithdrawn(address indexed treasury, uint256 amount)
func (_Proof402Escrow *Proof402EscrowFilterer) FilterFeesWithdrawn(opts *bind.FilterOpts, treasury []common.Address) (*Proof402EscrowFeesWithdrawnIterator, error) {

	var treasuryRule []interface{}
	for _, treasuryItem := range treasury {
		treasuryRule = append(treasuryRule, treasuryItem)
	}

	logs, sub, err := _Proof402Escrow.contract.FilterLogs(opts, "FeesWithdrawn", treasuryRule)
	if err != nil {
		return nil, err
	}
	return &Proof402EscrowFeesWithdrawnIterator{contract: _Proof402Escrow.contract, event: "FeesWithdrawn", logs: logs, sub: sub}, nil
}

// WatchFeesWithdrawn is a free log subscription operation binding the contract event 0xc0819c13be868895eb93e40eaceb96de976442fa1d404e5c55f14bb65a8c489a.
//
// Solidity: event FeesWithdrawn(address indexed treasury, uint256 amount)
func (_Proof402Escrow *Proof402EscrowFilterer) WatchFeesWithdrawn(opts *bind.WatchOpts, sink chan<- *Proof402EscrowFeesWithdrawn, treasury []common.Address) (event.Subscription, error) {

	var treasuryRule []interface{}
	for _, treasuryItem := range treasury {
		treasuryRule = append(treasuryRule, treasuryItem)
	}

	logs, sub, err := _Proof402Escrow.contract.WatchLogs(opts, "FeesWithdrawn", treasuryRule)
	if err != nil {
		return nil, err
	}
	return event.NewSubscription(func(quit <-chan struct{}) error {
		defer sub.Unsubscribe()
		for {
			select {
			case log := <-logs:
				// New log arrived, parse the event and forward to the user
				event := new(Proof402EscrowFeesWithdrawn)
				if err := _Proof402Escrow.contract.UnpackLog(event, "FeesWithdrawn", log); err != nil {
					// If the signature doesn't match, skip this log.
					if errors.Is(err, bind.ErrEventSignatureMismatch) {
						continue
					}
					return err
				}
				event.Raw = log

				select {
				case sink <- event:
				case err := <-sub.Err():
					return err
				case <-quit:
					return nil
				}
			case err := <-sub.Err():
				return err
			case <-quit:
				return nil
			}
		}
	}), nil
}

// ParseFeesWithdrawn is a log parse operation binding the contract event 0xc0819c13be868895eb93e40eaceb96de976442fa1d404e5c55f14bb65a8c489a.
//
// Solidity: event FeesWithdrawn(address indexed treasury, uint256 amount)
func (_Proof402Escrow *Proof402EscrowFilterer) ParseFeesWithdrawn(log types.Log) (*Proof402EscrowFeesWithdrawn, error) {
	event := new(Proof402EscrowFeesWithdrawn)
	if err := _Proof402Escrow.contract.UnpackLog(event, "FeesWithdrawn", log); err != nil {
		return nil, err
	}
	event.Raw = log
	return event, nil
}

// Proof402EscrowTaskCapturedIterator is returned from FilterTaskCaptured and is used to iterate over the raw logs and unpacked data for TaskCaptured events raised by the Proof402Escrow contract.
type Proof402EscrowTaskCapturedIterator struct {
	Event *Proof402EscrowTaskCaptured // Event containing the contract specifics and raw log

	contract *bind.BoundContract // Generic contract to use for unpacking event data
	event    string              // Event name to use for unpacking event data

	logs chan types.Log        // Log channel receiving the found contract events
	sub  ethereum.Subscription // Subscription for errors, completion and termination
	done bool                  // Whether the subscription completed delivering logs
	fail error                 // Occurred error to stop iteration
}

// Next advances the iterator to the subsequent event, returning whether there
// are any more events found. In case of a retrieval or parsing error, false is
// returned and Error() can be queried for the exact failure.
func (it *Proof402EscrowTaskCapturedIterator) Next() bool {
	// If the iterator failed, stop iterating
	if it.fail != nil {
		return false
	}
	// If the iterator completed, deliver directly whatever's available
	if it.done {
		select {
		case log := <-it.logs:
			it.Event = new(Proof402EscrowTaskCaptured)
			if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
				it.fail = err
				return false
			}
			it.Event.Raw = log
			return true

		default:
			return false
		}
	}
	// Iterator still in progress, wait for either a data or an error event
	select {
	case log := <-it.logs:
		it.Event = new(Proof402EscrowTaskCaptured)
		if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
			it.fail = err
			return false
		}
		it.Event.Raw = log
		return true

	case err := <-it.sub.Err():
		it.done = true
		it.fail = err
		return it.Next()
	}
}

// Error returns any retrieval or parsing error occurred during filtering.
func (it *Proof402EscrowTaskCapturedIterator) Error() error {
	return it.fail
}

// Close terminates the iteration process, releasing any pending underlying
// resources.
func (it *Proof402EscrowTaskCapturedIterator) Close() error {
	it.sub.Unsubscribe()
	return nil
}

// Proof402EscrowTaskCaptured represents a TaskCaptured event raised by the Proof402Escrow contract.
type Proof402EscrowTaskCaptured struct {
	TaskId *big.Int
	Seller common.Address
	Payout *big.Int
	Fee    *big.Int
	Raw    types.Log // Blockchain specific contextual infos
}

// FilterTaskCaptured is a free log retrieval operation binding the contract event 0x860a57f1c220d242f8463c8adae0675b31e9e7150446ca4b0feaf7cbc56af564.
//
// Solidity: event TaskCaptured(uint256 indexed taskId, address indexed seller, uint256 payout, uint256 fee)
func (_Proof402Escrow *Proof402EscrowFilterer) FilterTaskCaptured(opts *bind.FilterOpts, taskId []*big.Int, seller []common.Address) (*Proof402EscrowTaskCapturedIterator, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}
	var sellerRule []interface{}
	for _, sellerItem := range seller {
		sellerRule = append(sellerRule, sellerItem)
	}

	logs, sub, err := _Proof402Escrow.contract.FilterLogs(opts, "TaskCaptured", taskIdRule, sellerRule)
	if err != nil {
		return nil, err
	}
	return &Proof402EscrowTaskCapturedIterator{contract: _Proof402Escrow.contract, event: "TaskCaptured", logs: logs, sub: sub}, nil
}

// WatchTaskCaptured is a free log subscription operation binding the contract event 0x860a57f1c220d242f8463c8adae0675b31e9e7150446ca4b0feaf7cbc56af564.
//
// Solidity: event TaskCaptured(uint256 indexed taskId, address indexed seller, uint256 payout, uint256 fee)
func (_Proof402Escrow *Proof402EscrowFilterer) WatchTaskCaptured(opts *bind.WatchOpts, sink chan<- *Proof402EscrowTaskCaptured, taskId []*big.Int, seller []common.Address) (event.Subscription, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}
	var sellerRule []interface{}
	for _, sellerItem := range seller {
		sellerRule = append(sellerRule, sellerItem)
	}

	logs, sub, err := _Proof402Escrow.contract.WatchLogs(opts, "TaskCaptured", taskIdRule, sellerRule)
	if err != nil {
		return nil, err
	}
	return event.NewSubscription(func(quit <-chan struct{}) error {
		defer sub.Unsubscribe()
		for {
			select {
			case log := <-logs:
				// New log arrived, parse the event and forward to the user
				event := new(Proof402EscrowTaskCaptured)
				if err := _Proof402Escrow.contract.UnpackLog(event, "TaskCaptured", log); err != nil {
					// If the signature doesn't match, skip this log.
					if errors.Is(err, bind.ErrEventSignatureMismatch) {
						continue
					}
					return err
				}
				event.Raw = log

				select {
				case sink <- event:
				case err := <-sub.Err():
					return err
				case <-quit:
					return nil
				}
			case err := <-sub.Err():
				return err
			case <-quit:
				return nil
			}
		}
	}), nil
}

// ParseTaskCaptured is a log parse operation binding the contract event 0x860a57f1c220d242f8463c8adae0675b31e9e7150446ca4b0feaf7cbc56af564.
//
// Solidity: event TaskCaptured(uint256 indexed taskId, address indexed seller, uint256 payout, uint256 fee)
func (_Proof402Escrow *Proof402EscrowFilterer) ParseTaskCaptured(log types.Log) (*Proof402EscrowTaskCaptured, error) {
	event := new(Proof402EscrowTaskCaptured)
	if err := _Proof402Escrow.contract.UnpackLog(event, "TaskCaptured", log); err != nil {
		return nil, err
	}
	event.Raw = log
	return event, nil
}

// Proof402EscrowTaskCreatedIterator is returned from FilterTaskCreated and is used to iterate over the raw logs and unpacked data for TaskCreated events raised by the Proof402Escrow contract.
type Proof402EscrowTaskCreatedIterator struct {
	Event *Proof402EscrowTaskCreated // Event containing the contract specifics and raw log

	contract *bind.BoundContract // Generic contract to use for unpacking event data
	event    string              // Event name to use for unpacking event data

	logs chan types.Log        // Log channel receiving the found contract events
	sub  ethereum.Subscription // Subscription for errors, completion and termination
	done bool                  // Whether the subscription completed delivering logs
	fail error                 // Occurred error to stop iteration
}

// Next advances the iterator to the subsequent event, returning whether there
// are any more events found. In case of a retrieval or parsing error, false is
// returned and Error() can be queried for the exact failure.
func (it *Proof402EscrowTaskCreatedIterator) Next() bool {
	// If the iterator failed, stop iterating
	if it.fail != nil {
		return false
	}
	// If the iterator completed, deliver directly whatever's available
	if it.done {
		select {
		case log := <-it.logs:
			it.Event = new(Proof402EscrowTaskCreated)
			if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
				it.fail = err
				return false
			}
			it.Event.Raw = log
			return true

		default:
			return false
		}
	}
	// Iterator still in progress, wait for either a data or an error event
	select {
	case log := <-it.logs:
		it.Event = new(Proof402EscrowTaskCreated)
		if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
			it.fail = err
			return false
		}
		it.Event.Raw = log
		return true

	case err := <-it.sub.Err():
		it.done = true
		it.fail = err
		return it.Next()
	}
}

// Error returns any retrieval or parsing error occurred during filtering.
func (it *Proof402EscrowTaskCreatedIterator) Error() error {
	return it.fail
}

// Close terminates the iteration process, releasing any pending underlying
// resources.
func (it *Proof402EscrowTaskCreatedIterator) Close() error {
	it.sub.Unsubscribe()
	return nil
}

// Proof402EscrowTaskCreated represents a TaskCreated event raised by the Proof402Escrow contract.
type Proof402EscrowTaskCreated struct {
	TaskId     *big.Int
	Policy     Proof402TypesPolicy
	PolicyHash [32]byte
	Raw        types.Log // Blockchain specific contextual infos
}

// FilterTaskCreated is a free log retrieval operation binding the contract event 0x61eb5c17bc316f123552ba47a629219d3b023504edfc3702b2b3f5e296ab6cb7.
//
// Solidity: event TaskCreated(uint256 indexed taskId, (uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) policy, bytes32 policyHash)
func (_Proof402Escrow *Proof402EscrowFilterer) FilterTaskCreated(opts *bind.FilterOpts, taskId []*big.Int) (*Proof402EscrowTaskCreatedIterator, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}

	logs, sub, err := _Proof402Escrow.contract.FilterLogs(opts, "TaskCreated", taskIdRule)
	if err != nil {
		return nil, err
	}
	return &Proof402EscrowTaskCreatedIterator{contract: _Proof402Escrow.contract, event: "TaskCreated", logs: logs, sub: sub}, nil
}

// WatchTaskCreated is a free log subscription operation binding the contract event 0x61eb5c17bc316f123552ba47a629219d3b023504edfc3702b2b3f5e296ab6cb7.
//
// Solidity: event TaskCreated(uint256 indexed taskId, (uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) policy, bytes32 policyHash)
func (_Proof402Escrow *Proof402EscrowFilterer) WatchTaskCreated(opts *bind.WatchOpts, sink chan<- *Proof402EscrowTaskCreated, taskId []*big.Int) (event.Subscription, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}

	logs, sub, err := _Proof402Escrow.contract.WatchLogs(opts, "TaskCreated", taskIdRule)
	if err != nil {
		return nil, err
	}
	return event.NewSubscription(func(quit <-chan struct{}) error {
		defer sub.Unsubscribe()
		for {
			select {
			case log := <-logs:
				// New log arrived, parse the event and forward to the user
				event := new(Proof402EscrowTaskCreated)
				if err := _Proof402Escrow.contract.UnpackLog(event, "TaskCreated", log); err != nil {
					// If the signature doesn't match, skip this log.
					if errors.Is(err, bind.ErrEventSignatureMismatch) {
						continue
					}
					return err
				}
				event.Raw = log

				select {
				case sink <- event:
				case err := <-sub.Err():
					return err
				case <-quit:
					return nil
				}
			case err := <-sub.Err():
				return err
			case <-quit:
				return nil
			}
		}
	}), nil
}

// ParseTaskCreated is a log parse operation binding the contract event 0x61eb5c17bc316f123552ba47a629219d3b023504edfc3702b2b3f5e296ab6cb7.
//
// Solidity: event TaskCreated(uint256 indexed taskId, (uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) policy, bytes32 policyHash)
func (_Proof402Escrow *Proof402EscrowFilterer) ParseTaskCreated(log types.Log) (*Proof402EscrowTaskCreated, error) {
	event := new(Proof402EscrowTaskCreated)
	if err := _Proof402Escrow.contract.UnpackLog(event, "TaskCreated", log); err != nil {
		return nil, err
	}
	event.Raw = log
	return event, nil
}

// Proof402EscrowTaskReclaimedIterator is returned from FilterTaskReclaimed and is used to iterate over the raw logs and unpacked data for TaskReclaimed events raised by the Proof402Escrow contract.
type Proof402EscrowTaskReclaimedIterator struct {
	Event *Proof402EscrowTaskReclaimed // Event containing the contract specifics and raw log

	contract *bind.BoundContract // Generic contract to use for unpacking event data
	event    string              // Event name to use for unpacking event data

	logs chan types.Log        // Log channel receiving the found contract events
	sub  ethereum.Subscription // Subscription for errors, completion and termination
	done bool                  // Whether the subscription completed delivering logs
	fail error                 // Occurred error to stop iteration
}

// Next advances the iterator to the subsequent event, returning whether there
// are any more events found. In case of a retrieval or parsing error, false is
// returned and Error() can be queried for the exact failure.
func (it *Proof402EscrowTaskReclaimedIterator) Next() bool {
	// If the iterator failed, stop iterating
	if it.fail != nil {
		return false
	}
	// If the iterator completed, deliver directly whatever's available
	if it.done {
		select {
		case log := <-it.logs:
			it.Event = new(Proof402EscrowTaskReclaimed)
			if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
				it.fail = err
				return false
			}
			it.Event.Raw = log
			return true

		default:
			return false
		}
	}
	// Iterator still in progress, wait for either a data or an error event
	select {
	case log := <-it.logs:
		it.Event = new(Proof402EscrowTaskReclaimed)
		if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
			it.fail = err
			return false
		}
		it.Event.Raw = log
		return true

	case err := <-it.sub.Err():
		it.done = true
		it.fail = err
		return it.Next()
	}
}

// Error returns any retrieval or parsing error occurred during filtering.
func (it *Proof402EscrowTaskReclaimedIterator) Error() error {
	return it.fail
}

// Close terminates the iteration process, releasing any pending underlying
// resources.
func (it *Proof402EscrowTaskReclaimedIterator) Close() error {
	it.sub.Unsubscribe()
	return nil
}

// Proof402EscrowTaskReclaimed represents a TaskReclaimed event raised by the Proof402Escrow contract.
type Proof402EscrowTaskReclaimed struct {
	TaskId *big.Int
	Buyer  common.Address
	Amount *big.Int
	Raw    types.Log // Blockchain specific contextual infos
}

// FilterTaskReclaimed is a free log retrieval operation binding the contract event 0x54725821f9449f2c0ddc73d5005c6d99f5b07a76690237b4b58d597e225338c4.
//
// Solidity: event TaskReclaimed(uint256 indexed taskId, address indexed buyer, uint256 amount)
func (_Proof402Escrow *Proof402EscrowFilterer) FilterTaskReclaimed(opts *bind.FilterOpts, taskId []*big.Int, buyer []common.Address) (*Proof402EscrowTaskReclaimedIterator, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}
	var buyerRule []interface{}
	for _, buyerItem := range buyer {
		buyerRule = append(buyerRule, buyerItem)
	}

	logs, sub, err := _Proof402Escrow.contract.FilterLogs(opts, "TaskReclaimed", taskIdRule, buyerRule)
	if err != nil {
		return nil, err
	}
	return &Proof402EscrowTaskReclaimedIterator{contract: _Proof402Escrow.contract, event: "TaskReclaimed", logs: logs, sub: sub}, nil
}

// WatchTaskReclaimed is a free log subscription operation binding the contract event 0x54725821f9449f2c0ddc73d5005c6d99f5b07a76690237b4b58d597e225338c4.
//
// Solidity: event TaskReclaimed(uint256 indexed taskId, address indexed buyer, uint256 amount)
func (_Proof402Escrow *Proof402EscrowFilterer) WatchTaskReclaimed(opts *bind.WatchOpts, sink chan<- *Proof402EscrowTaskReclaimed, taskId []*big.Int, buyer []common.Address) (event.Subscription, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}
	var buyerRule []interface{}
	for _, buyerItem := range buyer {
		buyerRule = append(buyerRule, buyerItem)
	}

	logs, sub, err := _Proof402Escrow.contract.WatchLogs(opts, "TaskReclaimed", taskIdRule, buyerRule)
	if err != nil {
		return nil, err
	}
	return event.NewSubscription(func(quit <-chan struct{}) error {
		defer sub.Unsubscribe()
		for {
			select {
			case log := <-logs:
				// New log arrived, parse the event and forward to the user
				event := new(Proof402EscrowTaskReclaimed)
				if err := _Proof402Escrow.contract.UnpackLog(event, "TaskReclaimed", log); err != nil {
					// If the signature doesn't match, skip this log.
					if errors.Is(err, bind.ErrEventSignatureMismatch) {
						continue
					}
					return err
				}
				event.Raw = log

				select {
				case sink <- event:
				case err := <-sub.Err():
					return err
				case <-quit:
					return nil
				}
			case err := <-sub.Err():
				return err
			case <-quit:
				return nil
			}
		}
	}), nil
}

// ParseTaskReclaimed is a log parse operation binding the contract event 0x54725821f9449f2c0ddc73d5005c6d99f5b07a76690237b4b58d597e225338c4.
//
// Solidity: event TaskReclaimed(uint256 indexed taskId, address indexed buyer, uint256 amount)
func (_Proof402Escrow *Proof402EscrowFilterer) ParseTaskReclaimed(log types.Log) (*Proof402EscrowTaskReclaimed, error) {
	event := new(Proof402EscrowTaskReclaimed)
	if err := _Proof402Escrow.contract.UnpackLog(event, "TaskReclaimed", log); err != nil {
		return nil, err
	}
	event.Raw = log
	return event, nil
}

// Proof402EscrowTaskVoidedIterator is returned from FilterTaskVoided and is used to iterate over the raw logs and unpacked data for TaskVoided events raised by the Proof402Escrow contract.
type Proof402EscrowTaskVoidedIterator struct {
	Event *Proof402EscrowTaskVoided // Event containing the contract specifics and raw log

	contract *bind.BoundContract // Generic contract to use for unpacking event data
	event    string              // Event name to use for unpacking event data

	logs chan types.Log        // Log channel receiving the found contract events
	sub  ethereum.Subscription // Subscription for errors, completion and termination
	done bool                  // Whether the subscription completed delivering logs
	fail error                 // Occurred error to stop iteration
}

// Next advances the iterator to the subsequent event, returning whether there
// are any more events found. In case of a retrieval or parsing error, false is
// returned and Error() can be queried for the exact failure.
func (it *Proof402EscrowTaskVoidedIterator) Next() bool {
	// If the iterator failed, stop iterating
	if it.fail != nil {
		return false
	}
	// If the iterator completed, deliver directly whatever's available
	if it.done {
		select {
		case log := <-it.logs:
			it.Event = new(Proof402EscrowTaskVoided)
			if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
				it.fail = err
				return false
			}
			it.Event.Raw = log
			return true

		default:
			return false
		}
	}
	// Iterator still in progress, wait for either a data or an error event
	select {
	case log := <-it.logs:
		it.Event = new(Proof402EscrowTaskVoided)
		if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
			it.fail = err
			return false
		}
		it.Event.Raw = log
		return true

	case err := <-it.sub.Err():
		it.done = true
		it.fail = err
		return it.Next()
	}
}

// Error returns any retrieval or parsing error occurred during filtering.
func (it *Proof402EscrowTaskVoidedIterator) Error() error {
	return it.fail
}

// Close terminates the iteration process, releasing any pending underlying
// resources.
func (it *Proof402EscrowTaskVoidedIterator) Close() error {
	it.sub.Unsubscribe()
	return nil
}

// Proof402EscrowTaskVoided represents a TaskVoided event raised by the Proof402Escrow contract.
type Proof402EscrowTaskVoided struct {
	TaskId *big.Int
	Buyer  common.Address
	Amount *big.Int
	Raw    types.Log // Blockchain specific contextual infos
}

// FilterTaskVoided is a free log retrieval operation binding the contract event 0x909fb35605665a3451f3b02842062bfca309adf1e8d878432e1ef8f4b04de615.
//
// Solidity: event TaskVoided(uint256 indexed taskId, address indexed buyer, uint256 amount)
func (_Proof402Escrow *Proof402EscrowFilterer) FilterTaskVoided(opts *bind.FilterOpts, taskId []*big.Int, buyer []common.Address) (*Proof402EscrowTaskVoidedIterator, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}
	var buyerRule []interface{}
	for _, buyerItem := range buyer {
		buyerRule = append(buyerRule, buyerItem)
	}

	logs, sub, err := _Proof402Escrow.contract.FilterLogs(opts, "TaskVoided", taskIdRule, buyerRule)
	if err != nil {
		return nil, err
	}
	return &Proof402EscrowTaskVoidedIterator{contract: _Proof402Escrow.contract, event: "TaskVoided", logs: logs, sub: sub}, nil
}

// WatchTaskVoided is a free log subscription operation binding the contract event 0x909fb35605665a3451f3b02842062bfca309adf1e8d878432e1ef8f4b04de615.
//
// Solidity: event TaskVoided(uint256 indexed taskId, address indexed buyer, uint256 amount)
func (_Proof402Escrow *Proof402EscrowFilterer) WatchTaskVoided(opts *bind.WatchOpts, sink chan<- *Proof402EscrowTaskVoided, taskId []*big.Int, buyer []common.Address) (event.Subscription, error) {

	var taskIdRule []interface{}
	for _, taskIdItem := range taskId {
		taskIdRule = append(taskIdRule, taskIdItem)
	}
	var buyerRule []interface{}
	for _, buyerItem := range buyer {
		buyerRule = append(buyerRule, buyerItem)
	}

	logs, sub, err := _Proof402Escrow.contract.WatchLogs(opts, "TaskVoided", taskIdRule, buyerRule)
	if err != nil {
		return nil, err
	}
	return event.NewSubscription(func(quit <-chan struct{}) error {
		defer sub.Unsubscribe()
		for {
			select {
			case log := <-logs:
				// New log arrived, parse the event and forward to the user
				event := new(Proof402EscrowTaskVoided)
				if err := _Proof402Escrow.contract.UnpackLog(event, "TaskVoided", log); err != nil {
					// If the signature doesn't match, skip this log.
					if errors.Is(err, bind.ErrEventSignatureMismatch) {
						continue
					}
					return err
				}
				event.Raw = log

				select {
				case sink <- event:
				case err := <-sub.Err():
					return err
				case <-quit:
					return nil
				}
			case err := <-sub.Err():
				return err
			case <-quit:
				return nil
			}
		}
	}), nil
}

// ParseTaskVoided is a log parse operation binding the contract event 0x909fb35605665a3451f3b02842062bfca309adf1e8d878432e1ef8f4b04de615.
//
// Solidity: event TaskVoided(uint256 indexed taskId, address indexed buyer, uint256 amount)
func (_Proof402Escrow *Proof402EscrowFilterer) ParseTaskVoided(log types.Log) (*Proof402EscrowTaskVoided, error) {
	event := new(Proof402EscrowTaskVoided)
	if err := _Proof402Escrow.contract.UnpackLog(event, "TaskVoided", log); err != nil {
		return nil, err
	}
	event.Raw = log
	return event, nil
}
